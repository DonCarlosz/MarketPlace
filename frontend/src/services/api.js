import axios from 'axios';
import { syncSocketAuth } from './socket';

const DEFAULT_API_URL = import.meta.env.PROD
  ? 'https://marketplace-5wy3.onrender.com/api'
  : 'http://localhost:5000/api';

export const API_BASE_URL = import.meta.env.VITE_API_URL || DEFAULT_API_URL;
export const SERVER_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, '');

export const resolveMediaUrl = (url, fallback = '') => {
  if (!url || typeof url !== 'string') return fallback;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('/')) return `${SERVER_BASE_URL}${url}`;
  return fallback;
};

/**
 * Serves appropriately sized, fast-decoding card thumbnails for Cloudinary & Unsplash URLs
 * without affecting full-resolution listing galleries or local /api/media assets.
 */
export const optimizeImageUrl = (url, targetWidth = 480) => {
  if (!url || typeof url !== 'string') return url;

  // Cloudinary dynamic CDN resize + auto-WebP/AVIF format & quality
  if (url.includes('res.cloudinary.com') && url.includes('/image/upload/') && !url.includes('/image/upload/f_auto')) {
    return url.replace('/image/upload/', `/image/upload/f_auto,q_auto,w_${targetWidth},c_limit/`);
  }

  // Unsplash dynamic resize (avoids downloading 1600px-1800px photos into 180px mobile cards)
  if (url.includes('images.unsplash.com')) {
    try {
      const parsed = new URL(url);
      const currentW = Number(parsed.searchParams.get('w') || 0);
      if (!currentW || currentW > targetWidth) {
        parsed.searchParams.set('w', String(targetWidth));
      }
      parsed.searchParams.set('q', '75');
      parsed.searchParams.set('auto', 'format');
      return parsed.toString();
    } catch {
      return url;
    }
  }

  return url;
};

const API = axios.create({
  baseURL: API_BASE_URL,
  timeout: 35000, // Accommodate Render free-tier cold boots cleanly without aborting at 25s
  headers: {
    'Content-Type': 'application/json',
  },
});

// Session epoch increments on every login, logout, or account switch so late in-flight GETs
// or refresh responses from a previous session can never contaminate the new session.
let sessionEpoch = 0;
export const getSessionEpoch = () => sessionEpoch;

// Deduplicate identical concurrent GET requests (eliminates double mount/navigation calls)
const inFlightGets = new Map();
const rawGet = API.get.bind(API);

export const bumpSessionEpoch = () => {
  sessionEpoch += 1;
  inFlightGets.clear();
  return sessionEpoch;
};

const serializeParams = (params) => {
  if (!params) return '';
  if (typeof URLSearchParams !== 'undefined' && params instanceof URLSearchParams) {
    return params.toString();
  }
  try {
    return JSON.stringify(params);
  } catch {
    return String(params);
  }
};

API.get = (url, config = {}) => {
  // Never deduplicate requests that carry a custom AbortSignal, custom headers, or non-JSON responseType
  if (config?.signal || config?.skipDedupe || config?.responseType || config?.headers) {
    return rawGet(url, config);
  }
  const tokenKey = (() => {
    try {
      return localStorage.getItem('accessToken') ? 'auth' : 'anon';
    } catch {
      return 'anon';
    }
  })();
  const dedupeKey = `${sessionEpoch}|${tokenKey}|${url}|${serializeParams(config?.params)}`;
  if (inFlightGets.has(dedupeKey)) {
    return inFlightGets.get(dedupeKey);
  }
  const promise = rawGet(url, config).finally(() => {
    inFlightGets.delete(dedupeKey);
  });
  inFlightGets.set(dedupeKey, promise);
  return promise;
};

// Safe localStorage setter for auth tokens: if storage quota is full, evicts non-critical cache
// snapshots first and retries so a rotated refresh token is never silently lost.
export const safeAuthStorageSet = (key, value) => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    try {
      const evictable = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('obuy_snap_v1:') || k.startsWith('obuy_chat_v2:'))) {
          evictable.push(k);
        }
      }
      evictable.forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }
};

// Attach access token on every request
API.interceptors.request.use(
  (config) => {
    try {
      const token = localStorage.getItem('accessToken');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // ignore storage errors
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// ---------- Session refresh (single-flight) ----------
// Only an explicit 401/403/404 from /auth/refresh means the session is really gone.
// Network errors, timeouts, 429 and 5xx (offline, Render cold start) keep the session intact.
export const isAuthRejection = (status) => status === 401 || status === 403 || status === 404;

export const clearStoredSession = () => {
  bumpSessionEpoch();
  try {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user');
  } catch {
    /* ignore */
  }
  syncSocketAuth(null);
  try {
    window.dispatchEvent(new CustomEvent('obuy:session-expired'));
  } catch {
    /* ignore */
  }
};

let refreshPromise = null;

const runRefresh = async (attempt = 0) => {
  const startEpoch = sessionEpoch;
  let usedToken = null;
  try {
    usedToken = localStorage.getItem('refreshToken');
  } catch {
    usedToken = null;
  }
  if (!usedToken) {
    const err = new Error('No refresh token');
    err.authInvalid = true;
    throw err;
  }
  try {
    const res = await axios.post(`${API_BASE_URL}/auth/refresh`, { token: usedToken, rotate: true }, { timeout: 35000 });
    if (sessionEpoch !== startEpoch) {
      // User logged out or switched accounts while refresh was in flight: never write back old tokens
      const err = new Error('Session changed during refresh');
      err.authInvalid = false;
      err.abortedBySessionChange = true;
      throw err;
    }
    if (!res.data?.accessToken) throw new Error('Malformed refresh response');
    safeAuthStorageSet('accessToken', res.data.accessToken);
    // Refresh tokens rotate on every refresh: always keep the newest one
    if (res.data.refreshToken) safeAuthStorageSet('refreshToken', res.data.refreshToken);
    syncSocketAuth(res.data.accessToken);
    return res.data.accessToken;
  } catch (error) {
    if (error?.abortedBySessionChange) throw error;
    if (sessionEpoch !== startEpoch) {
      const err = new Error('Session changed during refresh');
      err.authInvalid = false;
      err.abortedBySessionChange = true;
      throw err;
    }
    const status = error.response?.status;
    if (isAuthRejection(status)) {
      // Another tab may have rotated the token while this request was in flight: retry once with it
      let latest = null;
      try {
        latest = localStorage.getItem('refreshToken');
      } catch {
        latest = null;
      }
      if (attempt === 0 && latest && latest !== usedToken) return runRefresh(1);
      const err = new Error('Session expired');
      err.authInvalid = true;
      err.status = status;
      throw err;
    }
    const err = new Error('Session refresh temporarily unavailable');
    err.authInvalid = false;
    err.status = status;
    throw err;
  }
};

export const refreshSession = () => {
  if (!refreshPromise) {
    refreshPromise = runRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Auto-retry idempotent GET once on Render cold-start timeout / 502-504 wake-up hiccup
    const isGet = (originalRequest?.method || '').toLowerCase() === 'get';
    const status = error.response?.status;
    const isColdStartFailure =
      !axios.isCancel(error) &&
      (error.code === 'ECONNABORTED' ||
        error.message === 'Network Error' ||
        status === 502 ||
        status === 503 ||
        status === 504);

    if (isGet && isColdStartFailure && originalRequest && !originalRequest._coldRetry) {
      originalRequest._coldRetry = true;
      await new Promise((r) => setTimeout(r, 1200));
      return API(originalRequest);
    }

    const reqUrl = String(originalRequest?.url || '');
    const isAuthEndpoint =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/refresh') ||
      reqUrl.includes('/auth/logout');

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;
      let hasRefresh = false;
      let hasAccess = false;
      try {
        hasRefresh = Boolean(localStorage.getItem('refreshToken'));
        hasAccess = Boolean(localStorage.getItem('accessToken'));
      } catch {
        hasRefresh = false;
      }

      if (hasRefresh) {
        try {
          const newAccessToken = await refreshSession();
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
          return API(originalRequest);
        } catch (refreshError) {
          if (refreshError?.authInvalid) {
            clearStoredSession();
            if (window.location.pathname !== '/' && window.location.pathname !== '/login') {
              window.location.href = '/login';
            }
          }
          // Transient failure: keep tokens and cached user, the next request retries quietly
        }
      } else if (hasAccess) {
        // Access token was rejected and no refresh token exists to recover it
        clearStoredSession();
      }
    }
    return Promise.reject(error);
  }
);

export default API;

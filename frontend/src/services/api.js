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

// Deduplicate identical concurrent GET requests (eliminates double mount/navigation calls)
const inFlightGets = new Map();
const rawGet = API.get.bind(API);

API.get = (url, config = {}) => {
  // Never deduplicate requests that carry a custom AbortSignal (caller owns cancellation)
  if (config?.signal || config?.skipDedupe) {
    return rawGet(url, config);
  }
  const tokenKey = localStorage.getItem('accessToken') ? 'auth' : 'anon';
  const dedupeKey = `${tokenKey}|${url}|${JSON.stringify(config?.params || {})}`;
  if (inFlightGets.has(dedupeKey)) {
    return inFlightGets.get(dedupeKey);
  }
  const promise = rawGet(url, config).finally(() => {
    inFlightGets.delete(dedupeKey);
  });
  inFlightGets.set(dedupeKey, promise);
  return promise;
};

// Attach access token on every request
API.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('accessToken');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Single-flight refresh promise to prevent parallel 401 refresh storms
let refreshPromise = null;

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

    const isAuthEndpoint =
      originalRequest?.url?.includes('/auth/login') ||
      originalRequest?.url?.includes('/auth/refresh');

    if (status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;
      const refreshToken = localStorage.getItem('refreshToken');

      if (refreshToken) {
        try {
          if (!refreshPromise) {
            refreshPromise = axios
              .post(`${API_BASE_URL}/auth/refresh`, { token: refreshToken })
              .finally(() => {
                refreshPromise = null;
              });
          }

          const res = await refreshPromise;

          if (res.data?.accessToken) {
            localStorage.setItem('accessToken', res.data.accessToken);
            syncSocketAuth(res.data.accessToken);
            originalRequest.headers.Authorization = `Bearer ${res.data.accessToken}`;
            return API(originalRequest);
          }
        } catch {
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          localStorage.removeItem('user');
          syncSocketAuth(null);
          if (window.location.pathname !== '/' && window.location.pathname !== '/login') {
            window.location.href = '/login';
          }
        }
      }
    }
    return Promise.reject(error);
  }
);

export default API;

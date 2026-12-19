// socket.io-client is loaded on demand (code-split) the first time a screen actually needs a
// realtime connection, so guest landing pages never download it. getSocket() still returns a
// stable object synchronously: listeners and emits made before the client finishes loading
// are queued and replayed onto the real socket.

import { refreshSession, clearStoredSession } from './api';

const DEFAULT_SOCKET_URL = import.meta.env.PROD
  ? 'https://marketplace-5wy3.onrender.com'
  : 'http://localhost:5000';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || DEFAULT_SOCKET_URL;

let realSocket = null;
let loadPromise = null;
const queuedListeners = [];
const queuedEmits = [];
let authRecoveryInFlight = false;
let authRetryTimer = null;
let authFailureCount = 0;
let lastHandshakeToken = null;
let desiredAuthToken = undefined; // undefined = not explicitly overridden; string|null = explicit sync target

const readToken = () => {
  try {
    return localStorage.getItem('accessToken') || null;
  } catch {
    return null;
  }
};

const clearAuthRetryTimer = () => {
  if (authRetryTimer) {
    clearTimeout(authRetryTimer);
    authRetryTimer = null;
  }
};

// A token was sent but the server rejected it (expired / revoked): refresh, then reconnect.
const recoverFromUnauthorized = async () => {
  if (authRecoveryInFlight || !realSocket) return;
  authRecoveryInFlight = true;
  clearAuthRetryTimer();
  try {
    await refreshSession();
    authFailureCount = 0;
    // refreshSession -> syncSocketAuth already emits authenticate or reconnects with the fresh token
    if (realSocket && !realSocket.connected) realSocket.connect();
  } catch (err) {
    if (err?.abortedBySessionChange) {
      // Logout/account switch already synced socket state
      return;
    }
    if (err?.authInvalid) {
      // Session is genuinely expired/revoked: clear stale tokens first so reconnect goes through as guest
      authFailureCount = 0;
      clearStoredSession();
      if (realSocket && !realSocket.connected) realSocket.connect();
    } else {
      // Offline or server waking up: retry with capped exponential backoff
      authFailureCount = Math.min(authFailureCount + 1, 6);
      const delayMs = Math.min(60000, 5000 * Math.pow(2, authFailureCount - 1));
      authRetryTimer = setTimeout(() => {
        authRetryTimer = null;
        if (realSocket && !realSocket.connected) realSocket.connect();
      }, delayMs);
    }
  } finally {
    authRecoveryInFlight = false;
  }
};

const ensureLoaded = () => {
  if (realSocket || loadPromise) return loadPromise;
  loadPromise = import('socket.io-client')
    .then(({ io }) => {
      realSocket = io(SOCKET_URL, {
        autoConnect: true,
        withCredentials: true,
        // Dynamic auth: every (re)connect sends the freshest access token
        auth: (cb) => {
          const token = readToken();
          lastHandshakeToken = token;
          cb({ token });
        },
        transports: ['websocket', 'polling'],
      });
      realSocket.on('connect', () => {
        authFailureCount = 0;
        clearAuthRetryTimer();
        // If login/logout/refresh happened mid-handshake, re-authenticate immediately on connect
        const currentToken = desiredAuthToken !== undefined ? desiredAuthToken : readToken();
        if (currentToken !== lastHandshakeToken) {
          lastHandshakeToken = currentToken;
          realSocket.emit('authenticate', { token: currentToken || null });
        }
      });
      realSocket.on('connect_error', (err) => {
        if (err?.message === 'unauthorized') recoverFromUnauthorized();
      });
      realSocket.on('auth_expired', () => {
        recoverFromUnauthorized();
      });
      for (const [event, fn] of queuedListeners.splice(0)) realSocket.on(event, fn);
      for (const [event, args] of queuedEmits.splice(0)) realSocket.emit(event, ...args);
      return realSocket;
    })
    .catch((err) => {
      loadPromise = null;
      console.warn('Realtime client failed to load:', err?.message || err);
      return null;
    });
  return loadPromise;
};

const socketFacade = {
  on(event, fn) {
    if (realSocket) realSocket.on(event, fn);
    else {
      queuedListeners.push([event, fn]);
      ensureLoaded();
    }
    return socketFacade;
  },
  off(event, fn) {
    if (realSocket) realSocket.off(event, fn);
    else {
      for (let i = queuedListeners.length - 1; i >= 0; i -= 1) {
        const [e, f] = queuedListeners[i];
        if (e === event && (!fn || f === fn)) {
          queuedListeners.splice(i, 1);
        }
      }
    }
    return socketFacade;
  },
  emit(event, ...args) {
    if (realSocket) realSocket.emit(event, ...args);
    else {
      queuedEmits.push([event, args]);
      ensureLoaded();
    }
    return socketFacade;
  },
  connect() {
    if (realSocket) realSocket.connect();
    else ensureLoaded();
    return socketFacade;
  },
  disconnect() {
    clearAuthRetryTimer();
    realSocket?.disconnect();
    return socketFacade;
  },
  get connected() {
    return Boolean(realSocket?.connected);
  },
  get id() {
    return realSocket?.id;
  },
  get io() {
    return realSocket?.io;
  },
};

export const getSocket = () => {
  ensureLoaded();
  return socketFacade;
};

// Synchronize socket JWT auth whenever user logs in, refreshes token, or logs out
export const syncSocketAuth = (token) => {
  desiredAuthToken = token || null;
  clearAuthRetryTimer();
  authFailureCount = 0;
  if (!realSocket) return;
  if (realSocket.connected) {
    lastHandshakeToken = desiredAuthToken;
    realSocket.emit('authenticate', { token: desiredAuthToken });
  } else if (desiredAuthToken) {
    realSocket.connect();
  }
};

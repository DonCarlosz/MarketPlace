// socket.io-client is loaded on demand (code-split) the first time a screen actually needs a
// realtime connection, so guest landing pages never download it. getSocket() still returns a
// stable object synchronously: listeners and emits made before the client finishes loading
// are queued and replayed onto the real socket.

import { refreshSession } from './api';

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

const readToken = () => {
  try {
    return localStorage.getItem('accessToken') || null;
  } catch {
    return null;
  }
};

// A token was sent but the server rejected it (expired / revoked): refresh, then reconnect.
const recoverFromUnauthorized = async () => {
  if (authRecoveryInFlight || !realSocket) return;
  authRecoveryInFlight = true;
  try {
    await refreshSession();
    // refreshSession -> syncSocketAuth already reconnects with the fresh token
    if (realSocket && !realSocket.connected) realSocket.connect();
  } catch (err) {
    if (err?.authInvalid) {
      // Session is gone: reconnect as a guest (auth callback now reads no token)
      if (realSocket && !realSocket.connected) realSocket.connect();
    } else {
      // Offline or server waking up: try again shortly with whatever token is stored
      clearTimeout(authRetryTimer);
      authRetryTimer = setTimeout(() => {
        if (realSocket && !realSocket.connected) realSocket.connect();
      }, 5000);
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
        auth: (cb) => cb({ token: readToken() }),
        transports: ['websocket', 'polling'],
      });
      realSocket.on('connect_error', (err) => {
        if (err?.message === 'unauthorized') recoverFromUnauthorized();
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
      const idx = queuedListeners.findIndex(([e, f]) => e === event && (!fn || f === fn));
      if (idx !== -1) queuedListeners.splice(idx, 1);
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
  if (!realSocket) return;
  if (realSocket.connected) {
    realSocket.emit('authenticate', { token: token || null });
  } else if (token) {
    realSocket.connect();
  }
};

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import API, {
  isAuthRejection,
  getSessionEpoch,
  bumpSessionEpoch,
  safeAuthStorageSet,
} from '../services/api';
import { syncSocketAuth } from '../services/socket';
import { clearUserRouteCaches } from '../utils/routeCache';
import { clearChatCache } from '../utils/chatCache';
import { clearVoiceCache } from '../utils/voiceCache';
import { unsubscribeFromWebPush } from '../utils/permissions';

const AuthContext = createContext();

const normalizeUser = (u) => {
  if (!u) return null;
  const id = (u._id || u.id)?.toString();
  return { ...u, _id: id, id };
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) {
        localStorage.removeItem('user');
        return null;
      }
      const saved = localStorage.getItem('user');
      return saved ? normalizeUser(JSON.parse(saved)) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalView, setAuthModalView] = useState('login');

  const openAuthModal = useCallback((view = 'login') => {
    setAuthModalView(view);
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
  }, []);

  // The api interceptor fires this when the server explicitly rejects the refresh token
  useEffect(() => {
    const onSessionExpired = () => {
      clearUserRouteCaches();
      clearChatCache();
      clearVoiceCache();
      setUser(null);
    };
    window.addEventListener('obuy:session-expired', onSessionExpired);
    return () => window.removeEventListener('obuy:session-expired', onSessionExpired);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer = null;

    const clearSession = () => {
      bumpSessionEpoch();
      setUser(null);
      try {
        localStorage.removeItem('user');
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
      } catch {
        /* ignore */
      }
      syncSocketAuth(null);
      clearUserRouteCaches();
      clearChatCache();
      clearVoiceCache();
    };

    const checkAuth = async () => {
      let token = null;
      try {
        token = localStorage.getItem('accessToken');
      } catch {
        token = null;
      }
      if (!token) {
        if (!cancelled) {
          setUser(null);
          setLoading(false);
        }
        return;
      }
      const epoch = getSessionEpoch();
      syncSocketAuth(token);
      // A cached user paints the app immediately; /auth/me only confirms it in the background
      try {
        if (localStorage.getItem('user') && !cancelled) setLoading(false);
      } catch {
        /* ignore */
      }
      try {
        const res = await API.get('/auth/me');
        if (!cancelled && getSessionEpoch() === epoch && res.data?.success) {
          const normalized = normalizeUser(res.data.user);
          setUser(normalized);
          safeAuthStorageSet('user', JSON.stringify(normalized));
        }
      } catch (err) {
        if (cancelled || getSessionEpoch() !== epoch) return;
        const status = err?.response?.status;
        // Log out ONLY when the server explicitly rejects the session. A 401 here means the
        // interceptor already tried to refresh; if it hit a transient error the refresh token
        // is still stored, so we keep the session and retry quietly later.
        let hasRefresh = false;
        try {
          hasRefresh = Boolean(localStorage.getItem('refreshToken'));
        } catch {
          hasRefresh = false;
        }
        const sessionGone = isAuthRejection(status) && (status === 403 || !hasRefresh);
        if (sessionGone) {
          clearSession();
        } else {
          // Offline, timeout, 429 or 5xx (e.g. Render cold start): keep cached user & tokens
          const retry = () => {
            if (!cancelled && getSessionEpoch() === epoch && localStorage.getItem('accessToken')) {
              checkAuth();
            }
          };
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            window.addEventListener('online', retry, { once: true });
          } else {
            retryTimer = setTimeout(retry, 15000);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    checkAuth();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const res = await API.post('/auth/login', { email, password });
    if (res.data?.success) {
      bumpSessionEpoch();
      const normalized = normalizeUser(res.data.user);
      safeAuthStorageSet('accessToken', res.data.accessToken);
      safeAuthStorageSet('refreshToken', res.data.refreshToken);
      safeAuthStorageSet('user', JSON.stringify(normalized));
      syncSocketAuth(res.data.accessToken);
      clearUserRouteCaches();
      clearChatCache();
      clearVoiceCache();
      setUser(normalized);
      setIsAuthModalOpen(false);
      return res.data;
    }
  }, []);

  const sendSignupOtp = useCallback(async (userData) => {
    const res = await API.post('/auth/send-signup-otp', userData);
    return res.data;
  }, []);

  const verifySignupOtp = useCallback(async (email, otp) => {
    const res = await API.post('/auth/verify-signup-otp', { email, otp });
    if (res.data?.success) {
      bumpSessionEpoch();
      const normalized = normalizeUser(res.data.user);
      safeAuthStorageSet('accessToken', res.data.accessToken);
      safeAuthStorageSet('refreshToken', res.data.refreshToken);
      safeAuthStorageSet('user', JSON.stringify(normalized));
      syncSocketAuth(res.data.accessToken);
      clearUserRouteCaches();
      clearChatCache();
      clearVoiceCache();
      setUser(normalized);
      setIsAuthModalOpen(false);
      return res.data;
    }
  }, []);

  const sendForgotPasswordOtp = useCallback(async (email) => {
    const res = await API.post('/auth/forgot-password-otp', { email });
    return res.data;
  }, []);

  const resetPasswordWithOtp = useCallback(async (email, otp, newPassword) => {
    const res = await API.post('/auth/reset-password-otp', { email, otp, newPassword });
    return res.data;
  }, []);

  const resendOtp = useCallback(async (email, purpose = 'signup') => {
    const res = await API.post('/auth/resend-otp', { email, purpose });
    return res.data;
  }, []);

  const logout = useCallback(async () => {
    let refreshToken = null;
    try {
      refreshToken = localStorage.getItem('refreshToken');
    } catch {
      refreshToken = null;
    }
    try {
      // Unsubscribe Web Push while auth header is still valid so the device stops receiving pushes for this user
      await Promise.allSettled([
        unsubscribeFromWebPush(),
        API.post('/auth/logout', { token: refreshToken }),
      ]);
    } catch {
      // Proceed with local cleanup even if offline
    } finally {
      bumpSessionEpoch();
      try {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('user');
      } catch {
        /* ignore */
      }
      syncSocketAuth(null);
      clearUserRouteCaches();
      clearChatCache();
      clearVoiceCache();
      setUser(null);
    }
  }, []);

  const updateUser = useCallback((updatedData) => {
    const normalized = normalizeUser(updatedData);
    setUser(normalized);
    safeAuthStorageSet('user', JSON.stringify(normalized));
  }, []);

  const refreshUser = useCallback(async () => {
    let token = null;
    try {
      token = localStorage.getItem('accessToken');
    } catch {
      token = null;
    }
    if (!token) return null;
    const epoch = getSessionEpoch();
    try {
      const res = await API.get('/auth/me', {
        params: { _t: Date.now() },
        skipDedupe: true,
      });
      if (getSessionEpoch() === epoch && res.data?.success && res.data.user) {
        const normalized = normalizeUser(res.data.user);
        setUser(normalized);
        safeAuthStorageSet('user', JSON.stringify(normalized));
        return normalized;
      }
    } catch {
      // Keep current session intact on transient network failure
    }
    return null;
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      sendSignupOtp,
      verifySignupOtp,
      sendForgotPasswordOtp,
      resetPasswordWithOtp,
      resendOtp,
      logout,
      updateUser,
      refreshUser,
      isAuthModalOpen,
      authModalView,
      openAuthModal,
      closeAuthModal,
      setAuthModalView,
    }),
    [
      user,
      loading,
      login,
      sendSignupOtp,
      verifySignupOtp,
      sendForgotPasswordOtp,
      resetPasswordWithOtp,
      resendOtp,
      logout,
      updateUser,
      refreshUser,
      isAuthModalOpen,
      authModalView,
      openAuthModal,
      closeAuthModal,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => useContext(AuthContext);

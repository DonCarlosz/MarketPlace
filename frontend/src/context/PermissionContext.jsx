import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  queryAllPermissionStates,
  queryPermissionState,
  requestRawPermission,
  watchPermissionState,
  subscribeToWebPush,
} from '../utils/permissions';
import { useAuth } from './AuthContext';
import PermissionsSheet from '../components/PermissionsSheet';

const PermissionContext = createContext({
  states: {
    notifications: 'prompt',
    microphone: 'prompt',
    geolocation: 'prompt',
    camera: 'prompt',
  },
  refreshAllStates: async () => {},
  openPermissionsCenter: () => {},
  openRecoveryGuide: () => {},
  ensurePermission: async () => 'prompt',
});

export function PermissionProvider({ children }) {
  const { user } = useAuth();
  const [states, setStates] = useState({
    notifications: 'prompt',
    microphone: 'prompt',
    geolocation: 'prompt',
    camera: 'prompt',
  });

  // Active sheet mode: null | { mode: 'center' } | { mode: 'warm', type, customReason } | { mode: 'recovery', type }
  const [sheetState, setSheetState] = useState(null);
  // Typed pending request: { type, resolve, onGranted }
  const pendingReqRef = useRef(null);
  // Track permissions known to be denied during this session (Safari/iOS/Firefox return 'prompt' on query)
  const knownDeniedRef = useRef(new Set());

  const settlePending = useCallback((expectedType, result) => {
    const req = pendingReqRef.current;
    if (!req) return;
    if (expectedType && req.type && req.type !== expectedType) return;
    pendingReqRef.current = null;
    if (req.resolve) req.resolve(result);
    if (result === 'granted' && typeof req.onGranted === 'function') {
      req.onGranted();
    }
  }, []);

  const refreshAllStates = useCallback(async () => {
    const queried = await queryAllPermissionStates();
    const merged = { ...queried };
    for (const type of knownDeniedRef.current) {
      if (merged[type] === 'prompt') {
        merged[type] = 'denied';
      } else if (merged[type] === 'granted') {
        knownDeniedRef.current.delete(type);
      }
    }
    setStates(merged);
    return merged;
  }, []);

  // Load initial permission states & keep refreshed whenever user switches back from OS Settings
  useEffect(() => {
    refreshAllStates();
    const onVisibility = () => {
      if (!document.hidden) refreshAllStates();
    };
    const onFocus = () => refreshAllStates();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshAllStates]);

  // Live watch when Recovery Sheet is open so flipping permission in OS Settings auto-resumes!
  useEffect(() => {
    if (!sheetState || sheetState.mode !== 'recovery' || !sheetState.type) return undefined;
    const type = sheetState.type;

    return watchPermissionState(type, async (nextState) => {
      if (nextState === 'granted') {
        knownDeniedRef.current.delete(type);
      }
      const effectiveState =
        nextState === 'prompt' && knownDeniedRef.current.has(type) ? 'denied' : nextState;
      setStates((prev) => ({ ...prev, [type]: effectiveState }));
      if (effectiveState === 'granted') {
        if (type === 'notifications' && user) {
          subscribeToWebPush().catch(() => {});
        }
        setSheetState(null);
        settlePending(type, 'granted');
      }
    });
  }, [sheetState, user, settlePending]);

  const closeSheet = useCallback(() => {
    setSheetState(null);
    settlePending(null, 'dismissed');
  }, [settlePending]);

  const openPermissionsCenter = useCallback(() => {
    refreshAllStates();
    setSheetState({ mode: 'center' });
  }, [refreshAllStates]);

  const openRecoveryGuide = useCallback(
    (type, onGranted = null) => {
      settlePending(null, 'dismissed');
      pendingReqRef.current = {
        type,
        resolve: null,
        onGranted: typeof onGranted === 'function' ? onGranted : null,
      };
      setSheetState({ mode: 'recovery', type });
    },
    [settlePending]
  );

  /**
   * 3-Layer Smart Permission Flow:
   * - granted -> runs immediately
   * - prompt -> opens Layer 1 Warm Ask sheet (tapping Not Now keeps OS permission untouched!)
   * - denied -> opens Layer 3 OS-aware Recovery Guide with live auto-resume
   */
  const ensurePermission = useCallback(
    async (type, { onGranted = null, customReason = '' } = {}) => {
      const queried = await queryPermissionState(type);
      if (queried === 'granted') knownDeniedRef.current.delete(type);
      const current = queried === 'prompt' && knownDeniedRef.current.has(type) ? 'denied' : queried;
      setStates((prev) => ({ ...prev, [type]: current }));

      if (current === 'granted') {
        if (type === 'notifications' && user) {
          subscribeToWebPush().catch(() => {});
        }
        if (typeof onGranted === 'function') onGranted();
        return 'granted';
      }

      if (current === 'unsupported') {
        return 'unsupported';
      }

      // Resolve any previously pending permission prompt so callers never hang forever
      settlePending(null, 'dismissed');

      return new Promise((resolve) => {
        pendingReqRef.current = {
          type,
          resolve,
          onGranted: typeof onGranted === 'function' ? onGranted : null,
        };

        if (current === 'denied') {
          setSheetState({ mode: 'recovery', type });
        } else {
          setSheetState({ mode: 'warm', type, customReason });
        }
      });
    },
    [user, settlePending]
  );

  // Triggered when user clicks "Allow" inside Warm Ask sheet or "Turn On" inside App Permissions Center
  const handleConfirmRequest = useCallback(
    async (type, returnToCenter = false) => {
      const result = await requestRawPermission(type);
      const updated = await queryPermissionState(type);
      // Preserve explicit 'denied' from getUserMedia/geolocation on browsers where permissions.query returns 'prompt'
      const finalState =
        result === 'granted'
          ? 'granted'
          : result === 'denied' || updated === 'denied'
            ? 'denied'
            : updated;

      if (finalState === 'denied') {
        knownDeniedRef.current.add(type);
      } else if (finalState === 'granted') {
        knownDeniedRef.current.delete(type);
      }
      setStates((prev) => ({ ...prev, [type]: finalState }));

      if (finalState === 'granted') {
        if (type === 'notifications' && user) {
          await subscribeToWebPush().catch(() => {});
        }
        if (!returnToCenter) {
          setSheetState(null);
        }
        settlePending(type, 'granted');
        return 'granted';
      }

      if (finalState === 'denied') {
        setSheetState({ mode: 'recovery', type });
        return 'denied';
      }

      if (!returnToCenter) {
        closeSheet();
      }
      return finalState;
    },
    [user, closeSheet, settlePending]
  );

  const handleRecheckInRecovery = useCallback(
    async (type) => {
      let next = await queryPermissionState(type);
      // On browsers that don't support permissions.query for mic/camera, invoke a live check on explicit Re-check click
      if (next === 'prompt' && knownDeniedRef.current.has(type) && (type === 'microphone' || type === 'camera')) {
        next = await requestRawPermission(type);
      }
      if (next === 'granted') {
        knownDeniedRef.current.delete(type);
      } else if (next === 'denied') {
        knownDeniedRef.current.add(type);
      }
      setStates((prev) => ({ ...prev, [type]: next }));
      if (next === 'granted') {
        if (type === 'notifications' && user) {
          await subscribeToWebPush().catch(() => {});
        }
        setSheetState(null);
        settlePending(type, 'granted');
        return 'granted';
      }
      return next;
    },
    [user, settlePending]
  );

  const value = useMemo(
    () => ({
      states,
      refreshAllStates,
      openPermissionsCenter,
      openRecoveryGuide,
      ensurePermission,
    }),
    [states, refreshAllStates, openPermissionsCenter, openRecoveryGuide, ensurePermission]
  );

  return (
    <PermissionContext.Provider value={value}>
      {children}
      <PermissionsSheet
        sheetState={sheetState}
        states={states}
        isAuthenticated={Boolean(user)}
        onClose={closeSheet}
        onConfirmRequest={handleConfirmRequest}
        onOpenRecovery={(type) => setSheetState({ mode: 'recovery', type })}
        onRecheck={handleRecheckInRecovery}
        onBackToCenter={() => setSheetState({ mode: 'center' })}
      />
    </PermissionContext.Provider>
  );
}

export const usePermissions = () => useContext(PermissionContext);

import React, { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { hapticTap, hapticSuccess } from '../utils/haptics';
import { useToast } from '../context/ToastContext';
import { useNotifications } from '../context/NotificationContext';

const TRIGGER_THRESHOLD = 62;
const MAX_PULL = 96;
const MIN_SPIN_MS = 420;

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Native Mobile Pull-to-Refresh Wrapper:
 * - Uses refs for pull distance & refreshing lock so quick pulls never drop on stale React state.
 * - Never applies CSS transform to children (preserves sticky headers & fixed bottom bars).
 * - Syncs unread notifications and checks for PWA updates quietly in the background.
 */
export default function PullToRefresh({
  onRefresh,
  disabled = false,
  topOffset = 'calc(4.25rem + env(safe-area-inset-top, 0px))',
  children,
}) {
  const { showToast } = useToast();
  const { refreshUnreadCount } = useNotifications();
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const pullDistanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const startRef = useRef({ active: false, x: 0, y: 0, crossed: false });

  const resetPull = () => {
    startRef.current.active = false;
    startRef.current.crossed = false;
    pullDistanceRef.current = 0;
    setPullDistance(0);
  };

  const handleTouchStart = (e) => {
    if (disabled || refreshingRef.current) return;
    if (e.touches?.length !== 1) {
      resetPull();
      return;
    }
    if (typeof window === 'undefined' || window.scrollY > 2) return;
    // Do not intercept drags inside open modals, drawers, or opted-out zones
    if (document.querySelector('[role="dialog"], [data-vaul-drawer]')) return;
    if (e.target instanceof Element && e.target.closest('[data-no-ptr="true"]')) return;
    const touch = e.touches[0];
    if (!touch) return;
    startRef.current = { active: true, x: touch.clientX, y: touch.clientY, crossed: false };
    pullDistanceRef.current = 0;
  };

  const handleTouchMove = (e) => {
    if (!startRef.current.active || refreshingRef.current) return;
    if (e.touches?.length !== 1 || window.scrollY > 2) {
      resetPull();
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;

    const dx = touch.clientX - startRef.current.x;
    const dy = touch.clientY - startRef.current.y;

    // Ignore horizontal swipes (e.g. carousels) or upward scrolls
    if (dy <= 6 || Math.abs(dx) > dy * 0.85) {
      if (pullDistanceRef.current > 0) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
      return;
    }

    const damped = Math.min(MAX_PULL, Math.round(dy * 0.45));
    if (damped >= TRIGGER_THRESHOLD && !startRef.current.crossed) {
      startRef.current.crossed = true;
      hapticTap();
    } else if (damped < TRIGGER_THRESHOLD && startRef.current.crossed) {
      startRef.current.crossed = false;
    }
    pullDistanceRef.current = damped;
    setPullDistance(damped);
  };

  const handleTouchCancel = () => {
    if (!refreshingRef.current) {
      resetPull();
    }
  };

  const handleTouchEnd = async () => {
    if (!startRef.current.active) return;
    const releasedDistance = pullDistanceRef.current;
    const reachedThreshold = releasedDistance >= TRIGGER_THRESHOLD || startRef.current.crossed;
    startRef.current.active = false;
    startRef.current.crossed = false;

    if (!reachedThreshold || typeof onRefresh !== 'function' || refreshingRef.current) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
      showToast('You are offline — showing saved data.', 'info');
      return;
    }

    refreshingRef.current = true;
    setRefreshing(true);
    pullDistanceRef.current = 54;
    setPullDistance(54);

    // Quietly check for a newer deployed PWA bundle without interrupting the user
    try {
      navigator.serviceWorker?.getRegistration?.().then((reg) => reg?.update?.()).catch(() => {});
    } catch {
      // Ignore SW update check errors
    }

    try {
      await Promise.all([
        Promise.resolve(onRefresh()),
        Promise.resolve(refreshUnreadCount?.()).catch(() => {}),
        waitMs(MIN_SPIN_MS),
      ]);
      hapticSuccess();
    } catch {
      showToast('Could not refresh right now. Check your connection.', 'error');
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  };

  const progress = Math.min(1, pullDistance / TRIGGER_THRESHOLD);
  const readyToRelease = pullDistance >= TRIGGER_THRESHOLD;
  const showIndicator = pullDistance > 8 || refreshing;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      className="relative w-full"
    >
      {/* Floating Native Pull Indicator */}
      <div
        aria-hidden={!showIndicator}
        className="pointer-events-none fixed left-1/2 z-30 -translate-x-1/2 transition-transform duration-150"
        style={{
          top: topOffset,
          transform: `translate(-50%, ${showIndicator ? Math.max(4, pullDistance - 38) : -48}px)`,
          opacity: showIndicator ? Math.max(0.25, progress) : 0,
        }}
      >
        <div
          className={`h-9 rounded-full bg-white border flex items-center gap-2 px-3 transition-colors ${
            refreshing || readyToRelease
              ? 'border-brand-300 text-brand-600'
              : 'border-slate-200 text-slate-600'
          }`}
        >
          <RefreshCw
            className={`w-4 h-4 shrink-0 ${refreshing ? 'animate-spin' : ''}`}
            style={
              !refreshing ? { transform: `rotate(${Math.round(progress * 260)}deg)` } : undefined
            }
          />
          <span className="text-[11px] font-bold whitespace-nowrap">
            {refreshing ? 'Refreshing...' : readyToRelease ? 'Release to refresh' : 'Pull to refresh'}
          </span>
        </div>
      </div>

      {children}
    </div>
  );
}

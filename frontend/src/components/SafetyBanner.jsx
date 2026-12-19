import React, { useState, useEffect } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import useSafetyLang from '../hooks/useSafetyLang';
import { safetyCopy } from '../utils/safetyCopy';

const DISMISS_STORAGE_KEY = 'obuy:safety-banner-dismissed-until';
const DISMISS_DURATION_MS = 60 * 60 * 1000; // 1 hour
const DISMISS_SYNC_EVENT = 'obuy:safety-banner-dismissed';

const readDismissedUntil = () => {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = Number(window.localStorage.getItem(DISMISS_STORAGE_KEY) || 0);
    if (!Number.isFinite(raw) || raw <= Date.now()) {
      if (raw > 0) window.localStorage.removeItem(DISMISS_STORAGE_KEY);
      return 0;
    }
    return raw;
  } catch {
    return 0;
  }
};

export default function SafetyBanner() {
  const [dismissedUntil, setDismissedUntil] = useState(() => readDismissedUntil());
  const [lang] = useSafetyLang();
  const sc = safetyCopy(lang);

  useEffect(() => {
    const sync = () => setDismissedUntil(readDismissedUntil());
    window.addEventListener(DISMISS_SYNC_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(DISMISS_SYNC_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (!dismissedUntil) return undefined;
    const remaining = dismissedUntil - Date.now();
    if (remaining <= 0) {
      setDismissedUntil(0);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.removeItem(DISMISS_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      setDismissedUntil(0);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [dismissedUntil]);

  const handleDismiss = () => {
    const until = Date.now() + DISMISS_DURATION_MS;
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(until));
    } catch {
      // Fall back to in-memory dismissal if storage is blocked
    }
    setDismissedUntil(until);
    window.dispatchEvent(new CustomEvent(DISMISS_SYNC_EVENT));
  };

  if (dismissedUntil > Date.now()) return null;

  return (
    <div className="bg-emerald-50/90 border-b border-emerald-200/80 px-3 sm:px-4 py-1.5 text-emerald-900 select-none">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          {/* Desktop Badge */}
          <span className="hidden sm:inline-flex items-center gap-1 shrink-0 font-bold text-emerald-900 bg-emerald-200/60 px-2.5 py-0.5 rounded-full text-[11px]">
            <ShieldAlert className="w-3.5 h-3.5 text-emerald-700" />
            {sc.bannerBadge}
          </span>

          {/* Mobile Badge */}
          <span className="sm:hidden inline-flex items-center gap-1 shrink-0 font-bold text-emerald-900 bg-emerald-200/60 px-2 py-0.5 rounded-full text-[10px]">
            <ShieldAlert className="w-3 h-3 text-emerald-700" />
            {sc.bannerBadgeShort}
          </span>

          {/* Desktop Message */}
          <p className="hidden md:block text-emerald-900 text-[11.5px] font-medium tracking-tight whitespace-nowrap overflow-hidden text-ellipsis">
            {sc.bannerLong}
          </p>

          {/* Tablet & Mobile Message */}
          <p className="md:hidden text-emerald-900 text-[10px] sm:text-[10.5px] font-medium tracking-tight leading-snug">
            {sc.bannerShort}
          </p>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          className="p-1 text-emerald-700 hover:text-emerald-950 hover:bg-emerald-100 rounded-full transition shrink-0 cursor-pointer"
          title="Dismiss banner for 1 hour"
          aria-label="Dismiss banner for 1 hour"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

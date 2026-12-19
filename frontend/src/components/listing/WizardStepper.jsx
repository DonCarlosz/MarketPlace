import React from 'react';
import { Check, ChevronRight } from 'lucide-react';

/**
 * The listing wizard's 3-step pill bar. Single listing and Bulk post both render this one
 * component so the header looks identical; only the labels change.
 * steps: [{ label, short? }] (short is the phone label); current: 1-based; isReachable(n) / isDone(n) decide the pill style.
 */
export default function WizardStepper({ steps, current, isReachable, isDone, onSelect, className = '' }) {
  return (
    <div className={`flex items-center gap-1.5 sm:gap-2 max-w-full overflow-x-auto no-scrollbar select-none ${className}`}>
      {steps.map((s, idx) => {
        const n = idx + 1;
        const active = current === n;
        const reachable = !active && Boolean(isReachable?.(n));
        const done = Boolean(isDone?.(n));
        const completed = done && !active;
        return (
          <React.Fragment key={s.label}>
            {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
            <button
              type="button"
              onClick={() => reachable && onSelect?.(n)}
              aria-current={active ? 'step' : undefined}
              aria-disabled={!active && !reachable ? 'true' : undefined}
              className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-brand-500 text-white '
                  : reachable
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-pointer hover:bg-emerald-100/70'
                    : completed
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                      : 'bg-slate-100 text-slate-400 cursor-default'
              }`}
            >
              <span className="w-4 h-4 rounded-full flex items-center justify-center text-[10px] bg-black/15">
                {completed ? <Check className="w-3 h-3 stroke-[3]" /> : n}
              </span>
              {s.short ? (
                <>
                  <span className="sm:hidden">{s.short}</span>
                  <span className="hidden sm:inline">{s.label}</span>
                </>
              ) : (
                <span>{s.label}</span>
              )}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

import React from 'react';
import useSafetyLang from '../hooks/useSafetyLang';
import { safetyCopy } from '../utils/safetyCopy';

/** Compact EN | Pidgin pill. `tone` matches the surface it sits on. */
export default function SafetyLangToggle({ tone = 'slate', className = '' }) {
  const [lang, setLang] = useSafetyLang();
  const active = tone === 'amber' ? 'bg-amber-900 text-white' : tone === 'emerald' ? 'bg-emerald-800 text-white' : 'bg-slate-900 text-white';
  const idle = tone === 'amber' ? 'text-amber-800 hover:text-amber-950' : tone === 'emerald' ? 'text-emerald-800 hover:text-emerald-950' : 'text-slate-500 hover:text-slate-800';
  const frame = tone === 'amber' ? 'border-amber-200 bg-white/70' : tone === 'emerald' ? 'border-emerald-200 bg-white/70' : 'border-slate-200 bg-white';
  return (
    <div
      role="group"
      aria-label={safetyCopy(lang).toggleLabel}
      className={`inline-flex items-center p-0.5 rounded-full border text-[10px] font-bold leading-none ${frame} ${className}`}
    >
      {[
        ['en', 'EN'],
        ['pcm', 'Pidgin'],
      ].map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={lang === value}
          onClick={(e) => {
            e.stopPropagation();
            setLang(value);
          }}
          className={`px-2 py-1 rounded-full transition-colors cursor-pointer ${lang === value ? active : idle}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

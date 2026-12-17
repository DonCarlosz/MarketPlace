import React from 'react';
import { Check, RefreshCw, Sparkles, Wrench } from 'lucide-react';

// The trading mode cards. Single listing shows all three; Bulk post shows the two goods modes.
export const MODE_CARD_DEFS = {
  'second-hand': {
    label: 'Second-hand',
    blurb: 'Pre-loved graded gadgets, furniture, road bikes, tools',
    Icon: RefreshCw,
    active: 'border-brand-600 bg-brand-50/50 text-brand-950 ring-2 ring-brand-100',
    icon: 'bg-brand-100 text-brand-700',
    tick: 'bg-brand-600',
  },
  new: {
    label: 'Brand-New',
    blurb: 'Factory-sealed electronics, boutique fashion, crafts',
    Icon: Sparkles,
    active: 'border-emerald-600 bg-emerald-50/50 text-emerald-950 ring-2 ring-emerald-100',
    icon: 'bg-emerald-100 text-emerald-700',
    tick: 'bg-emerald-600',
  },
  service: {
    label: 'Local Services',
    blurb: 'Barbers, braiders, mechanics, phone repair, tutors',
    Icon: Wrench,
    active: 'border-sky-600 bg-sky-50/50 text-sky-950 ring-2 ring-sky-100',
    icon: 'bg-sky-100 text-sky-700',
    tick: 'bg-sky-600',
  },
};

export default function ModeCards({ modes = ['second-hand', 'new', 'service'], value, onChange }) {
  const cols = modes.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2';
  return (
    <div className={`grid grid-cols-1 ${cols} gap-3`}>
      {modes.map((m) => {
        const def = MODE_CARD_DEFS[m];
        const selected = value === m;
        const { Icon } = def;
        return (
          <button
            key={m}
            type="button"
            onClick={() => onChange?.(m)}
            aria-pressed={selected}
            className={`p-4 rounded-2xl border-2 text-left transition cursor-pointer relative ${
              selected ? def.active : 'border-slate-200 hover:border-slate-300 text-slate-700 bg-white'
            }`}
          >
            <div className={`w-9 h-9 rounded-xl ${def.icon} flex items-center justify-center mb-2.5`}>
              <Icon className="w-4 h-4" />
            </div>
            <h4 className="text-sm font-bold">{def.label}</h4>
            <p className="text-[11px] text-slate-500 mt-1 leading-snug">{def.blurb}</p>
            {selected && (
              <div className={`absolute top-3 right-3 w-5 h-5 rounded-full ${def.tick} text-white flex items-center justify-center`}>
                <Check className="w-3 h-3 stroke-[3]" />
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}

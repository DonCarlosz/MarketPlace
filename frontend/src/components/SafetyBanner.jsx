import React, { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import useSafetyLang from '../hooks/useSafetyLang';
import { safetyCopy } from '../utils/safetyCopy';

export default function SafetyBanner() {
 const [dismissed, setDismissed] = useState(false);
 const [lang] = useSafetyLang();
 const sc = safetyCopy(lang);

 if (dismissed) return null;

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
 onClick={() => setDismissed(true)}
 className="p-1 text-emerald-700 hover:text-emerald-950 hover:bg-emerald-100 rounded-full transition shrink-0"
 title="Dismiss banner"
 aria-label="Dismiss banner"
 >
 <X className="w-3.5 h-3.5" />
 </button>
 </div>
 </div>
 );
}

import React from 'react';

// Small status chip for an inbox row: Sold, Unavailable, Removed or Offer pending
export default function ListingStatusChip({ preview }) {
  if (!preview) return null;
  if (preview.removed) {
    return (
      <span className="text-[9px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded-full border border-slate-200 shrink-0">
        Removed
      </span>
    );
  }
  if (preview.sold) {
    return (
      <span className="text-[9px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded-full border border-rose-200 shrink-0">
        {preview.soldLabel}
      </span>
    );
  }
  if (preview.unavailable) {
    return (
      <span className="text-[9px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded-full border border-amber-200 shrink-0">
        Unavailable
      </span>
    );
  }
  if (preview.hasPendingOffer) {
    return (
      <span className="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded-full border border-amber-200 shrink-0">
        Offer pending
      </span>
    );
  }
  return null;
}

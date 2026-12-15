import React from 'react';
import { resolveMediaUrl } from '../../services/api';

// Product thumbnail for inbox rows. Shows a neutral placeholder when there is no photo or the listing was removed.
export default function ListingThumb({ preview, className = 'w-5 h-5 rounded' }) {
  return (
    <div className={`${className} bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center`}>
      {preview?.image ? (
        <img src={resolveMediaUrl(preview.image)} alt="" loading="lazy" className={`w-full h-full object-cover ${preview.sold ? 'opacity-60' : ''}`} />
      ) : (
        <span className="text-[7px] font-bold text-slate-400 uppercase">{preview?.removed ? 'N/A' : 'Item'}</span>
      )}
    </div>
  );
}

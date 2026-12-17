import React from 'react';
import { RotateCcw, X, AlertCircle } from 'lucide-react';
import { formatSaving } from '../utils/imageCompress';

/** One in-flight photo: preview, thin progress bar, size saving, and Retry when it failed. */
export default function UploadTile({ item, onRetry, onRemove, className = '' }) {
  const failed = item.status === 'failed';
  const pct = Math.round((item.progress || 0) * 100);
  const label =
    item.status === 'compressing'
      ? 'Compressing'
      : item.status === 'uploading'
        ? `${pct}%`
        : item.status === 'queued'
          ? 'Waiting'
          : failed
            ? 'Failed'
            : 'Done';
  return (
    <div className={`relative aspect-square rounded-2xl overflow-hidden border-2 bg-slate-100 ${failed ? 'border-rose-300' : 'border-slate-200'} ${className}`}>
      <img src={item.previewUrl} alt="" className={`w-full h-full object-cover ${failed ? 'opacity-50' : 'opacity-70'}`} />
      <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-slate-900/70 to-transparent">
        {failed ? (
          <button
            type="button"
            onClick={() => onRetry?.(item.id)}
            className="w-full inline-flex items-center justify-center gap-1 py-1 rounded-lg bg-white text-[10px] font-bold text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        ) : (
          <>
            <div className="h-1 rounded-full bg-white/30 overflow-hidden">
              <div
                className="h-full bg-white transition-[width] duration-200"
                style={{ width: `${item.status === 'compressing' ? 8 : Math.max(4, pct)}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[9px] font-semibold text-white">
              <span>{label}</span>
              {item.finalSize && item.compressed ? <span className="truncate ml-1">{formatSaving(item.originalSize, item.finalSize)}</span> : null}
            </div>
          </>
        )}
      </div>
      {failed && (
        <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[9px] font-bold max-w-[calc(100%-2.75rem)]" title={item.error}>
          <AlertCircle className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate">{item.error || 'Failed'}</span>
        </span>
      )}
      {(failed || item.status === 'queued') && onRemove && (
        <button
          type="button"
          onClick={() => onRemove(item.id)}
          title="Remove photo"
          className="absolute top-1.5 right-1.5 p-1 bg-slate-900/80 hover:bg-rose-600 text-white rounded-full transition cursor-pointer"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

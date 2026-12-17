import React, { useEffect, useState } from 'react';
import API, { resolveMediaUrl } from '../services/api';
import { useToast } from '../context/ToastContext';
import ResponsiveSheet from './ResponsiveSheet';
import { Loader2, Store, ChevronRight } from 'lucide-react';

const timeAgo = (value) => {
  if (!value) return '';
  const diff = Date.now() - new Date(value).getTime();
  const mins = Math.round(diff / 60000);
  if (mins < 60) return 'Chatted recently';
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Chatted ${hours}h ago`;
  const days = Math.round(hours / 24);
  return `Chatted ${days}d ago`;
};

/**
 * "Who bought this?" quick pick for goods. Lists people who chatted about the listing,
 * plus "Sold outside oBuy". Never used for services (they are completed, not sold).
 */
export default function MarkSoldSheet({ open, listing, onClose, onSold }) {
  const { showToast } = useToast();
  const [buyers, setBuyers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submittingId, setSubmittingId] = useState(null);

  useEffect(() => {
    if (!open || !listing?._id) return undefined;
    let cancelled = false;
    setLoading(true);
    setBuyers([]);
    API.get(`/listings/${listing._id}/buyers`)
      .then((res) => {
        if (!cancelled) setBuyers(res.data?.buyers || []);
      })
      .catch(() => {
        if (!cancelled) setBuyers([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, listing?._id]);

  const markSold = async (buyer) => {
    if (!listing?._id || submittingId) return;
    const key = buyer?._id || 'outside';
    setSubmittingId(key);
    try {
      const res = await API.post(`/listings/${listing._id}/mark-sold`, { soldToUserId: buyer?._id || null });
      if (res.data?.success) {
        showToast(
          buyer ? `Marked as sold. We asked ${buyer.name.split(' ')[0]} to leave a review.` : 'Marked as sold.',
          'success'
        );
        onSold?.(res.data.listing);
        onClose?.();
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Could not mark this item as sold.', 'error');
    } finally {
      setSubmittingId(null);
    }
  };

  const rowClass =
    'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 transition text-left cursor-pointer disabled:opacity-60';

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title="Who bought this?"
      description="Pick the buyer so they can leave you a review."
      maxWidth="max-w-sm"
      bodyClassName="px-5 pt-3 pb-6 sm:p-6"
    >
      <div className="space-y-2">
        {loading ? (
          <div className="flex items-center justify-center py-6 text-xs text-slate-400 gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading chats...</span>
          </div>
        ) : (
          buyers.map((b) => (
            <button key={b._id} type="button" disabled={Boolean(submittingId)} onClick={() => markSold(b)} className={rowClass}>
              <span className="w-9 h-9 rounded-full bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center text-xs font-bold text-slate-600 shrink-0">
                {b.avatar ? (
                  <img src={resolveMediaUrl(b.avatar)} alt="" className="w-full h-full object-cover" decoding="async" />
                ) : (
                  (b.name || 'M').charAt(0).toUpperCase()
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-slate-900 truncate">{b.name}</span>
                <span className="block text-[11px] text-slate-500">{timeAgo(b.lastMessageAt)}</span>
              </span>
              {submittingId === b._id ? (
                <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-300" />
              )}
            </button>
          ))
        )}

        <button type="button" disabled={Boolean(submittingId)} onClick={() => markSold(null)} className={rowClass}>
          <span className="w-9 h-9 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
            <Store className="w-4 h-4 text-slate-500" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold text-slate-900">Sold outside oBuy</span>
            <span className="block text-[11px] text-slate-500">Just mark it as sold</span>
          </span>
          {submittingId === 'outside' ? <Loader2 className="w-4 h-4 animate-spin text-slate-400" /> : null}
        </button>

        {!loading && buyers.length === 0 && (
          <p className="text-[11px] text-slate-400 text-center pt-1">No chats about this item yet.</p>
        )}
      </div>
    </ResponsiveSheet>
  );
}

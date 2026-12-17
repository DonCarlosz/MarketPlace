import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import API from '../services/api';
import { useToast } from '../context/ToastContext';
import { BellRing, X, ChevronRight } from 'lucide-react';

/**
 * Compact list of the user's saved searches. Renders nothing until at least one exists,
 * so the Favorites page stays clean for people who never save a search.
 */
export default function SavedSearchesPanel() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [items, setItems] = useState([]);
  const [removingId, setRemovingId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await API.get('/saved-searches');
      if (res.data?.success) setItems(res.data.savedSearches || []);
    } catch {
      // Non-critical panel
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleOpen = (item) => {
    setItems((prev) => prev.map((s) => (s._id === item._id ? { ...s, newMatchCount: 0 } : s)));
    navigate(item.url || '/market');
  };

  const handleDelete = async (item) => {
    if (removingId) return;
    setRemovingId(item._id);
    try {
      await API.delete(`/saved-searches/${item._id}`);
      setItems((prev) => prev.filter((s) => s._id !== item._id));
      showToast('Saved search removed.', 'info');
    } catch {
      showToast('Could not remove this saved search.', 'error');
    } finally {
      setRemovingId(null);
    }
  };

  if (items.length === 0) return null;

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
          <BellRing className="w-3.5 h-3.5 text-slate-500" />
          <span>Saved searches</span>
        </h2>
        <span className="text-[11px] text-slate-400">We notify you about new matches</span>
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {items.map((item) => (
          <div
            key={item._id}
            className="shrink-0 flex items-center gap-1 pl-3 pr-1 py-1 rounded-full bg-white border border-slate-200 hover:border-slate-300 transition"
          >
            <button
              type="button"
              onClick={() => handleOpen(item)}
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer max-w-[220px]"
            >
              <span className="truncate">{item.name}</span>
              {item.newMatchCount > 0 ? (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-brand-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {item.newMatchCount > 9 ? '9+' : item.newMatchCount}
                </span>
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
              )}
            </button>
            <button
              type="button"
              aria-label={`Remove saved search ${item.name}`}
              disabled={removingId === item._id}
              onClick={() => handleDelete(item)}
              className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

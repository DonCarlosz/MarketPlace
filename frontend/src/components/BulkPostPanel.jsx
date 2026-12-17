import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import API from '../services/api';
import usePhotoUploads from '../hooks/usePhotoUploads';
import UploadTile from './UploadTile';
import { fileToAiPayload, formatSaving } from '../utils/imageCompress';
import { CATEGORIES_BY_MODE, normalizeCategory, categoryHidesCondition } from '../shared/taxonomy';
import { NIGERIA_STATES, getState, inferStateLga } from '../shared/nigeria';
import { marketListingsCache, landingRouteCache, profileRouteCache } from '../utils/routeCache';
import {
  Upload,
  Sparkles,
  Loader2,
  Check,
  CheckCircle2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Images,
  Plus,
  X,
} from 'lucide-react';

const MAX_PHOTOS = 20;
const MAX_PER_ITEM = 12;
const AI_CONCURRENCY = 2;
const CONDITIONS = [
  { value: 'like-new', label: 'Like new' },
  { value: 'good', label: 'Used - Good' },
  { value: 'fair', label: 'Used - Fair' },
  { value: 'for-parts', label: 'For parts' },
];

let groupSeq = 0;
const newGroup = (photoIds = []) => ({
  id: `g_${Date.now()}_${(groupSeq += 1)}`,
  photoIds,
  hint: '',
  title: '',
  category: '',
  condition: '',
  description: '',
  price: '',
  aiPrice: null,
  itemSpecifics: {},
  ai: 'idle', // idle | drafting | done | failed
  publish: 'idle', // idle | publishing | done | failed | skipped
  error: '',
  listingId: null,
  place: null, // per-item location override { city, state }
});

// Run async jobs with a small concurrency cap (keeps Gemini and slow networks happy)
const runPool = async (jobs, size) => {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, jobs.length) }, async () => {
    while (i < jobs.length) {
      const job = jobs[i];
      i += 1;
      await job();
    }
  });
  await Promise.all(workers);
};

const inputCls =
  'w-full text-xs sm:text-sm border border-slate-300 rounded-xl px-3 py-2.5 bg-white focus:outline-none focus:border-brand-600';
const smallBtn =
  'inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

function StepDots({ step }) {
  const steps = ['Photos', 'Group', 'Draft & publish'];
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-bold select-none">
      {steps.map((label, idx) => {
        const n = idx + 1;
        const state = n === step ? 'current' : n < step ? 'done' : 'todo';
        return (
          <React.Fragment key={label}>
            {idx > 0 && <ChevronRight className="w-3 h-3 text-slate-300" />}
            <span
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg ${
                state === 'current' ? 'bg-slate-900 text-white' : state === 'done' ? 'text-emerald-700' : 'text-slate-400'
              }`}
            >
              {state === 'done' ? <Check className="w-3 h-3" /> : <span>{n}</span>}
              <span>{label}</span>
            </span>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default function BulkPostPanel({ user, showToast, navigate }) {
  const [step, setStep] = useState(1);
  const [mode, setMode] = useState('second-hand');
  const [grouping, setGrouping] = useState('single'); // single | group
  const [groups, setGroups] = useState([]);
  const [selected, setSelected] = useState([]); // photo ids selected for moving
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [notice, setNotice] = useState('');

  const defaultCity = user?.location?.city && user.location.city !== 'All Locations' ? user.location.city : '';
  const [city, setCity] = useState(defaultCity);
  const [placeState, setPlaceState] = useState(() => inferStateLga({ city: defaultCity }).state || '');
  const [placeLga, setPlaceLga] = useState(() => inferStateLga({ city: defaultCity }).lga || '');
  const [stateTouched, setStateTouched] = useState(false);

  const uploads = usePhotoUploads();
  const photos = useMemo(() => uploads.items.filter((it) => it.status === 'done' && it.image?.url), [uploads.items]);
  const photoById = useMemo(() => new Map(uploads.items.map((it) => [it.id, it])), [uploads.items]);
  const failed = uploads.items.filter((it) => it.status === 'failed');
  const savedBytes = uploads.items.reduce(
    (acc, it) => (it.finalSize && it.compressed ? { from: acc.from + it.originalSize, to: acc.to + it.finalSize } : acc),
    { from: 0, to: 0 }
  );
  const fileInputRef = useRef(null);

  // Keep State and LGA in step with the town until the seller picks a state by hand
  useEffect(() => {
    if (stateTouched) return;
    const inferred = inferStateLga({ city });
    if (inferred.state) {
      setPlaceState(inferred.state);
      setPlaceLga(inferred.lga || '');
    }
  }, [city, stateTouched]);

  const addPhotos = (fileList) => {
    const room = MAX_PHOTOS - uploads.items.length;
    const files = Array.from(fileList || []);
    if (files.length > room) setNotice(`Up to ${MAX_PHOTOS} photos per batch. Added the first ${Math.max(0, room)}.`);
    else setNotice('');
    if (room > 0) uploads.addFiles(files.slice(0, room));
  };

  // Rebuild groups so every uploaded photo sits in exactly one item, keeping existing work
  const syncGroups = (strategy = grouping) => {
    const doneIds = photos.map((p) => p.id);
    setGroups((prev) => {
      if (strategy === 'single') {
        const byPhoto = new Map(prev.filter((g) => g.photoIds.length === 1).map((g) => [g.photoIds[0], g]));
        return doneIds.map((id) => byPhoto.get(id) || newGroup([id]));
      }
      const kept = prev
        .map((g) => ({ ...g, photoIds: g.photoIds.filter((id) => doneIds.includes(id)) }))
        .filter((g) => g.photoIds.length > 0);
      const placed = new Set(kept.flatMap((g) => g.photoIds));
      const extra = doneIds.filter((id) => !placed.has(id)).map((id) => newGroup([id]));
      return [...kept, ...extra];
    });
    setSelected([]);
  };

  const goToGroupStep = () => {
    syncGroups();
    setStep(2);
  };

  const switchGrouping = (next) => {
    setGrouping(next);
    syncGroups(next);
  };

  const togglePhoto = (photoId) => {
    if (grouping !== 'group') return;
    setSelected((prev) => (prev.includes(photoId) ? prev.filter((id) => id !== photoId) : [...prev, photoId]));
  };

  const moveSelectedTo = (targetId) => {
    if (selected.length === 0) return;
    setGroups((prev) => {
      let next = prev.map((g) => ({ ...g, photoIds: g.photoIds.filter((id) => !selected.includes(id)) }));
      if (targetId === 'new') {
        next.push(newGroup(selected.slice(0, MAX_PER_ITEM)));
      } else {
        next = next.map((g) =>
          g.id === targetId ? { ...g, photoIds: [...g.photoIds, ...selected].slice(0, MAX_PER_ITEM) } : g
        );
      }
      // Photos that did not fit (over 12 in one item) get their own item instead of vanishing
      const placed = new Set(next.flatMap((g) => g.photoIds));
      const leftovers = selected.filter((id) => !placed.has(id));
      if (leftovers.length) next.push(newGroup(leftovers));
      return next.filter((g) => g.photoIds.length > 0);
    });
    setSelected([]);
  };

  // Editing a field clears that item's publish error; internal status updates pass publish/ai explicitly
  const updateGroup = (id, changes) =>
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== id) return g;
        const isEdit = !('publish' in changes) && !('ai' in changes);
        return {
          ...g,
          ...changes,
          ...(isEdit && (g.publish === 'failed' || g.publish === 'skipped') ? { publish: 'idle', error: '' } : {}),
        };
      })
    );

  // ---- AI drafting ----
  const draftOne = async (group) => {
    updateGroup(group.id, { ai: 'drafting', error: '' });
    try {
      const cover = photoById.get(group.photoIds[0]);
      let imagePayload = {};
      try {
        const source = cover?.compressedFile || cover?.file;
        if (source) {
          const p = await fileToAiPayload(source);
          if (p.imageBase64 && p.imageBase64.length < 3.5 * 1024 * 1024) imagePayload = p;
        }
      } catch {
        // Draft from the hint alone
      }
      const res = await API.post('/ai/draft-listing', {
        prompt: group.hint.trim() || (imagePayload.imageBase64 ? '' : 'Item for sale'),
        mode,
        category: group.category || '',
        ...imagePayload,
      });
      const d = res.data?.draft;
      if (!res.data?.success || !d) throw new Error('No draft');
      setGroups((prev) =>
        prev.map((g) =>
          g.id === group.id
            ? {
                ...g,
                ai: 'done',
                title: g.title || d.title || '',
                description: g.description || d.description || '',
                category: normalizeCategory(mode, d.category || g.category) || g.category,
                condition: mode === 'new' ? 'brand-new' : g.condition || d.condition || 'good',
                aiPrice: Number(d.suggestedPrice) > 0 ? Number(d.suggestedPrice) : null,
                itemSpecifics: { ...(d.itemSpecifics || {}), ...g.itemSpecifics },
              }
            : g
        )
      );
    } catch (err) {
      const status = err?.response?.status;
      updateGroup(group.id, {
        ai: 'failed',
        error: status === 429 ? 'AI is busy. Try again in a few minutes.' : 'AI draft failed. Fill this one in yourself or retry.',
      });
    }
  };

  const draftAll = async () => {
    if (drafting) return;
    setDrafting(true);
    const pending = groups.filter((g) => g.ai !== 'done' && g.publish !== 'done');
    await runPool(pending.map((g) => () => draftOne(g)), AI_CONCURRENCY);
    setDrafting(false);
  };

  // ---- Publish ----
  const validate = (g) => {
    const placeCity = (g.place?.city ?? city).trim();
    if (g.title.trim().length < 4) return 'Add a title (at least 4 characters).';
    if (!g.category) return 'Pick a category.';
    if (g.description.trim().length < 10) return 'Add a short description (at least 10 characters).';
    if (g.price === '' || !Number.isFinite(Number(g.price)) || Number(g.price) < 0) return 'Enter the price.';
    if (!placeCity) return 'Add the town or city.';
    return '';
  };

  const publishAll = async () => {
    if (publishing) return;
    if (!termsAgreed) {
      setNotice('Please tick the safe meetup agreement first.');
      return;
    }
    const targets = groups.filter((g) => g.publish !== 'done');
    let firstInvalid = null;
    const checked = targets.map((g) => ({ g, problem: validate(g) }));
    checked.forEach(({ g, problem }) => {
      if (problem) {
        updateGroup(g.id, { publish: 'failed', error: problem });
        if (!firstInvalid) firstInvalid = g.id;
      }
    });
    if (firstInvalid) {
      setNotice('Some items need a little more detail. They are marked below.');
      document.getElementById(`bulk-item-${firstInvalid}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setNotice('');
    setPublishing(true);
    let stopReason = '';
    let published = 0;
    for (const g of targets) {
      if (stopReason) {
        updateGroup(g.id, { publish: 'skipped', error: stopReason });
        continue;
      }
      updateGroup(g.id, { publish: 'publishing', error: '' });
      const usePlace = g.place || { city, state: placeState, lga: placeLga };
      const hides = categoryHidesCondition(mode, g.category);
      const payload = {
        mode,
        title: g.title.trim(),
        description: g.description.trim(),
        price: Number(g.price),
        priceType: 'fixed',
        category: g.category,
        condition: hides ? 'not-applicable' : mode === 'new' ? 'brand-new' : g.condition || 'good',
        images: g.photoIds.map((id) => photoById.get(id)?.image).filter(Boolean).map((img) => ({ url: img.url })),
        itemSpecifics: g.itemSpecifics || {},
        acceptsOffers: true,
        minimumOfferPrice: 0,
        allowsDelivery: false,
        city: String(usePlace.city || '').trim(),
        neighborhood: '',
        state: usePlace.state || undefined,
        lga: usePlace.lga || undefined,
        preferredMeetup: '',
      };
      try {
        const res = await API.post('/listings', payload);
        if (!res.data?.success || !res.data.listing?._id) throw new Error('Not published');
        published += 1;
        updateGroup(g.id, { publish: 'done', listingId: res.data.listing._id });
      } catch (err) {
        const code = err?.response?.data?.code;
        const message = err?.response?.data?.message || 'Could not publish. Check your connection and retry.';
        updateGroup(g.id, { publish: 'failed', error: message });
        // Posting caps apply to every remaining item, so stop instead of failing each one
        if (code === 'new_account_posting_limit' || err?.response?.status === 429) stopReason = message;
      }
    }
    setPublishing(false);
    if (published > 0) {
      marketListingsCache.clear();
      landingRouteCache.clear();
      profileRouteCache.clear();
      showToast(`${published} listing${published === 1 ? '' : 's'} published.`, 'success');
    }
  };

  const doneCount = groups.filter((g) => g.publish === 'done').length;
  const allPublished = groups.length > 0 && doneCount === groups.length;
  const lgaOptions = getState(placeState)?.lgas || [];

  // ---------------- Render ----------------
  return (
    <div className="bg-white border-y sm:border border-slate-200 sm:rounded-2xl">
      <div className="px-4 sm:px-6 pt-4 pb-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <StepDots step={step} />
        <span className="text-[11px] text-slate-400">For physical items. Services post one at a time.</span>
      </div>

      {notice && (
        <div className="mx-4 sm:mx-6 mt-4 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* STEP 1: Photos */}
      {step === 1 && (
        <div className="px-4 sm:px-6 py-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 text-xs font-bold">
              {[
                ['second-hand', 'Second-hand'],
                ['new', 'Brand-new'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${mode === value ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-500'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500">
              {uploads.items.length}/{MAX_PHOTOS} photos
            </span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
            {uploads.items.map((it) =>
              it.status === 'done' ? (
                <div key={it.id} className="relative aspect-square rounded-2xl overflow-hidden border-2 border-slate-200 bg-slate-100">
                  <img src={it.previewUrl} alt="" className="w-full h-full object-cover" />
                  <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/90 text-[9px] font-bold text-emerald-700">
                    <Check className="w-2.5 h-2.5" />
                    {it.compressed && it.finalSize ? formatSaving(it.originalSize, it.finalSize) : 'Uploaded'}
                  </span>
                  <button
                    type="button"
                    onClick={() => uploads.remove(it.id)}
                    title="Remove photo"
                    className="absolute top-1.5 right-1.5 p-1 bg-slate-900/80 hover:bg-rose-600 text-white rounded-full transition cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <UploadTile key={it.id} item={it} onRetry={uploads.retry} onRemove={uploads.remove} />
              )
            )}
            {uploads.items.length < MAX_PHOTOS && (
              <label className="aspect-square rounded-2xl border-2 border-dashed border-slate-300 hover:border-brand-500 flex flex-col items-center justify-center cursor-pointer transition bg-slate-50 hover:bg-brand-50/40 p-2 text-center">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    addPhotos(e.target.files);
                    e.target.value = '';
                  }}
                />
                <Upload className="w-4 h-4 text-slate-500 mb-1" />
                <span className="text-[10px] font-bold text-slate-600">Add photos</span>
                <span className="text-[9px] text-slate-400">Up to {MAX_PHOTOS}</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {photos.length} uploaded
              {savedBytes.from > 0 ? ` · compressed ${formatSaving(savedBytes.from, savedBytes.to)}` : ''}
            </span>
            {failed.length > 0 && (
              <button type="button" onClick={uploads.retryAll} className="font-bold text-rose-700 hover:text-rose-900 cursor-pointer">
                Retry {failed.length} failed
              </button>
            )}
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={photos.length === 0 || uploads.busy}
              onClick={goToGroupStep}
              className={`${smallBtn} bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5`}
            >
              {uploads.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>{uploads.busy ? 'Uploading...' : 'Next: group into items'}</span>
              {!uploads.busy && <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Group */}
      {step === 2 && (
        <div className="px-4 sm:px-6 py-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 text-xs font-bold self-start">
              {[
                ['single', '1 photo per item'],
                ['group', 'Group photos'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => switchGrouping(value)}
                  className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${grouping === value ? 'bg-white text-slate-900 border border-slate-200' : 'text-slate-500'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500">
              {groups.length} item{groups.length === 1 ? '' : 's'}
              {grouping === 'group' ? ' · Tap photos, then choose where they go' : ''}
            </span>
          </div>

          <div className={grouping === 'single' ? 'grid grid-cols-2 sm:grid-cols-4 gap-3' : 'space-y-3'}>
            {groups.map((g, idx) => (
              <div key={g.id} className="rounded-2xl border border-slate-200 p-2.5 space-y-2 bg-white">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
                  <span>Item {idx + 1}</span>
                  <span className="text-slate-400 font-semibold">
                    {g.photoIds.length} photo{g.photoIds.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className={grouping === 'single' ? '' : 'flex gap-2 overflow-x-auto no-scrollbar pb-0.5'}>
                  {g.photoIds.map((pid) => {
                    const p = photoById.get(pid);
                    const isSel = selected.includes(pid);
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => togglePhoto(pid)}
                        aria-pressed={isSel}
                        className={`relative shrink-0 rounded-xl overflow-hidden border-2 transition ${
                          grouping === 'single' ? 'w-full aspect-square cursor-default' : 'w-16 h-16 sm:w-20 sm:h-20 cursor-pointer'
                        } ${isSel ? 'border-brand-600 ring-2 ring-brand-100' : 'border-transparent'}`}
                      >
                        <img src={p?.previewUrl} alt="" className="w-full h-full object-cover" />
                        {isSel && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-brand-600 text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={g.hint}
                  maxLength={140}
                  onChange={(e) => updateGroup(g.id, { hint: e.target.value })}
                  placeholder="What is it? (optional, helps AI)"
                  className="w-full text-[11px] border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-brand-600"
                />
              </div>
            ))}
          </div>

          {grouping === 'group' && selected.length > 0 && (
            <div className="sticky bottom-20 md:bottom-4 z-10 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur px-3 py-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-bold text-slate-700 shrink-0">Move {selected.length} to</span>
              {groups.map((g, idx) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => moveSelectedTo(g.id)}
                  className="shrink-0 px-2.5 py-1 rounded-full border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Item {idx + 1}
                </button>
              ))}
              <button
                type="button"
                onClick={() => moveSelectedTo('new')}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                New item
              </button>
              <button
                type="button"
                onClick={() => setSelected([])}
                className="shrink-0 text-[11px] font-semibold text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}

          <div className="flex justify-between pt-1">
            <button type="button" onClick={() => setStep(1)} className={`${smallBtn} border border-slate-200 text-slate-700 hover:bg-slate-50`}>
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Photos</span>
            </button>
            <button
              type="button"
              disabled={groups.length === 0}
              onClick={() => {
                setSelected([]);
                setStep(3);
              }}
              className={`${smallBtn} bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5`}
            >
              <span>Next: details</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: AI draft & publish */}
      {step === 3 && (
        <div className="px-4 sm:px-6 py-5 space-y-4">
          {/* Shared location */}
          <div className="rounded-2xl border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <MapPin className="w-3.5 h-3.5 text-slate-500" />
              <span>Location for all items</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={city}
                maxLength={80}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Town / City, e.g. Benin City"
                className={inputCls}
                aria-label="Town or city"
              />
              <select
                value={placeState}
                onChange={(e) => {
                  setStateTouched(true);
                  setPlaceState(e.target.value);
                  setPlaceLga('');
                }}
                className={`${inputCls} cursor-pointer`}
                aria-label="State"
              >
                <option value="">State</option>
                {NIGERIA_STATES.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.label}
                  </option>
                ))}
              </select>
              <select
                value={placeLga}
                disabled={!placeState}
                onChange={(e) => setPlaceLga(e.target.value)}
                className={`${inputCls} cursor-pointer disabled:bg-slate-50`}
                aria-label="LGA"
              >
                <option value="">LGA</option>
                {lgaOptions.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              AI fills title, category, description and condition. You set the price.
            </span>
            <button
              type="button"
              onClick={draftAll}
              disabled={drafting || publishing || groups.every((g) => g.ai === 'done' || g.publish === 'done')}
              className={`${smallBtn} border border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100`}
            >
              {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>
                {drafting
                  ? `Drafting ${groups.filter((g) => g.ai === 'done').length}/${groups.length}...`
                  : 'Draft all with AI'}
              </span>
            </button>
          </div>

          <div className="space-y-3">
            {groups.map((g, idx) => {
              const cover = photoById.get(g.photoIds[0]);
              const hides = categoryHidesCondition(mode, g.category);
              const locked = g.publish === 'done' || g.publish === 'publishing';
              return (
                <div
                  key={g.id}
                  id={`bulk-item-${g.id}`}
                  className={`rounded-2xl border p-3 space-y-2.5 ${
                    g.publish === 'done' ? 'border-emerald-200 bg-emerald-50/30' : g.publish === 'failed' ? 'border-rose-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex gap-3">
                    <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-slate-100 shrink-0">
                      {cover && <img src={cover.previewUrl} alt="" className="w-full h-full object-cover" />}
                      {g.photoIds.length > 1 && (
                        <span className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-slate-900/80 text-white text-[9px] font-bold">
                          <Images className="w-2.5 h-2.5" />
                          {g.photoIds.length}
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-500">Item {idx + 1}</span>
                        <span className="text-[10px] font-semibold">
                          {g.publish === 'done' ? (
                            <Link to={`/listing/${g.listingId}`} className="inline-flex items-center gap-1 text-emerald-700 hover:underline">
                              <CheckCircle2 className="w-3 h-3" /> Published · View
                            </Link>
                          ) : g.publish === 'publishing' ? (
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <Loader2 className="w-3 h-3 animate-spin" /> Publishing
                            </span>
                          ) : g.ai === 'drafting' ? (
                            <span className="inline-flex items-center gap-1 text-brand-700">
                              <Loader2 className="w-3 h-3 animate-spin" /> Drafting
                            </span>
                          ) : g.ai === 'done' ? (
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <Sparkles className="w-3 h-3 text-brand-500" /> AI draft
                            </span>
                          ) : null}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={g.title}
                        maxLength={80}
                        disabled={locked}
                        onChange={(e) => updateGroup(g.id, { title: e.target.value })}
                        placeholder="Title"
                        className={inputCls}
                        aria-label={`Item ${idx + 1} title`}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={g.category}
                      disabled={locked}
                      onChange={(e) => updateGroup(g.id, { category: e.target.value })}
                      className={`${inputCls} cursor-pointer ${g.category ? '' : 'text-slate-400'}`}
                      aria-label={`Item ${idx + 1} category`}
                    >
                      <option value="">Category</option>
                      {CATEGORIES_BY_MODE[mode].map((c) => (
                        <option key={c} value={c} className="text-slate-900">
                          {c}
                        </option>
                      ))}
                    </select>
                    {mode === 'new' || hides ? (
                      <div className="flex items-center px-3 text-[11px] text-slate-400 border border-slate-200 rounded-xl bg-slate-50">
                        {hides ? 'No condition needed' : 'Brand new'}
                      </div>
                    ) : (
                      <select
                        value={g.condition || 'good'}
                        disabled={locked}
                        onChange={(e) => updateGroup(g.id, { condition: e.target.value })}
                        className={`${inputCls} cursor-pointer`}
                        aria-label={`Item ${idx + 1} condition`}
                      >
                        {CONDITIONS.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-40">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">₦</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        value={g.price}
                        disabled={locked}
                        onChange={(e) => updateGroup(g.id, { price: e.target.value })}
                        placeholder="Price"
                        className={`${inputCls} pl-7`}
                        aria-label={`Item ${idx + 1} price`}
                      />
                    </div>
                    {g.aiPrice && g.price === '' && !locked && (
                      <button
                        type="button"
                        onClick={() => updateGroup(g.id, { price: String(g.aiPrice) })}
                        className="text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        AI estimate ₦{g.aiPrice.toLocaleString()} · <span className="font-bold underline underline-offset-2">Use</span>
                      </button>
                    )}
                  </div>

                  <textarea
                    rows={3}
                    value={g.description}
                    disabled={locked}
                    onChange={(e) => updateGroup(g.id, { description: e.target.value })}
                    placeholder="Description"
                    className={`${inputCls} resize-y`}
                    aria-label={`Item ${idx + 1} description`}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {g.place ? (
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <input
                          type="text"
                          value={g.place.city}
                          disabled={locked}
                          onChange={(e) => {
                            const inferred = inferStateLga({ city: e.target.value });
                            updateGroup(g.id, { place: { city: e.target.value, state: inferred.state || '', lga: inferred.lga || '' } });
                          }}
                          placeholder="Town for this item"
                          className="flex-1 sm:w-48 text-[11px] border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-brand-600"
                        />
                        <button type="button" onClick={() => updateGroup(g.id, { place: null })} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                          Use shared
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => updateGroup(g.id, { place: { city, state: placeState, lga: placeLga } })}
                        className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 cursor-pointer disabled:cursor-default"
                      >
                        <MapPin className="w-3 h-3" />
                        <span>{[city, placeState && getState(placeState)?.label].filter(Boolean).join(', ') || 'No location yet'}</span>
                        {!locked && <span className="underline underline-offset-2">Change</span>}
                      </button>
                    )}
                    {g.ai === 'failed' && !locked && (
                      <button type="button" onClick={() => draftOne(g)} className="font-bold text-brand-700 hover:text-brand-900 cursor-pointer">
                        Retry AI
                      </button>
                    )}
                  </div>

                  {g.error && g.publish !== 'done' && (
                    <p className={`text-[11px] ${g.publish === 'skipped' ? 'text-slate-500' : 'text-rose-700'}`}>{g.error}</p>
                  )}
                </div>
              );
            })}
          </div>

          {!allPublished ? (
            <div className="space-y-3 pt-1">
              <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={termsAgreed}
                  onChange={(e) => setTermsAgreed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                <span>I will meet buyers in safe public places and let them inspect each item before they pay.</span>
              </label>
              <div className="flex justify-between">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={publishing || doneCount > 0}
                  className={`${smallBtn} border border-slate-200 text-slate-700 hover:bg-slate-50`}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Group</span>
                </button>
                <button
                  type="button"
                  onClick={publishAll}
                  disabled={publishing || drafting}
                  className={`${smallBtn} bg-brand-600 hover:bg-brand-700 text-white px-4 py-2.5`}
                >
                  {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>
                    {publishing
                      ? `Publishing ${doneCount + 1}/${groups.length}...`
                      : doneCount > 0
                        ? `Publish remaining ${groups.length - doneCount}`
                        : `Publish all ${groups.length}`}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> All {groups.length} items are live.
              </span>
              <button
                type="button"
                onClick={() => navigate('/profile?tab=active')}
                className={`${smallBtn} bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-100`}
              >
                My listings
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

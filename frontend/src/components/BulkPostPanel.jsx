import React, { useEffect, useMemo, useRef, useState } from 'react';
import API, { resolveMediaUrl } from '../services/api';
import usePhotoUploads from '../hooks/usePhotoUploads';
import UploadTile from './UploadTile';
import ModeCards from './listing/ModeCards';
import { fileToAiPayload } from '../utils/imageCompress';
import { formatPrice } from '../utils/format';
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
  ArrowLeft,
  ArrowRight,
  MapPin,
  Layers,
  Combine,
  Split,
  Trash2,
  X,
  ChevronDown,
  Camera,
  Star,
  Eye,
  Plus,
} from 'lucide-react';

const MAX_PHOTOS = 20;
const MAX_PER_ITEM = 12;
const AI_CONCURRENCY = 2;
const CONDITIONS = [
  { value: 'like-new', label: 'Like new' },
  { value: 'good', label: 'Good' },
  { value: 'fair', label: 'Fair' },
  { value: 'for-parts', label: 'For parts' },
];

// Section surfaces, labels and buttons copied from the Single listing wizard
const sectionCls = 'bg-white border-b sm:border border-slate-200 sm:rounded-2xl px-4 py-5 sm:p-6 space-y-4';
const labelCls = 'block text-xs font-bold text-slate-800 uppercase tracking-wider';
const fieldCls =
  'w-full text-xs sm:text-sm border border-slate-300 rounded-xl p-3 bg-white focus:outline-none focus:border-brand-600';
const primaryBtn =
  'px-8 py-3.5 bg-brand-600 hover:bg-brand-700 text-white font-bold text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed';
const publishBtn =
  'px-8 py-3.5 bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-700 hover:to-brand-800 text-white font-black text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 active:scale-95';
const backBtn =
  'px-6 py-3 border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs sm:text-sm rounded-2xl transition inline-flex items-center gap-2 cursor-pointer';

let seq = 0;
const uid = (p) => `${p}_${Date.now().toString(36)}_${(seq += 1)}`;
const newBatchId = () => {
  const rand = Array.from({ length: 10 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  return `b_${Date.now().toString(36)}_${rand}`;
};

const newItem = (photoIds = [], extra = {}) => ({
  id: uid('item'),
  photoIds,
  title: '',
  category: '',
  condition: 'good',
  description: '',
  price: '',
  aiPrice: null,
  itemSpecifics: {},
  ai: 'idle', // idle | drafting | done | failed
  status: 'idle', // idle | working | done | failed | skipped
  error: '',
  listingId: null,
  place: null, // per-item location { city, state, lga, neighborhood } when it differs
  expanded: false,
  original: null, // edit mode snapshot, used to save only what changed
  ...extra,
});

// Run async jobs with a small concurrency cap (keeps the AI and slow networks happy)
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

const placeOf = (l) => ({
  city: l?.location?.city || '',
  neighborhood: l?.location?.neighborhood || '',
  state: l?.state || '',
  lga: l?.lga || '',
});
const samePlace = (a, b) =>
  ['city', 'neighborhood', 'state', 'lga'].every((k) => String(a?.[k] || '').trim() === String(b?.[k] || '').trim());

export default function BulkPostPanel({
  user,
  showToast,
  navigate,
  step,
  setStep,
  maxStep,
  setMaxStep,
  finished: controlledFinished,
  setFinished: setControlledFinished,
  editBatchId = null,
  focusId = null,
}) {
  const isEdit = Boolean(editBatchId);
  const [mode, setMode] = useState('new');
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState([]);
  const [removedListingIds, setRemovedListingIds] = useState([]);
  const [existingPhotos, setExistingPhotos] = useState(() => new Map());
  const [loadingBatch, setLoadingBatch] = useState(isEdit);
  const [drafting, setDrafting] = useState(false);
  const [working, setWorking] = useState(false);
  const [termsAgreed, setTermsAgreed] = useState(isEdit);
  const [notice, setNotice] = useState('');
  const [localFinished, setLocalFinished] = useState(false);
  const finished = typeof controlledFinished === 'boolean' ? controlledFinished : localFinished;
  const setFinished = setControlledFinished || setLocalFinished;
  const batchIdRef = useRef(editBatchId || newBatchId());

  const defaultCity = user?.location?.city && user.location.city !== 'All Locations' ? user.location.city : '';
  const [place, setPlace] = useState(() => {
    const inferred = inferStateLga({ city: defaultCity });
    return { city: defaultCity, neighborhood: '', state: inferred.state || '', lga: inferred.lga || '' };
  });
  const [stateTouched, setStateTouched] = useState(false);

  const uploads = usePhotoUploads();
  const uploadedDone = useMemo(() => uploads.items.filter((it) => it.status === 'done' && it.image?.url), [uploads.items]);
  const photoById = useMemo(() => {
    const m = new Map(existingPhotos);
    uploads.items.forEach((it) => m.set(it.id, it));
    return m;
  }, [uploads.items, existingPhotos]);
  const failedUploads = uploads.items.filter((it) => it.status === 'failed');

  // Keep State and LGA in step with the town until the seller picks a state by hand
  useEffect(() => {
    if (stateTouched || isEdit) return;
    const inferred = inferStateLga({ city: place.city });
    if (inferred.state) setPlace((p) => ({ ...p, state: inferred.state, lga: inferred.lga || '' }));
  }, [place.city, stateTouched, isEdit]);

  // ---- Edit mode: load every item of the batch ----
  useEffect(() => {
    if (!isEdit) return undefined;
    let cancelled = false;
    (async () => {
      setLoadingBatch(true);
      try {
        const res = await API.get(`/listings/bulk-batch/${encodeURIComponent(editBatchId)}`);
        if (cancelled) return;
        const listings = res.data?.listings || [];
        if (!listings.length) {
          setNotice('This batch could not be found.');
          return;
        }
        const photos = new Map();
        const shared = placeOf(listings[0]);
        const loaded = listings.map((l) => {
          const photoIds = (l.images || []).map((img) => {
            const id = uid('ex');
            photos.set(id, { id, status: 'done', image: { url: img.url }, previewUrl: resolveMediaUrl(img.url), existing: true });
            return id;
          });
          const lp = placeOf(l);
          const snapshot = {
            title: l.title || '',
            category: normalizeCategory(l.mode, l.category) || l.category || '',
            condition: l.condition || 'good',
            description: l.description || '',
            price: l.price !== undefined && l.price !== null ? String(l.price) : '',
            images: (l.images || []).map((img) => img.url),
            itemSpecifics: l.itemSpecifics || {},
            place: lp,
            mode: l.mode,
          };
          return newItem(photoIds, {
            listingId: l._id,
            title: snapshot.title,
            category: snapshot.category,
            condition: snapshot.condition,
            description: snapshot.description,
            price: snapshot.price,
            itemSpecifics: l.itemSpecifics || {},
            place: samePlace(lp, shared) ? null : lp,
            expanded: String(l._id) === String(focusId),
            listingStatus: l.status,
            original: snapshot,
          });
        });
        setExistingPhotos(photos);
        setMode(listings[0].mode === 'second-hand' ? 'second-hand' : 'new');
        setPlace(shared);
        setStateTouched(true);
        setItems(loaded);
        setStep(3);
        setMaxStep(3);
      } catch (err) {
        if (!cancelled) setNotice(err.response?.data?.message || 'Could not load this batch. Check your connection and try again.');
      } finally {
        if (!cancelled) setLoadingBatch(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editBatchId]);

  // Scroll to the item the seller tapped Edit on
  useEffect(() => {
    if (!isEdit || loadingBatch || !focusId) return;
    const target = items.find((it) => String(it.listingId) === String(focusId));
    if (target) {
      requestAnimationFrame(() =>
        document.getElementById(`bulk-item-${target.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingBatch]);

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    const validCats = CATEGORIES_BY_MODE[nextMode] || [];
    setItems((prev) =>
      prev.map((it) => {
        if (!it.category) return it;
        const normalized = normalizeCategory(nextMode, it.category);
        return { ...it, category: validCats.includes(normalized) ? normalized : '' };
      })
    );
  };

  // Delete newly uploaded (unpublished) photos from storage when removed from the draft batch
  const cleanupOrphanUploadUrls = (urls = []) => {
    const clean = [...new Set((urls || []).filter((u) => typeof u === 'string' && u.trim()))];
    if (clean.length === 0) return;
    API.delete('/upload', { data: { urls: clean } }).catch(() => {});
  };

  const newPhotoCount = uploads.items.length;
  const addPhotos = (fileList) => {
    const room = MAX_PHOTOS - newPhotoCount;
    const files = Array.from(fileList || []);
    if (files.length > room) setNotice(`Up to ${MAX_PHOTOS} photos at a time. Added the first ${Math.max(0, room)}.`);
    else setNotice('');
    if (room > 0) uploads.addFiles(files.slice(0, room));
  };

  const removeUploadedPhoto = (photoId) => {
    const uploadItem = uploads.items.find((u) => u.id === photoId);
    const orphanUrl = !uploadItem?.existing ? uploadItem?.image?.url : null;
    uploads.remove(photoId);
    const nextItems = items
      .map((it) => ({ ...it, photoIds: it.photoIds.filter((pid) => pid !== photoId) }))
      .filter((it) => it.photoIds.length > 0);
    setItems(nextItems);
    setSelected((prev) => prev.filter((id) => nextItems.some((it) => it.id === id)));
    if (orphanUrl) {
      const stillUsed = nextItems.some((it) =>
        it.photoIds.some((pid) => photoById.get(pid)?.image?.url === orphanUrl)
      );
      if (!stillUsed) cleanupOrphanUploadUrls([orphanUrl]);
    }
  };

  // Every uploaded photo becomes its own item unless the seller combines it (1 photo = 1 item)
  const syncItems = () => {
    const doneIds = new Set(uploadedDone.map((p) => p.id));
    setItems((prev) => {
      const kept = prev
        .map((it) => ({ ...it, photoIds: it.photoIds.filter((id) => photoById.get(id)?.existing || doneIds.has(id)) }))
        .filter((it) => it.photoIds.length > 0);
      const placed = new Set(kept.flatMap((it) => it.photoIds));
      const fresh = uploadedDone.filter((p) => !placed.has(p.id)).map((p) => newItem([p.id], { condition: 'good' }));
      return [...kept, ...fresh];
    });
    setSelected([]);
  };

  // Block leaving Step 1 via the stepper while photos are still uploading
  useEffect(() => {
    if (uploads.busy && step > 1) {
      setStep(1);
      setNotice('Please wait for your photos to finish uploading.');
    }
  }, [uploads.busy, step, setStep]);

  // Reset stepper reachability when every photo is removed in create mode
  useEffect(() => {
    if (isEdit || loadingBatch || finished) return;
    if (uploads.items.length === 0 && items.length === 0) {
      if (maxStep > 1) setMaxStep(1);
      if (step > 1) setStep(1);
    }
  }, [isEdit, loadingBatch, finished, uploads.items.length, items.length, maxStep, step, setMaxStep, setStep]);

  // Whichever way the seller moves forward (buttons or the stepper), new photos land as items
  useEffect(() => {
    if (step >= 2 && !loadingBatch) syncItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, loadingBatch, uploadedDone]);

  const goToStep = (n) => {
    if (n > 1 && uploads.busy) {
      setNotice('Please wait for your photos to finish uploading.');
      return;
    }
    setStep(n);
    setMaxStep(Math.max(maxStep, n));
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const updateItem = (id, changes) =>
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const isEditField = !('status' in changes) && !('ai' in changes) && !('expanded' in changes);
        return {
          ...it,
          ...changes,
          ...(isEditField && (it.status === 'failed' || it.status === 'skipped') ? { status: 'idle', error: '' } : {}),
        };
      })
    );

  // ---- Step 2: combine / split ----
  // Selection works on whole items: tap tiles, then Combine merges them into the first one tapped
  const toggleSelect = (itemId) =>
    setSelected((prev) => (prev.includes(itemId) ? prev.filter((x) => x !== itemId) : [...prev, itemId]));

  const combineSelected = () => {
    if (selected.length < 2) return;
    const owner = items.find((it) => it.id === selected[0]);
    if (!owner) return;
    const others = selected.slice(1).map((id) => items.find((it) => it.id === id)).filter(Boolean);
    const moving = others.flatMap((it) => it.photoIds);
    const room = MAX_PER_ITEM - owner.photoIds.length;
    if (moving.length > room) {
      setNotice(`An item can have up to ${MAX_PER_ITEM} photos.`);
      return;
    }
    const removed = others.filter((it) => it.listingId).map((it) => it.listingId);
    if (removed.length) setRemovedListingIds((r) => [...new Set([...r, ...removed])]);
    const otherIds = new Set(others.map((it) => it.id));
    setItems((prev) =>
      prev
        .filter((it) => !otherIds.has(it.id))
        .map((it) => (it.id === owner.id ? { ...it, photoIds: [...it.photoIds, ...moving] } : it))
    );
    setNotice('');
    setSelected([]);
  };

  const removeItemsByIds = (idsToRemove = []) => {
    const idSet = new Set(idsToRemove);
    if (idSet.size === 0) return;
    const targets = items.filter((x) => idSet.has(x.id));
    if (targets.length === 0) return;

    const remaining = items.filter((x) => !idSet.has(x.id));
    const remainingUrls = new Set(
      remaining.flatMap((it) => it.photoIds.map((pid) => photoById.get(pid)?.image?.url).filter(Boolean))
    );

    const listingIds = targets.filter((t) => t.listingId).map((t) => t.listingId);
    if (listingIds.length > 0) {
      setRemovedListingIds((r) => [...new Set([...r, ...listingIds])]);
    }

    const orphanUrls = [];
    targets.forEach((t) => {
      t.photoIds.forEach((pid) => {
        const meta = photoById.get(pid);
        if (!meta?.existing) {
          if (meta?.image?.url && !remainingUrls.has(meta.image.url)) {
            orphanUrls.push(meta.image.url);
          }
          uploads.remove(pid);
        }
      });
    });

    setItems(remaining);
    setSelected((prev) => prev.filter((id) => !idSet.has(id)));
    if (orphanUrls.length > 0) cleanupOrphanUploadUrls(orphanUrls);
  };

  const removeSelected = () => {
    removeItemsByIds(selected);
    setSelected([]);
  };

  const splitItem = (id) =>
    setItems((prev) => {
      const idx = prev.findIndex((it) => it.id === id);
      if (idx < 0) return prev;
      const it = prev[idx];
      const [first, ...rest] = it.photoIds;
      const extra = rest.map((pid) => newItem([pid], { condition: it.condition, place: it.place }));
      const next = [...prev];
      next.splice(idx, 1, { ...it, photoIds: [first] }, ...extra);
      return next;
    });

  const removeItem = (id) => {
    removeItemsByIds([id]);
  };

  const removePhotoFromItem = (itemId, photoId) => {
    const target = items.find((it) => it.id === itemId);
    if (!target || target.photoIds.length <= 1) return;
    const meta = photoById.get(photoId);
    const nextItems = items.map((it) =>
      it.id === itemId && it.photoIds.length > 1
        ? { ...it, photoIds: it.photoIds.filter((p) => p !== photoId) }
        : it
    );
    if (!meta?.existing) {
      const url = meta?.image?.url;
      uploads.remove(photoId);
      if (url) {
        const stillUsed = nextItems.some((it) =>
          it.photoIds.some((pid) => photoById.get(pid)?.image?.url === url)
        );
        if (!stillUsed) cleanupOrphanUploadUrls([url]);
      }
    }
    setItems(nextItems);
  };

  const setCover = (itemId, photoId) =>
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, photoIds: [photoId, ...it.photoIds.filter((p) => p !== photoId)] } : it))
    );

  // ---- AI ----
  const draftOne = async (item) => {
    updateItem(item.id, { ai: 'drafting', error: '' });
    try {
      const cover = photoById.get(item.photoIds[0]);
      let imagePayload = {};
      try {
        const source = cover?.compressedFile || cover?.file;
        if (source) {
          const p = await fileToAiPayload(source);
          if (p.imageBase64 && p.imageBase64.length < 3.5 * 1024 * 1024) imagePayload = p;
        }
      } catch {
        // Draft from the title alone
      }
      const res = await API.post('/ai/draft-listing', {
        prompt: item.title.trim() || (imagePayload.imageBase64 ? '' : 'Item for sale'),
        mode,
        category: item.category || '',
        ...imagePayload,
      });
      const d = res.data?.draft;
      if (!res.data?.success || !d) throw new Error('No draft');
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                ai: 'done',
                title: it.title || d.title || '',
                description: it.description || d.description || '',
                category: it.category || normalizeCategory(mode, d.category) || '',
                condition: mode === 'second-hand' && d.condition && d.condition !== 'brand-new' ? d.condition : it.condition,
                aiPrice: Number(d.suggestedPrice) > 0 ? Number(d.suggestedPrice) : null,
                itemSpecifics: { ...(d.itemSpecifics || {}), ...it.itemSpecifics },
              }
            : it
        )
      );
    } catch (err) {
      const status = err?.response?.status;
      updateItem(item.id, {
        ai: 'failed',
        error: status === 429 ? 'AI is busy. Try again in a few minutes.' : 'AI could not fill this one. Type the details or try again.',
      });
    }
  };

  const draftAll = async () => {
    if (drafting) return;
    const pending = items.filter((it) => it.status !== 'done' && (!it.title.trim() || !it.category || !it.description.trim()));
    if (!pending.length) {
      setNotice('Every item already has a title, category and description.');
      return;
    }
    setNotice('');
    setDrafting(true);
    await runPool(pending.map((it) => () => draftOne(it)), AI_CONCURRENCY);
    setDrafting(false);
  };

  // ---- Payloads ----
  const effectivePlace = (it) => it.place || place;
  const payloadFor = (it) => {
    const p = effectivePlace(it);
    const hides = categoryHidesCondition(mode, it.category);
    const title = it.title.trim();
    return {
      mode,
      title,
      description: it.description.trim() || `${title}. Chat with me on oBuy to ask questions or arrange a safe meetup.`,
      price: Number(it.price),
      category: it.category,
      condition: hides ? 'not-applicable' : mode === 'new' ? 'brand-new' : it.condition || 'good',
      images: it.photoIds.map((id) => photoById.get(id)?.image).filter(Boolean).map((img) => ({ url: img.url })),
      itemSpecifics: it.itemSpecifics || {},
      city: String(p.city || '').trim(),
      neighborhood: String(p.neighborhood || '').trim(),
      state: p.state || undefined,
      lga: p.lga || undefined,
    };
  };

  const hasChanges = (it) => {
    if (!it.listingId || !it.original) return true;
    const o = it.original;
    const now = payloadFor(it);
    return (
      o.mode !== mode ||
      o.title !== now.title ||
      o.category !== now.category ||
      (!categoryHidesCondition(mode, it.category) && mode === 'second-hand' && o.condition !== now.condition) ||
      o.description !== it.description.trim() ||
      String(o.price) !== String(it.price).trim() ||
      o.images.join('|') !== now.images.map((i) => i.url).join('|') ||
      JSON.stringify(o.itemSpecifics || {}) !== JSON.stringify(now.itemSpecifics || {}) ||
      !samePlace(o.place, effectivePlace(it))
    );
  };

  const validate = (it) => {
    if (it.photoIds.length === 0) return 'Add at least one photo.';
    if (it.title.trim().length < 4) return 'Add a title (at least 4 characters).';
    if (!it.category) return 'Pick a category.';
    if (it.price === '' || !Number.isFinite(Number(it.price)) || Number(it.price) < 0) return 'Enter the price.';
    if (!String(effectivePlace(it).city || '').trim()) return 'Add the town or city.';
    return '';
  };

  const clearRouteCaches = () => {
    marketListingsCache.clear?.();
    landingRouteCache.clear?.();
    profileRouteCache.clear?.();
  };

  const pendingSaves = isEdit ? items.filter((it) => it.status !== 'done' && hasChanges(it)) : [];
  const changeCount = isEdit ? pendingSaves.length + removedListingIds.length : 0;

  // ---- Publish (create) or Save (edit) ----
  const submit = async () => {
    if (working) return;
    if (!isEdit && !termsAgreed) {
      setNotice('Please tick the safe meetup agreement first.');
      return;
    }
    const targets = isEdit ? pendingSaves : items.filter((it) => it.status !== 'done');
    let firstInvalid = null;
    targets.forEach((it) => {
      const problem = validate(it);
      if (problem) {
        updateItem(it.id, { status: 'failed', error: problem, expanded: true });
        if (!firstInvalid) firstInvalid = it.id;
      }
    });
    if (firstInvalid) {
      setNotice('Some items need a little more detail. They are marked below.');
      document.getElementById(`bulk-item-${firstInvalid}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (isEdit && targets.length === 0 && removedListingIds.length === 0) {
      setNotice('No changes to save yet.');
      return;
    }
    if (isEdit && removedListingIds.length) {
      const ok = window.confirm(
        `${removedListingIds.length === 1 ? '1 item' : `${removedListingIds.length} items`} will be removed from oBuy. Continue?`
      );
      if (!ok) return;
    }
    setNotice('');
    setWorking(true);
    let stopReason = '';
    let okCount = 0;
    for (const it of targets) {
      if (stopReason) {
        updateItem(it.id, { status: 'skipped', error: stopReason });
        continue;
      }
      updateItem(it.id, { status: 'working', error: '' });
      try {
        const body = payloadFor(it);
        const res = it.listingId
          ? await API.put(`/listings/${it.listingId}`, body)
          : await API.post('/listings', {
              ...body,
              priceType: 'fixed',
              acceptsOffers: true,
              minimumOfferPrice: 0,
              allowsDelivery: false,
              preferredMeetup: '',
              bulkBatchId: batchIdRef.current,
            });
        const saved = res.data?.listing;
        if (!res.data?.success || !saved?._id) throw new Error('Not saved');
        okCount += 1;
        updateItem(it.id, {
          status: 'done',
          listingId: saved._id,
          original: {
            title: saved.title,
            category: saved.category,
            condition: saved.condition,
            description: saved.description,
            price: String(saved.price),
            images: (saved.images || []).map((img) => img.url),
            itemSpecifics: saved.itemSpecifics || {},
            place: placeOf(saved),
            mode: saved.mode,
          },
        });
      } catch (err) {
        const code = err?.response?.data?.code;
        const message = err?.response?.data?.message || 'Could not save. Check your connection and retry.';
        updateItem(it.id, { status: 'failed', error: message, expanded: true });
        // Posting caps apply to every remaining item, so stop instead of failing each one
        if (code === 'new_account_posting_limit' || err?.response?.status === 429) stopReason = message;
      }
    }
    // Removals go last, after photos have moved to the items that keep them
    let removedOk = 0;
    const failedRemovals = [];
    if (isEdit && removedListingIds.length > 0) {
      if (stopReason) {
        failedRemovals.push(...removedListingIds);
      } else {
        for (const id of removedListingIds) {
          try {
            await API.delete(`/listings/${id}`);
            removedOk += 1;
          } catch {
            // Keep failed deletions in state so the next save retries them
            failedRemovals.push(id);
          }
        }
        setRemovedListingIds(failedRemovals);
      }
    }
    setWorking(false);
    if (okCount || removedOk) clearRouteCaches();

    const failedNow = targets.length - okCount + failedRemovals.length;
    if (isEdit) {
      if (failedNow === 0) {
        showToast('Batch saved.', 'success');
        setItems((prev) => prev.map((it) => (it.status === 'done' ? { ...it, status: 'idle' } : it)));
      } else showToast(`${okCount + removedOk} saved. ${failedNow} need attention.`, 'error');
    } else if (failedNow === 0 && okCount > 0) {
      setFinished(true);
      showToast(`${okCount} listing${okCount === 1 ? ' is' : 's are'} live.`, 'success');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (okCount > 0) {
      showToast(`${okCount} published. ${failedNow} need attention.`, 'error');
    }
  };

  const addNewItemPhotos = () => {
    setStep(1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // ---------------------------------------------------------------- render
  const liveItems = items.filter((it) => it.photoIds.length > 0);
  const coverOf = (it) => photoById.get(it.photoIds[0])?.previewUrl || null;
  const itemCount = step === 1 && !isEdit ? uploads.items.length : liveItems.length;

  if (loadingBatch) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
        Loading your batch...
      </div>
    );
  }

  const noticeEl = notice ? (
    <div className="mx-4 sm:mx-0 p-3.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs flex items-center gap-2.5">
      <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
      <span className="font-semibold">{notice}</span>
    </div>
  ) : null;

  // Success screen after a fresh batch goes live
  if (finished && !isEdit) {
    const firstId = items.find((it) => it.listingId)?.listingId;
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 sm:gap-8 items-start">
        <div className="lg:col-span-8">
          <div className={`${sectionCls} text-center py-10 sm:py-12`}>
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-black text-slate-900">
              {liveItems.length} listing{liveItems.length === 1 ? ' is' : 's are'} live
            </h2>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Buyers see them as one drop and can swipe between every item. You can edit the whole batch anytime.
            </p>
            <div className="flex flex-wrap justify-center gap-2 max-w-md mx-auto pt-1">
              {liveItems.slice(0, 12).map((it) => (
                <img key={it.id} src={coverOf(it)} alt="" className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border border-slate-200" />
              ))}
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 pt-2 max-w-xs sm:max-w-none mx-auto">
              <button type="button" onClick={() => navigate('/profile')} className={`${primaryBtn} justify-center`}>
                <span>View my listings</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              {firstId && (
                <button type="button" onClick={() => navigate(`/edit/${firstId}`)} className={`${backBtn} justify-center`}>
                  <Layers className="w-4 h-4" />
                  <span>Edit this batch</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 sm:gap-8 items-start">
      <div className="lg:col-span-8 sm:space-y-5">
        {noticeEl && <div className="pt-3 sm:pt-0">{noticeEl}</div>}

        {/* ================= STEP 1: PHOTOS ================= */}
        {step === 1 && (
          <div className="space-y-0 sm:space-y-5 animate-in fade-in duration-200">
            <div className={`${sectionCls} space-y-3`}>
              <div className="flex items-center justify-between">
                <label className={labelCls}>Trading Mode</label>
                <span className="text-[11px] text-slate-500 font-medium">
                  {isEdit ? 'Applies to every item' : 'Bulk post is for physical goods'}
                </span>
              </div>
              <ModeCards modes={['second-hand', 'new']} value={mode} onChange={handleModeChange} />
            </div>

            <div className={sectionCls}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <label className={labelCls}>
                    {isEdit
                      ? `Batch Photos (${liveItems.reduce((sum, it) => sum + it.photoIds.filter((pid) => photoById.get(pid)?.existing).length, 0)} saved${uploads.items.length ? ` + ${uploads.items.length} new` : ''})`
                      : `Photos (${uploads.items.length}/${MAX_PHOTOS})`}
                  </label>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isEdit
                      ? 'Your existing batch photos stay intact. Add new photos here to include more items, then group or review details.'
                      : 'Each photo becomes its own listing. You can combine photos of the same item in the next step.'}
                  </p>
                </div>
                {(uploadedDone.length > 0 || (isEdit && liveItems.length > 0)) && (
                  <span className="inline-flex items-center shrink-0 whitespace-nowrap text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {isEdit
                      ? `${liveItems.length} ${liveItems.length === 1 ? 'item' : 'items'}${uploadedDone.length ? ` · +${uploadedDone.length}` : ''}`
                      : `${uploadedDone.length} added`}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
                {isEdit &&
                  liveItems.flatMap((it) =>
                    it.photoIds
                      .filter((pid) => photoById.get(pid)?.existing)
                      .map((pid) => {
                        const ex = photoById.get(pid);
                        if (!ex) return null;
                        return (
                          <div
                            key={pid}
                            className="relative aspect-square rounded-2xl overflow-hidden border-2 border-slate-200 bg-slate-100"
                            title={it.title || 'Existing batch photo'}
                          >
                            <img src={ex.previewUrl || resolveMediaUrl(ex.image?.url)} alt="" className="w-full h-full object-cover" />
                            <span className="absolute bottom-1 left-1 bg-slate-900/75 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">
                              Saved
                            </span>
                          </div>
                        );
                      })
                  )}
                {uploads.items.map((it) =>
                  it.status === 'done' ? (
                    <div key={it.id} className="relative aspect-square rounded-2xl overflow-hidden border-2 border-slate-200">
                      <img src={it.previewUrl || resolveMediaUrl(it.image?.url)} alt="" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeUploadedPhoto(it.id)}
                        title="Remove photo"
                        className="absolute top-1.5 right-1.5 p-1 bg-slate-900/80 hover:bg-rose-600 text-white rounded-full transition cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <UploadTile key={it.id} item={it} onRetry={uploads.retry} onRemove={removeUploadedPhoto} />
                  )
                )}
                {uploads.items.length < MAX_PHOTOS && (
                  <label className="aspect-square rounded-2xl border-2 border-dashed border-slate-300 hover:border-brand-500 flex flex-col items-center justify-center cursor-pointer transition bg-slate-50 hover:bg-brand-50/40 p-2 text-center group">
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        addPhotos(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 group-hover:border-brand-300 group-hover:text-brand-600 text-slate-400 flex items-center justify-center mb-1 transition">
                      <Upload className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] text-slate-600 font-bold">Add Photos</span>
                    <span className="text-[9px] text-slate-400 mt-0.5">Up to {MAX_PHOTOS}</span>
                  </label>
                )}
              </div>

              {failedUploads.length > 1 && (
                <button type="button" onClick={uploads.retryAll} className="text-[11px] font-bold text-rose-700 hover:text-rose-900 cursor-pointer">
                  Retry {failedUploads.length} failed photos
                </button>
              )}

              <div className="p-3 bg-emerald-50/80 border border-emerald-200/80 rounded-2xl text-[11px] text-emerald-900 leading-relaxed flex items-start gap-2">
                <Camera className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>
                  <strong>Photo Tip:</strong> One clear daylight photo per item is enough to start. Add close-ups of labels or flaws by combining photos next.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-4 py-4 sm:px-0 sm:pt-2">
              {isEdit ? (
                <button type="button" onClick={() => goToStep(3)} className={backBtn}>
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Details</span>
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={uploads.busy || (!isEdit && uploadedDone.length === 0)}
                onClick={() => goToStep(2)}
                className={primaryBtn}
              >
                {uploads.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>{uploads.busy ? 'Uploading photos...' : 'Continue to Group'}</span>
                {!uploads.busy && <ArrowRight className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {/* ================= STEP 2: GROUP ================= */}
        {step === 2 && (
          <div className="space-y-0 sm:space-y-5 animate-in fade-in duration-200">
            <div className={sectionCls}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <label className={labelCls}>Group Items</label>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Each tile is one listing. Several photos of the same item? Tap them, then Combine.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap text-xs font-bold text-brand-700 bg-brand-50 px-2.5 py-0.5 rounded-full border border-brand-200">
                  <Layers className="w-3 h-3" />
                  {liveItems.length} {liveItems.length === 1 ? 'listing' : 'listings'}
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                {liveItems.map((it, idx) => {
                  const isSel = selected.includes(it.id);
                  const order = selected.indexOf(it.id);
                  return (
                    <div key={it.id} className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => toggleSelect(it.id)}
                        aria-pressed={isSel}
                        aria-label={`Item ${idx + 1}${it.photoIds.length > 1 ? `, ${it.photoIds.length} photos` : ''}`}
                        className={`relative block w-full aspect-square rounded-2xl overflow-hidden border-2 transition cursor-pointer active:scale-[0.98] ${
                          isSel ? 'border-brand-600 ring-2 ring-brand-100' : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <img src={coverOf(it)} alt="" className="w-full h-full object-cover" />
                        <span
                          className={`absolute top-1.5 right-1.5 w-5 h-5 rounded-full border flex items-center justify-center text-[10px] font-black ${
                            isSel ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white/90 border-slate-300'
                          }`}
                        >
                          {isSel ? (order === 0 && selected.length > 1 ? <Star className="w-2.5 h-2.5 fill-white" /> : <Check className="w-3 h-3 stroke-[3]" />) : null}
                        </span>
                        {it.photoIds.length > 1 && (
                          <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 bg-slate-900/85 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-md">
                            <Camera className="w-3 h-3" />
                            {it.photoIds.length}
                          </span>
                        )}
                      </button>
                      <div className="flex items-center justify-between gap-1 px-0.5 min-h-[20px]">
                        <span className="text-[11px] font-bold text-slate-700 truncate">Item {idx + 1}</span>
                        {it.photoIds.length > 1 && (
                          <button
                            type="button"
                            onClick={() => splitItem(it.id)}
                            className="inline-flex items-center gap-0.5 text-[11px] font-bold text-slate-500 hover:text-brand-700 cursor-pointer shrink-0"
                            title="Make every photo its own listing again"
                          >
                            <Split className="w-3 h-3" />
                            Split
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Selection bar: sits above the bottom nav on phones; the AI launcher steps aside */}
              <div
                data-ai-avoid
                className={`sticky bottom-20 lg:bottom-4 z-20 transition-all ${
                  selected.length > 0 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none h-0 overflow-hidden'
                }`}
              >
                <div className="flex items-center gap-2 p-2 pl-3.5 rounded-2xl bg-white border border-brand-200 ring-2 ring-brand-100">
                  <span className="text-xs font-bold text-slate-700 whitespace-nowrap">{selected.length} selected</span>
                  <span className="flex-1" />
                  <button
                    type="button"
                    onClick={() => setSelected([])}
                    className="px-2.5 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={removeSelected}
                    aria-label="Remove selected"
                    title="Remove selected"
                    className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={selected.length < 2}
                    onClick={combineSelected}
                    className="px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Combine className="w-3.5 h-3.5" />
                    {selected.length < 2 ? 'Pick 2+' : 'Combine'}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 px-4 py-4 sm:px-0 sm:pt-2">
              <button type="button" onClick={() => setStep(1)} className={backBtn}>
                <ArrowLeft className="w-4 h-4" />
                <span>{isEdit ? 'Add Photos' : 'Back'}</span>
              </button>
              <button type="button" disabled={liveItems.length === 0} onClick={() => goToStep(3)} className={primaryBtn}>
                <span>Continue to Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ================= STEP 3: DETAILS & PUBLISH ================= */}
        {step === 3 && (
          <div className="space-y-0 sm:space-y-5 animate-in fade-in duration-200">
            {/* Shared location */}
            <div className={sectionCls}>
              <div className="flex items-center justify-between gap-2">
                <label className={labelCls}>
                  Location for all items <span className="text-rose-500">*</span>
                </label>
                <MapPin className="w-4 h-4 text-blue-500" />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label htmlFor="bulk-state" className="block text-xs font-semibold text-slate-700 mb-1">State</label>
                  <select
                    id="bulk-state"
                    value={place.state}
                    onChange={(e) => {
                      setStateTouched(true);
                      setPlace((p) => ({ ...p, state: e.target.value, lga: '' }));
                    }}
                    className={`${fieldCls} cursor-pointer ${place.state ? 'text-slate-900' : 'text-slate-400'}`}
                  >
                    <option value="">Select state</option>
                    {NIGERIA_STATES.map((st) => (
                      <option key={st.name} value={st.name} className="text-slate-900">
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="bulk-lga" className="block text-xs font-semibold text-slate-700 mb-1">LGA</label>
                  <select
                    id="bulk-lga"
                    value={place.lga}
                    disabled={!place.state}
                    onChange={(e) => setPlace((p) => ({ ...p, lga: e.target.value }))}
                    className={`${fieldCls} cursor-pointer disabled:bg-slate-50 disabled:cursor-not-allowed ${place.lga ? 'text-slate-900' : 'text-slate-400'}`}
                  >
                    <option value="">{place.state ? 'Select LGA' : 'Pick a state first'}</option>
                    {(getState(place.state)?.lgas || []).map((name) => (
                      <option key={name} value={name} className="text-slate-900">
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="bulk-city" className="block text-xs font-semibold text-slate-700 mb-1">Town / City</label>
                  <input
                    id="bulk-city"
                    type="text"
                    value={place.city}
                    maxLength={80}
                    onChange={(e) => setPlace((p) => ({ ...p, city: e.target.value }))}
                    placeholder="e.g. Benin City"
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label htmlFor="bulk-area" className="block text-xs font-semibold text-slate-700 mb-1">Area / Neighbourhood</label>
                  <input
                    id="bulk-area"
                    type="text"
                    value={place.neighborhood}
                    maxLength={80}
                    onChange={(e) => setPlace((p) => ({ ...p, neighborhood: e.target.value }))}
                    placeholder="e.g. Ugbowo, Campus Gate"
                    className={fieldCls}
                  />
                </div>
              </div>
            </div>

            {/* AI auto-fill, same banner as the Single listing co-pilot */}
            <div className="px-4 py-4 sm:p-5 sm:rounded-2xl bg-brand-50/60 border-b sm:border border-brand-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-brand-100 text-brand-600 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5 text-brand-600" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold text-slate-900">Let AI fill in every item</h3>
                    <span className="px-2 py-0.5 rounded-full bg-brand-100 text-brand-700 text-[10px] font-black uppercase tracking-wider">oBuy AI</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Reads each photo and writes the title, category and description. You always set the price.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={draftAll}
                disabled={drafting || working}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-white hover:bg-brand-50 text-brand-700 border border-brand-200 font-bold text-xs flex items-center justify-center gap-2 transition shrink-0 cursor-pointer disabled:opacity-60"
              >
                {drafting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-brand-500" />}
                <span>{drafting ? 'Filling in...' : 'Auto-fill all with AI'}</span>
              </button>
            </div>

            {/* Item cards */}
            {liveItems.map((it, idx) => {
              const hides = categoryHidesCondition(mode, it.category);
              const busy = it.ai === 'drafting' || it.status === 'working';
              const changed = isEdit && it.listingId && hasChanges(it);
              const isFocus = isEdit && String(it.listingId) === String(focusId);
              return (
                <div
                  key={it.id}
                  id={`bulk-item-${it.id}`}
                  className={`${sectionCls} scroll-mt-24 ${
                    it.status === 'failed' ? 'bg-rose-50/30 sm:bg-white sm:border-rose-300' : isFocus ? 'bg-brand-50/30 sm:bg-white sm:border-brand-300 sm:ring-2 sm:ring-brand-100' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden border-2 border-slate-200 bg-slate-100 shrink-0">
                      {coverOf(it) && <img src={coverOf(it)} alt="" className="w-full h-full object-cover" />}
                      {it.photoIds.length > 1 && (
                        <span className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 bg-slate-900/85 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">
                          <Camera className="w-2.5 h-2.5" />
                          {it.photoIds.length}
                        </span>
                      )}
                      {busy && (
                        <span className="absolute inset-0 bg-white/60 flex items-center justify-center">
                          <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[11px] font-bold uppercase tracking-wider ${isFocus ? 'text-brand-600' : 'text-slate-400'}`}>
                          Item {idx + 1}
                          {isFocus ? <span className="normal-case tracking-normal font-semibold"> · the one you opened</span> : null}
                        </span>
                        <span className="text-[11px] font-bold shrink-0">
                          {it.status === 'done' && !isEdit && (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Live
                            </span>
                          )}
                          {it.status === 'working' && <span className="text-slate-500">{isEdit ? 'Saving...' : 'Publishing...'}</span>}
                          {it.ai === 'drafting' && it.status !== 'working' && <span className="text-brand-600">AI is writing...</span>}
                          {changed && it.status === 'idle' && <span className="text-brand-600">Edited</span>}
                          {isEdit && !it.listingId && it.status !== 'working' && <span className="text-emerald-700">New</span>}
                          {isEdit && it.listingStatus && it.listingStatus !== 'active' && (
                            <span className="text-slate-500 capitalize">{it.listingStatus}</span>
                          )}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={it.title}
                        maxLength={100}
                        onChange={(e) => updateItem(it.id, { title: e.target.value })}
                        placeholder="Title, e.g. Nike Air Force 1, size 43"
                        aria-label={`Item ${idx + 1} title`}
                        className={`${fieldCls} font-semibold`}
                      />
                    </div>
                  </div>

                  <div className={`grid gap-3 ${mode === 'second-hand' && !hides ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}>
                    <select
                      value={it.category}
                      onChange={(e) => updateItem(it.id, { category: e.target.value })}
                      aria-label={`Item ${idx + 1} category`}
                      className={`${fieldCls} cursor-pointer ${it.category ? 'text-slate-900' : 'text-slate-400'} ${mode === 'second-hand' && !hides ? 'col-span-2 sm:col-span-1' : ''}`}
                    >
                      <option value="">Category</option>
                      {CATEGORIES_BY_MODE[mode].map((c) => (
                        <option key={c} value={c} className="text-slate-900">
                          {c}
                        </option>
                      ))}
                    </select>
                    {mode === 'second-hand' && !hides && (
                      <select
                        value={it.condition}
                        onChange={(e) => updateItem(it.id, { condition: e.target.value })}
                        aria-label={`Item ${idx + 1} condition`}
                        className={`${fieldCls} cursor-pointer`}
                      >
                        {CONDITIONS.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-500 text-sm">₦</span>
                      <input
                        type="number"
                        min="0"
                        inputMode="numeric"
                        value={it.price}
                        onChange={(e) => updateItem(it.id, { price: e.target.value })}
                        placeholder="Price"
                        aria-label={`Item ${idx + 1} price`}
                        className={`${fieldCls} pl-7 font-bold`}
                      />
                    </div>
                  </div>

                  {it.aiPrice && !it.price && (
                    <p className="text-[11px] text-slate-500 -mt-1">
                      AI estimate {formatPrice(it.aiPrice)}{' '}
                      <button
                        type="button"
                        onClick={() => updateItem(it.id, { price: String(it.aiPrice) })}
                        className="font-bold text-brand-600 hover:text-brand-700 cursor-pointer"
                      >
                        Use
                      </button>
                    </p>
                  )}

                  {it.error && (
                    <p className="text-[11px] font-semibold text-rose-600 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      {it.error}
                      {it.ai === 'failed' && (
                        <button type="button" onClick={() => draftOne(it)} className="ml-1 font-bold underline cursor-pointer">
                          Retry AI
                        </button>
                      )}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => updateItem(it.id, { expanded: !it.expanded })}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    aria-expanded={it.expanded}
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${it.expanded ? 'rotate-180' : ''}`} />
                    {it.expanded ? 'Fewer details' : 'Description, photos and location'}
                  </button>

                  {it.expanded && (
                    <div className="space-y-3 pt-1 border-t border-slate-100">
                      <div className="pt-3">
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Description <span className="font-normal text-slate-400">(optional)</span>
                        </label>
                        <textarea
                          rows={3}
                          value={it.description}
                          maxLength={2000}
                          onChange={(e) => updateItem(it.id, { description: e.target.value })}
                          placeholder="Size, colour, what is included, any flaws"
                          className={`${fieldCls} resize-y`}
                        />
                      </div>

                      <div>
                        <span className="block text-xs font-semibold text-slate-700 mb-1.5">Photos</span>
                        <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
                          {it.photoIds.map((pid, pIdx) => (
                            <div
                              key={pid}
                              className={`relative aspect-square rounded-xl overflow-hidden border-2 group ${
                                pIdx === 0 ? 'border-brand-600 ring-2 ring-brand-100' : 'border-slate-200'
                              }`}
                            >
                              <img src={photoById.get(pid)?.previewUrl} alt="" className="w-full h-full object-cover" />
                              {pIdx === 0 ? (
                                <span className="absolute bottom-0.5 left-0.5 bg-brand-600 text-white text-[8px] font-black px-1 rounded flex items-center gap-0.5">
                                  <Star className="w-2 h-2 fill-white" />
                                  Cover
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setCover(it.id, pid)}
                                  title="Make cover"
                                  className="absolute inset-x-0 bottom-0 bg-slate-900/70 text-white text-[8px] font-bold py-0.5 cursor-pointer"
                                >
                                  Set cover
                                </button>
                              )}
                              {it.photoIds.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removePhotoFromItem(it.id, pid)}
                                  title="Remove photo"
                                  className="absolute top-0.5 right-0.5 p-0.5 bg-slate-900/80 hover:bg-rose-600 text-white rounded-full cursor-pointer"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(it.place)}
                            onChange={(e) => updateItem(it.id, { place: e.target.checked ? { ...place } : null })}
                            className="w-4 h-4 accent-brand-600 cursor-pointer"
                          />
                          This item is in a different location
                        </label>
                        {it.place && (
                          <div className="grid grid-cols-2 gap-2 mt-2">
                            <select
                              value={it.place.state}
                              onChange={(e) => updateItem(it.id, { place: { ...it.place, state: e.target.value, lga: '' } })}
                              className={`${fieldCls} cursor-pointer`}
                              aria-label="State"
                            >
                              <option value="">Select state</option>
                              {NIGERIA_STATES.map((st) => (
                                <option key={st.name} value={st.name}>
                                  {st.label}
                                </option>
                              ))}
                            </select>
                            <select
                              value={it.place.lga}
                              disabled={!it.place.state}
                              onChange={(e) => updateItem(it.id, { place: { ...it.place, lga: e.target.value } })}
                              className={`${fieldCls} cursor-pointer disabled:bg-slate-50`}
                              aria-label="LGA"
                            >
                              <option value="">Select LGA</option>
                              {(getState(it.place.state)?.lgas || []).map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={it.place.city}
                              onChange={(e) => updateItem(it.id, { place: { ...it.place, city: e.target.value } })}
                              placeholder="Town / City"
                              className={fieldCls}
                              aria-label="Town or city"
                            />
                            <input
                              type="text"
                              value={it.place.neighborhood}
                              onChange={(e) => updateItem(it.id, { place: { ...it.place, neighborhood: e.target.value } })}
                              placeholder="Area"
                              className={fieldCls}
                              aria-label="Area"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        {it.listingId ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/listing/${it.listingId}`)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            View listing
                          </button>
                        ) : (
                          <span />
                        )}
                        {it.status !== 'done' || isEdit ? (
                          <button
                            type="button"
                            onClick={() => removeItem(it.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {isEdit && it.listingId ? 'Remove from batch' : 'Remove item'}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {isEdit && (
              <div className="px-4 sm:px-0">
                <button
                  type="button"
                  onClick={addNewItemPhotos}
                  className="w-full py-3 rounded-2xl border-2 border-dashed border-slate-300 hover:border-brand-500 bg-white hover:bg-brand-50/40 text-xs font-bold text-slate-600 hover:text-brand-700 inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add items to this batch
                </button>
              </div>
            )}

            {!isEdit && (
              <div className="bg-emerald-50/80 border-b sm:border border-emerald-200/80 sm:rounded-2xl px-4 py-4 sm:p-5 space-y-2">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    id="bulk-terms"
                    checked={termsAgreed}
                    onChange={(e) => setTermsAgreed(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-emerald-600 rounded border-emerald-300 cursor-pointer"
                  />
                  <label htmlFor="bulk-terms" className="text-xs text-emerald-950 leading-relaxed cursor-pointer">
                    <strong>Direct Safe Deal Blueprint:</strong> I agree that all transactions take place in-person with thorough inspection before payment. oBuy charges zero commission and assumes no liability for off-platform funds.
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between px-4 py-4 sm:px-0 sm:pt-2 gap-2">
              <button type="button" onClick={() => setStep(2)} className={backBtn}>
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Back to Group</span>
                <span className="sm:hidden">Back</span>
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={working || drafting || (isEdit && changeCount === 0)}
                className={publishBtn}
              >
                {working ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{isEdit ? 'Saving...' : 'Publishing...'}</span>
                  </>
                ) : (
                  <>
                    <span>
                      {isEdit
                        ? changeCount
                          ? `Save ${changeCount} change${changeCount === 1 ? '' : 's'}`
                          : 'No changes yet'
                        : `Publish ${liveItems.filter((it) => it.status !== 'done').length} listing${liveItems.filter((it) => it.status !== 'done').length === 1 ? '' : 's'}`}
                    </span>
                    <Check className="w-4 h-4 stroke-[3]" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right sticky column, same frame as the Single listing live preview */}
      <div className="hidden lg:block lg:col-span-4 lg:self-stretch">
        <div className="sticky top-24 space-y-4">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
            <Layers className="w-4 h-4 text-brand-600" />
            <span>{isEdit ? 'This Batch' : 'Batch Preview'}</span>
          </div>
          <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3 select-none">
            <div className="flex items-center justify-between">
              <span
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded text-white ${mode === 'new' ? 'bg-emerald-600' : 'bg-brand-500'}`}
              >
                {mode === 'new' ? 'New' : 'Used'}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600">
                <Layers className="w-3 h-3 text-slate-400" />
                Batch · {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </span>
            </div>
            {itemCount > 0 ? (
              <div className="grid grid-cols-3 gap-2">
                {(step === 1 && !isEdit ? uploads.items.map((u) => u.previewUrl) : liveItems.map(coverOf))
                  .slice(0, 9)
                  .map((src, i) => (
                    <div key={i} className="relative aspect-square rounded-xl overflow-hidden bg-slate-100 border border-slate-200/80">
                      {src && <img src={src} alt="" className="w-full h-full object-cover" />}
                    </div>
                  ))}
              </div>
            ) : (
              <div className="aspect-[3/2] rounded-xl bg-slate-100 border border-slate-200/80 flex flex-col items-center justify-center text-slate-400 gap-1.5 p-4 text-center">
                <Camera className="w-8 h-8 stroke-1 text-slate-300" />
                <span className="text-[11px] font-medium text-slate-400">Your items will preview here</span>
              </div>
            )}
            <div className="flex items-center gap-1 text-[11px] text-slate-500 pt-2 border-t border-slate-100">
              <MapPin className="w-3 h-3 text-slate-400" />
              <span className="truncate">{[place.city, place.state].filter(Boolean).join(', ') || 'Location'}</span>
            </div>
          </div>
          <div className="p-3.5 bg-emerald-50/80 border border-emerald-200/80 rounded-2xl text-[11px] text-emerald-900 space-y-1">
            <p className="font-bold flex items-center gap-1 text-emerald-900">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              Shown as one drop
            </p>
            <p className="text-emerald-800/90 leading-relaxed">
              Each item gets its own listing, and buyers can move between every item in this batch from any one of them.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

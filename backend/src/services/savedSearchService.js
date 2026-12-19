import SavedSearch from '../models/SavedSearch.js';
import { sendPushToUser } from './pushService.js';
import { formatNairaPlain } from '../utils/formatNaira.js';
import {
  isPhysicalMode,
  categoryFilterValues,
  categoryLabel,
  parseSpecFilters,
  specsMatch,
} from '../shared/taxonomy.js';
import { normalizeStateName, parseLgaFilter } from '../shared/nigeria.js';
import { parseRadiusKm, parseLngLat, roundLngLat, haversineKm } from '../utils/feedGeo.js';

export const MAX_SAVED_SEARCHES = 10;
// At most one push per saved search in this window; extra matches are summarised later
export const PUSH_COOLDOWN_MS = 30 * 60 * 1000;
const CONDITIONS = ['brand-new', 'like-new', 'good', 'fair', 'for-parts'];
const MODES = ['second-hand', 'new', 'service'];

const toPrice = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * Validate and canonicalise a saved search request body.
 * Returns { ok: true, value } or { ok: false, message }.
 */
export const normalizeSavedSearchInput = (body = {}) => {
  const raw = body && typeof body === 'object' ? body : {};
  const f = raw.filters && typeof raw.filters === 'object' && !Array.isArray(raw.filters) ? raw.filters : {};

  const query = typeof raw.query === 'string' ? raw.query.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  const mode = MODES.includes(f.mode) ? f.mode : null;

  let category = typeof f.category === 'string' ? f.category.trim().slice(0, 80) : '';
  if (category.toLowerCase() === 'all') category = '';
  if (category && isPhysicalMode(mode)) category = categoryLabel(mode, category);

  const state = typeof f.state === 'string' ? normalizeStateName(f.state.slice(0, 60)) || '' : '';
  const lgaRaw = Array.isArray(f.lga) ? f.lga.join(',') : typeof f.lga === 'string' ? f.lga : '';
  const lga = parseLgaFilter(state || null, lgaRaw.slice(0, 300));

  let minPrice = toPrice(f.minPrice);
  let maxPrice = toPrice(f.maxPrice);
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) [minPrice, maxPrice] = [maxPrice, minPrice];

  const condition = mode !== 'service' && mode !== 'new' && CONDITIONS.includes(f.condition) ? f.condition : '';

  // Optional distance: a radius only counts with an anchor point (GPS or a chosen place).
  // The anchor is rounded to about 100 m before it is stored.
  let radiusKm = parseRadiusKm(f.radiusKm);
  let near = null;
  if (radiusKm && f.near && typeof f.near === 'object') {
    const coords = Array.isArray(f.near.coordinates) ? parseLngLat(f.near.coordinates[0], f.near.coordinates[1]) : null;
    if (coords) {
      const label = typeof f.near.label === 'string' ? f.near.label.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
      near = { coordinates: roundLngLat(coords), label: label || 'Selected location' };
    }
  }
  if (!near) radiusKm = null;

  // Goods only: spec filters (services never carry goods specs)
  let specs = {};
  if (mode !== 'service' && f.specs && typeof f.specs === 'object' && !Array.isArray(f.specs)) {
    const flat = {};
    for (const [k, v] of Object.entries(f.specs)) flat[`spec_${k}`] = typeof v === 'string' ? v : '';
    specs = parseSpecFilters(flat);
  }

  const hasCriteria =
    Boolean(query) || Boolean(category) || Boolean(state) || lga.length > 0 || minPrice !== null ||
    maxPrice !== null || Boolean(condition) || Object.keys(specs).length > 0 || Boolean(radiusKm);
  if (!hasCriteria) {
    return { ok: false, message: 'Type a search or pick a filter before saving.' };
  }

  const value = {
    query,
    filters: { mode, category, state, lga, minPrice, maxPrice, condition, specs, radiusKm, near },
  };
  value.signature = buildSavedSearchSignature(value);
  const customName = typeof raw.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  value.name = customName || buildSavedSearchName(value);
  return { ok: true, value };
};

export const buildSavedSearchSignature = ({ query, filters }) => {
  const specs = Object.entries(filters.specs || {})
    .map(([k, v]) => [k, String(v).toLowerCase()])
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([
    String(query || '').toLowerCase(),
    filters.mode || '',
    String(filters.category || '').toLowerCase(),
    filters.state || '',
    [...(filters.lga || [])].sort(),
    filters.minPrice ?? '',
    filters.maxPrice ?? '',
    filters.condition || '',
    specs,
    filters.radiusKm || '',
    filters.radiusKm && filters.near?.coordinates ? roundLngLat(filters.near.coordinates) : '',
  ]);
};

const formatK = (n) => (n >= 1000000 ? `${+(n / 1000000).toFixed(1)}m` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

// Short human label, e.g. "iphone 12 · Phones & Tablets · Lagos"
export const buildSavedSearchName = ({ query, filters }) => {
  const parts = [];
  if (query) parts.push(`"${query}"`);
  if (filters.category) parts.push(filters.category);
  if (filters.specs?.brand && !query) parts.push(filters.specs.brand);
  if (filters.lga?.length === 1) parts.push(filters.lga[0]);
  else if (filters.state) parts.push(filters.state === 'FCT' ? 'Abuja' : filters.state);
  if (filters.maxPrice !== null && filters.maxPrice !== undefined) parts.push(`under ₦${formatK(filters.maxPrice)}`);
  else if (filters.minPrice !== null && filters.minPrice !== undefined) parts.push(`from ₦${formatK(filters.minPrice)}`);
  if (filters.radiusKm) parts.push(`within ${filters.radiusKm} km`);
  if (parts.length === 0 && filters.mode) parts.push(filters.mode === 'service' ? 'Services' : filters.mode === 'new' ? 'Brand-new items' : 'Second-hand items');
  return parts.join(' · ').slice(0, 80) || 'Saved search';
};

const plain = (v) => (v instanceof Map ? Object.fromEntries(v) : v && typeof v === 'object' ? v : {});

/**
 * Pure matcher: does this listing satisfy the saved search?
 * Mirrors the Market feed filters, with partial-word matching for the query ("ipho" finds "iPhone").
 */
export const listingMatchesSavedSearch = (listing, saved) => {
  if (!listing || !saved || listing.status !== 'active') return false;
  const f = saved.filters || {};

  if (f.mode && listing.mode !== f.mode) return false;

  if (f.category) {
    const values = categoryFilterValues(f.mode || listing.mode, f.category);
    const stored = String(listing.category || '').trim().toLowerCase();
    if (values) {
      if (!values.some((v) => v.toLowerCase() === stored)) return false;
    } else if (stored !== String(f.category).trim().toLowerCase()) {
      return false;
    }
  }

  if (f.state && listing.state !== f.state) return false;
  const lgas = Array.isArray(f.lga) ? f.lga : [];
  if (lgas.length && !lgas.includes(listing.lga)) return false;

  const price = Number(listing.price) || 0;
  if (f.minPrice !== null && f.minPrice !== undefined && price < f.minPrice) return false;
  if (f.maxPrice !== null && f.maxPrice !== undefined && price > f.maxPrice) return false;

  if (f.condition && listing.condition !== f.condition) return false;

  // Distance: same rule as the feed, listings without coordinates are outside any radius
  const radiusKm = parseRadiusKm(f.radiusKm);
  const center = radiusKm && Array.isArray(f.near?.coordinates) ? parseLngLat(f.near.coordinates[0], f.near.coordinates[1]) : null;
  if (radiusKm && center) {
    const c = listing.location?.coordinates;
    const point = Array.isArray(c) ? parseLngLat(c[0], c[1]) : null;
    if (!point || haversineKm(center, point) > radiusKm) return false;
  }

  const specs = plain(f.specs);
  if (listing.mode !== 'service' && Object.keys(specs).length && !specsMatch(listing.itemSpecifics, specs)) {
    return false;
  }
  if (listing.mode === 'service' && Object.keys(specs).length) return false;

  const query = String(saved.query || '').trim().toLowerCase();
  if (query) {
    const haystack = [
      listing.title,
      listing.category,
      listing.serviceType,
      listing.description,
      listing.location?.city,
      listing.location?.neighborhood,
      listing.state,
      listing.lga,
      ...Object.values(plain(listing.itemSpecifics)),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;
    const matchesToken = (t) => {
      if (t.length >= 2) return haystack.includes(t);
      const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(haystack);
    };
    if (!tokens.every(matchesToken)) return false;
  }

  return true;
};

// Deep link that re-runs a saved search on the Market page
export const buildSavedSearchUrl = (saved) => {
  const f = saved.filters || {};
  const p = new URLSearchParams();
  if (f.mode) p.set('mode', f.mode);
  if (f.category) p.set('category', f.category);
  if (saved.query) p.set('search', saved.query);
  if (f.state) p.set('state', f.state);
  if (f.lga?.length) p.set('lga', f.lga.join(','));
  if (f.minPrice !== null && f.minPrice !== undefined) p.set('minPrice', String(f.minPrice));
  if (f.maxPrice !== null && f.maxPrice !== undefined) p.set('maxPrice', String(f.maxPrice));
  if (f.condition) p.set('condition', f.condition);
  for (const [k, v] of Object.entries(plain(f.specs))) p.set(`spec_${k}`, v);
  if (f.radiusKm && Array.isArray(f.near?.coordinates) && f.near.coordinates.length === 2) {
    p.set('radius', String(f.radiusKm));
    p.set('near', f.near.coordinates.join(','));
    if (f.near.label) p.set('nearLabel', f.near.label);
  }
  if (saved._id) p.set('saved', String(saved._id));
  return `/market?${p.toString()}`;
};

/**
 * Called (fire and forget) after a listing is published. Pushes once per saved search per
 * cooldown window, never to the seller, and at most once per user per listing.
 */
export async function notifySavedSearchMatches(listing, { now = new Date(), push = sendPushToUser } = {}) {
  try {
    if (!listing || listing.status !== 'active') return { matched: 0, pushed: 0 };
    const sellerId = String(listing.seller?._id || listing.seller || '');
    const cutoff = new Date(now.getTime() - PUSH_COOLDOWN_MS);
    const pushedUsers = new Set();
    let matched = 0;
    let pushed = 0;

    const BATCH_SIZE = 500;
    let lastId = null;

    while (true) {
      const filter = {
        active: true,
        user: { $ne: sellerId },
        $or: [{ 'filters.mode': null }, { 'filters.mode': listing.mode }],
        ...(lastId ? { _id: { $gt: lastId } } : {}),
      };
      const batch = await SavedSearch.find(filter).sort({ _id: 1 }).limit(BATCH_SIZE).lean();
      if (batch.length === 0) break;
      lastId = batch[batch.length - 1]._id;

      const matches = batch.filter((s) => listingMatchesSavedSearch(listing, s));
      matched += matches.length;

      for (const saved of matches) {
        const userKey = String(saved.user);
        const alreadyPushedUser = pushedUsers.has(userKey);
        let claimedPush = false;

        if (!alreadyPushedUser) {
          // Atomic cooldown claim so concurrent listing publishes cannot send duplicate pushes
          const claimRes = await SavedSearch.updateOne(
            {
              _id: saved._id,
              $or: [
                { lastNotifiedAt: null },
                { lastNotifiedAt: { $exists: false } },
                { lastNotifiedAt: { $lte: cutoff } },
              ],
            },
            {
              $inc: { newMatchCount: 1 },
              $set: { lastNotifiedAt: now, lastMatchListing: listing._id, pendingPushCount: 0 },
            }
          );
          claimedPush = claimRes.modifiedCount === 1;
        }

        if (claimedPush) {
          pushedUsers.add(userKey);
          pushed += 1;
          const place = listing.location?.city ? ` in ${listing.location.city}` : '';
          push(saved.user, {
            title: `New match: ${saved.name || 'your saved search'}`,
            body: `${listing.title}, ${formatNairaPlain(listing.price)}${place}`,
            url: `/listing/${listing._id}`,
            tag: `saved-search-${saved._id}`,
          })?.catch?.(() => {});
        } else {
          await SavedSearch.updateOne(
            { _id: saved._id },
            {
              $inc: { newMatchCount: 1, pendingPushCount: alreadyPushedUser ? 0 : 1 },
              $set: { lastMatchListing: listing._id },
            }
          );
        }
      }

      if (batch.length < BATCH_SIZE) break;
    }

    return { matched, pushed };
  } catch (err) {
    console.warn('[SavedSearch] match failed:', err?.message || err);
    return { matched: 0, pushed: 0 };
  }
}

// Periodic job: one summary push for matches that arrived during a cooldown window
export async function flushPendingSavedSearchPushes({ now = new Date(), push = sendPushToUser } = {}) {
  const due = await SavedSearch.find({
    active: true,
    pendingPushCount: { $gt: 0 },
    lastNotifiedAt: { $lte: new Date(now.getTime() - PUSH_COOLDOWN_MS) },
  })
    .limit(200)
    .lean();
  let sent = 0;
  for (const saved of due) {
    const res = await SavedSearch.updateOne(
      { _id: saved._id, pendingPushCount: saved.pendingPushCount },
      { $set: { pendingPushCount: 0, lastNotifiedAt: now } }
    );
    if (res.modifiedCount !== 1) continue;
    const n = saved.pendingPushCount;
    sent += 1;
    push(saved.user, {
      title: `${n} new ${n === 1 ? 'match' : 'matches'}: ${saved.name || 'your saved search'}`,
      body: 'Tap to see the latest listings for this search.',
      url: buildSavedSearchUrl(saved),
      tag: `saved-search-${saved._id}`,
    })?.catch?.(() => {});
  }
  return sent;
}

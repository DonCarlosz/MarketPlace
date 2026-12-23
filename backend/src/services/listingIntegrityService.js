import mongoose from 'mongoose';
import Listing from '../models/Listing.js';
import Media from '../models/Media.js';
import {
  computeDHash,
  computeBandsForHashes,
  hashListsOverlap,
  isInformativeHash,
} from '../utils/imageHash.js';

/* -------------------------------------------------------------------------- */
/*  Image fingerprinting                                                       */
/* -------------------------------------------------------------------------- */

const FETCH_TIMEOUT_MS = 5000;
const TOTAL_HASH_BUDGET_MS = 8000;
const MAX_REMOTE_IMAGE_BYTES = 12 * 1024 * 1024;
const HASH_CACHE_MAX = 600;
const MEDIA_PATH_RE = /^\/api\/media\/([a-zA-Z0-9._-]+)$/;

// Only fetch images from hosts oBuy itself writes to (prevents SSRF via arbitrary URLs).
const REMOTE_IMAGE_HOSTS = new Set(['res.cloudinary.com', 'images.unsplash.com']);
const getSelfApiHosts = () =>
  new Set(
    ['api.obuy.com.ng', 'marketplace-5wy3.onrender.com', process.env.RENDER_EXTERNAL_HOSTNAME]
      .filter(Boolean)
      .map((h) => String(h).trim().toLowerCase())
  );

const urlHashCache = new Map();

const cacheGet = (url) => {
  if (!urlHashCache.has(url)) return undefined;
  const value = urlHashCache.get(url);
  urlHashCache.delete(url);
  urlHashCache.set(url, value);
  return value;
};

const cacheSet = (url, hash) => {
  urlHashCache.set(url, hash);
  while (urlHashCache.size > HASH_CACHE_MAX) {
    urlHashCache.delete(urlHashCache.keys().next().value);
  }
};

/** Ask Cloudinary for a small JPEG rendition so hashing downloads ~10 KB, not the full photo. */
export const toHashableCloudinaryUrl = (url) => {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'res.cloudinary.com') return url;
    if (!parsed.pathname.includes('/image/upload/')) return url;
    parsed.pathname = parsed.pathname.replace('/image/upload/', '/image/upload/w_256,c_limit,f_jpg,q_80/');
    return parsed.toString();
  } catch {
    return url;
  }
};

const extractMediaFilename = (url) => {
  const trimmed = String(url || '').trim();
  const local = trimmed.match(MEDIA_PATH_RE);
  if (local) return local[1];
  try {
    const parsed = new URL(trimmed);
    if (!getSelfApiHosts().has(parsed.hostname.toLowerCase())) return null;
    const m = parsed.pathname.match(MEDIA_PATH_RE);
    return m ? m[1] : null;
  } catch {
    return null;
  }
};

const fetchRemoteImage = async (url) => {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !REMOTE_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) return null;

  const res = await fetch(toHashableCloudinaryUrl(url), {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: 'follow',
    headers: { Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // Re-verify final URL after redirects so an open redirect on an allowlisted host cannot pivot to an internal host
  if (res.url) {
    const finalParsed = new URL(res.url);
    if (finalParsed.protocol !== 'https:' || !REMOTE_IMAGE_HOSTS.has(finalParsed.hostname.toLowerCase())) {
      throw new Error('redirected to disallowed host');
    }
  }
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_REMOTE_IMAGE_BYTES) throw new Error('image too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_REMOTE_IMAGE_BYTES) throw new Error('image too large');
  return buf;
};

/** Load raw bytes for an oBuy listing image URL (MongoDB Media or allowlisted remote host). */
export const loadImageBuffer = async (url) => {
  const filename = extractMediaFilename(url);
  if (filename) {
    if (mongoose.connection.readyState !== 1) return null;
    const doc = await Media.findOne({ filename }).select('data contentType').lean();
    if (!doc?.data || !String(doc.contentType || '').startsWith('image/')) return null;
    return Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
  }
  return fetchRemoteImage(url);
};

/** Hash one image URL. Never throws: returns null when the image can't be read in time. */
export const hashImageUrl = async (url) => {
  if (typeof url !== 'string' || !url.trim()) return null;
  const key = url.trim();
  const cached = cacheGet(key);
  if (cached !== undefined) return cached;

  try {
    const buffer = await loadImageBuffer(key);
    if (!buffer) return null;
    const hash = await computeDHash(buffer);
    cacheSet(key, hash);
    return hash;
  } catch (err) {
    console.warn('[ImageHash] Skipped image:', err?.message || err);
    return null;
  }
};

/**
 * Hash every listing image in parallel within a fixed time budget.
 * Resolves with whatever finished in time, so slow networks never block publishing.
 */
export const hashListingImages = async (images = [], { budgetMs = TOTAL_HASH_BUDGET_MS } = {}) => {
  const urls = Array.from(
    new Set((Array.isArray(images) ? images : []).map((img) => (typeof img === 'string' ? img : img?.url)).filter(Boolean))
  ).slice(0, 12);
  if (urls.length === 0) return [];

  const results = new Array(urls.length).fill(null);
  const tasks = urls.map((u, i) =>
    hashImageUrl(u).then((h) => {
      results[i] = h;
    })
  );

  let timer;
  await Promise.race([
    Promise.allSettled(tasks),
    new Promise((resolve) => {
      timer = setTimeout(resolve, budgetMs);
    }),
  ]);
  clearTimeout(timer);

  return Array.from(new Set(results.filter(isInformativeHash)));
};

/* -------------------------------------------------------------------------- */
/*  Duplicate / reused photo checks                                            */
/* -------------------------------------------------------------------------- */

export const DUPLICATE_LISTING_MESSAGE =
  'You already have an active listing using this photo. Edit your existing listing instead of reposting.';

export const REUSED_PHOTO_WARNING = {
  code: 'reused_photo',
  message:
    'One of your photos looks like a stock or reused image. Real photos of your actual item build trust and sell faster.',
};

/**
 * Same seller + matching photo on another ACTIVE goods listing => hard block.
 * Different seller + matching photo => soft "reused_photo" warning only.
 * Services are never hard blocked: providers legitimately reuse a work sample or logo.
 */
export const checkImageDuplicates = async ({ sellerId, hashes, mode, excludeListingId = null, excludeBatchId = null }) => {
  const result = { duplicateOfOwn: false, reusedFromOthers: false };
  const usable = (hashes || []).filter(isInformativeHash);
  if (usable.length === 0 || mongoose.connection.readyState !== 1) return result;

  const excludeFilter = excludeListingId ? { _id: { $ne: excludeListingId } } : {};
  const bands = computeBandsForHashes(usable);

  try {
    const [ownListings, othersCandidates] = await Promise.all([
      mode === 'service'
        ? Promise.resolve([])
        : Listing.find({
            seller: sellerId,
            status: 'active',
            mode: { $ne: 'service' },
            imageHashes: { $exists: true, $ne: [] },
            ...excludeFilter,
            // Moving a photo between items of the same Bulk post batch is not a duplicate
            ...(excludeBatchId ? { bulkBatchId: { $ne: excludeBatchId } } : {}),
          })
            .select('+imageHashes')
            .limit(500)
            .lean(),
      Listing.find({
        imageHashBands: { $in: bands },
        seller: { $ne: sellerId },
        status: 'active',
        ...excludeFilter,
      })
        .select('+imageHashes')
        .limit(60)
        .lean(),
    ]);

    result.duplicateOfOwn = ownListings.some((l) => hashListsOverlap(usable, l.imageHashes || []));
    result.reusedFromOthers = othersCandidates.some((l) => hashListsOverlap(usable, l.imageHashes || []));
  } catch (err) {
    console.warn('[ImageHash] Duplicate lookup failed:', err?.message || err);
  }
  return result;
};

/* -------------------------------------------------------------------------- */
/*  New-account posting cap                                                    */
/* -------------------------------------------------------------------------- */

export const NEW_ACCOUNT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const NEW_ACCOUNT_DAILY_LIMIT = 3;
export const NEW_ACCOUNT_ACTIVE_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export const isNewAccount = (user, now = Date.now()) => {
  if (!user || user.role === 'admin') return false;
  const created = user.createdAt ? new Date(user.createdAt).getTime() : NaN;
  if (!Number.isFinite(created)) return false;
  return now - created < NEW_ACCOUNT_WINDOW_MS;
};

const formatDaysLeft = (user, now) => {
  const created = new Date(user.createdAt).getTime();
  const msLeft = Math.max(0, created + NEW_ACCOUNT_WINDOW_MS - now);
  const days = Math.max(1, Math.ceil(msLeft / DAY_MS));
  return days === 1 ? '1 day' : `${days} days`;
};

/**
 * Pure decision helper (unit tested).
 * @returns {{ allowed: boolean, reason?: 'daily'|'active', message?: string }}
 */
export const evaluateNewAccountPostingCap = ({ user, recentCount = 0, activeCount = 0, now = Date.now() }) => {
  if (!isNewAccount(user, now)) return { allowed: true };

  const liftsIn = formatDaysLeft(user, now);
  if (activeCount >= NEW_ACCOUNT_ACTIVE_LIMIT) {
    return {
      allowed: false,
      reason: 'active',
      message: `New accounts can have up to ${NEW_ACCOUNT_ACTIVE_LIMIT} active listings at a time. Mark one as sold or remove one to post another. This limit lifts automatically in ${liftsIn}.`,
    };
  }
  if (recentCount >= NEW_ACCOUNT_DAILY_LIMIT) {
    return {
      allowed: false,
      reason: 'daily',
      message: `New accounts can post up to ${NEW_ACCOUNT_DAILY_LIMIT} listings every 24 hours. Please try again later. This limit lifts automatically in ${liftsIn}.`,
    };
  }
  return { allowed: true };
};

/** DB-backed wrapper used by the controller. Fails open on DB errors. */
export const checkNewAccountPostingCap = async (user, { now = Date.now(), countRecent = true } = {}) => {
  if (!isNewAccount(user, now)) return { allowed: true };
  try {
    const [recentCount, activeCount] = await Promise.all([
      countRecent
        ? Listing.countDocuments({ seller: user._id, createdAt: { $gte: new Date(now - DAY_MS) } })
        : Promise.resolve(0),
      Listing.countDocuments({ seller: user._id, status: 'active' }),
    ]);
    return evaluateNewAccountPostingCap({ user, recentCount, activeCount, now });
  } catch (err) {
    console.warn('[PostingCap] Check failed, allowing:', err?.message || err);
    return { allowed: true };
  }
};

/* -------------------------------------------------------------------------- */
/*  Background backfill for listings created before fingerprinting existed     */
/* -------------------------------------------------------------------------- */

export const backfillListingImageHashes = async ({ batchSize = 20, maxListings = 1500 } = {}) => {
  let processed = 0;
  let hashed = 0;
  try {
    while (processed < maxListings) {
      if (mongoose.connection.readyState !== 1) break;
      const batch = await Listing.find({
        status: 'active',
        imageHashes: { $exists: false },
        'images.0': { $exists: true },
      })
        .select('images')
        .sort({ createdAt: -1 })
        .limit(batchSize)
        .lean();
      if (batch.length === 0) break;

      for (const listing of batch) {
        const hashes = await hashListingImages(listing.images || [], { budgetMs: 10000 });
        await Listing.updateOne(
          { _id: listing._id },
          { $set: { imageHashes: hashes, imageHashBands: computeBandsForHashes(hashes) } },
          { timestamps: false }
        );
        processed += 1;
        if (hashes.length) hashed += 1;
      }
      // Gentle pacing so the backfill never competes with live traffic
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (processed) console.log(`[ImageHash] Backfilled ${processed} listings (${hashed} with fingerprints)`);
  } catch (err) {
    console.warn('[ImageHash] Backfill stopped:', err?.message || err);
  }
  return { processed, hashed };
};

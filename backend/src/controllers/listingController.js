import { attachBulkBatchCounts } from '../services/bulkBatchService.js';
import { parseRadiusKm, parseLngLat, buildRadiusQuery } from '../utils/feedGeo.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Listing from '../models/Listing.js';
import User from '../models/User.js';
import ListingView from '../models/ListingView.js';
import { computeSellerReviewStats } from '../services/reviewStatsService.js';
import Conversation, { buildListingSnapshot } from '../models/Conversation.js';
import { resolveCityCoordinates, resolveCityCoordinatesStrict, calculateDistanceKm } from '../utils/geo.js';
import { escapeRegex, isSafeImageUrl } from '../utils/sanitize.js';
import { deleteMediaAssets } from '../services/mediaStorageService.js';
import { moderateListingText, buildModerationErrorPayload } from '../utils/contentModeration.js';
import { computeBandsForHashes } from '../utils/imageHash.js';
import {
  isPhysicalMode,
  normalizeCategory,
  categoryFilterValues,
  categoryHidesCondition,
  sanitizeItemSpecifics,
  parseSpecFilters,
  buildSpecFilterConditions,
} from '../shared/taxonomy.js';
import {
  normalizeStateName,
  normalizeLgaName,
  parseLgaFilter,
  inferStateLga,
  getStateCoordinates,
} from '../shared/nigeria.js';
import { lifecycleFieldsForNewListing, LISTING_LIFETIME_DAYS } from '../services/listingLifecycleService.js';
import { notifySavedSearchMatches } from '../services/savedSearchService.js';
import {
  recordDailyView,
  buildFeedSort,
  bumpStatus,
  getSellerListingStats,
  BUMP_COOLDOWN_DAYS,
} from '../services/listingStatsService.js';
import { notifyPriceDrop, shouldNotifyPriceDrop } from '../services/priceDropService.js';
import { sendPushToUser } from '../services/pushService.js';
import {
  hashListingImages,
  checkImageDuplicates,
  checkNewAccountPostingCap,
  DUPLICATE_LISTING_MESSAGE,
  REUSED_PHOTO_WARNING,
} from '../services/listingIntegrityService.js';

// Lean card projection for grid/feed endpoints (skips 2000-char descriptions, specs, and extra photos)
const LISTING_CARD_PROJECTION = {
  title: 1,
  price: 1,
  priceType: 1,
  mode: 1,
  category: 1,
  condition: 1,
  serviceType: 1,
  location: 1,
  state: 1,
  lga: 1,
  status: 1,
  createdAt: 1,
  views: 1,
  favoritesCount: 1,
  seller: 1,
  acceptsOffers: 1,
  allowsDelivery: 1,
  bulkBatchId: 1,
  postedVia: 1,
  images: { $slice: 1 },
};

// Lightweight in-memory hot TTL cache for public feeds & detail pages (cleared immediately on mutations)
const LISTINGS_CACHE_TTL_MS = 35 * 1000;
const DETAIL_CACHE_TTL_MS = 25 * 1000;
const SELLER_STATS_CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 120;
const listingsHotCache = new Map();
const detailHotCache = new Map();
const sellerStatsHotCache = new Map();
const sellerHasActiveCache = new Map();

const getHotCache = (store, key) => {
  const hit = store.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    store.delete(key);
    return null;
  }
  return hit.data;
};

const setHotCache = (store, key, data, ttlMs) => {
  if (store.size >= MAX_CACHE_ENTRIES) {
    const oldest = store.keys().next().value;
    store.delete(oldest);
  }
  store.set(key, { data, expiresAt: Date.now() + ttlMs });
};

// Favorite toggles only touch one listing's detail entry; the public feed cache stays warm
export const invalidateListingDetail = (listingId) => {
  if (listingId) detailHotCache.delete(String(listingId).toLowerCase());
};

export const invalidateSellerStatsCache = (sellerId = null) => {
  if (sellerId) {
    sellerStatsHotCache.delete(String(sellerId));
  } else {
    sellerStatsHotCache.clear();
  }
};

export const invalidateListingsCache = (listingId = null) => {
  listingsHotCache.clear();
  sellerHasActiveCache.clear();
  if (listingId) {
    detailHotCache.delete(String(listingId).toLowerCase());
  } else {
    detailHotCache.clear();
  }
};

// Drop photo URLs that another listing still shows, so media cleanup never breaks it
const withoutUrlsInUse = async (urls, excludeListingId) => {
  if (!urls.length) return urls;
  const users = await Listing.find(
    { _id: { $ne: excludeListingId }, 'images.url': { $in: urls } },
    { 'images.url': 1 }
  )
    .lean()
    .catch(() => null);
  if (users === null) return [];
  const inUse = new Set(users.flatMap((l) => (l.images || []).map((img) => img.url)));
  return urls.filter((u) => !inUse.has(u));
};

// Sanitize images array for create/update listing
const sanitizeImagesList = (images) => {
  if (!Array.isArray(images)) return [];
  return images
    .slice(0, 12)
    .filter((img) => img && typeof img.url === 'string' && isSafeImageUrl(img.url) && img.url.trim() !== '')
    .map((img) => ({
      url: img.url.trim(),
      caption: typeof img.caption === 'string' ? img.caption.trim().slice(0, 140) : '',
    }));
};

// Resolve State, LGA and coordinates for a listing. Explicit picks win; otherwise the state and
// LGA are inferred from the city and neighbourhood. Exported for tests.
export const resolveListingPlace = ({ city, neighborhood, state, lga, coordinates } = {}) => {
  const pickedState = typeof state === 'string' ? normalizeStateName(state.slice(0, 60)) : null;
  const inferred = inferStateLga({ city, neighborhood, state: pickedState });
  const finalState = pickedState || inferred.state || null;
  const pickedLga = finalState && typeof lga === 'string' ? normalizeLgaName(finalState, lga.slice(0, 80)) : null;
  const finalLga = pickedLga || (inferred.state === finalState ? inferred.lga : null) || null;

  const validCoords =
    Array.isArray(coordinates) &&
    coordinates.length === 2 &&
    coordinates.every((c) => typeof c === 'number' && Number.isFinite(c)) &&
    Math.abs(coordinates[0]) <= 180 &&
    Math.abs(coordinates[1]) <= 90 &&
    (coordinates[0] !== 0 || coordinates[1] !== 0);

  let resolvedCoords = validCoords ? coordinates : null;
  if (!resolvedCoords) {
    const cityCoords = resolveCityCoordinatesStrict(city);
    const cityState = cityCoords ? inferStateLga({ city }).state : null;
    if (cityCoords && (!finalState || !cityState || cityState === finalState)) resolvedCoords = cityCoords;
    else if (finalState) resolvedCoords = getStateCoordinates(finalState);
  }
  if (!resolvedCoords) resolvedCoords = resolveCityCoordinates(city);

  return { state: finalState, lga: finalLga, coordinates: resolvedCoords };
};

// @desc    Get all listings with filtering, search, and radius/proximity support
// @route   GET /api/listings
const MAX_COUNTED_RESULTS = 1000;
const TEXT_MIN_QUERY_LENGTH = 3;
const TEXT_RESULT_THRESHOLD = 5;

// Partial-word matching on the short, high-signal fields (so "ipho" still finds "iPhone")
export const buildPartialSearchConditions = (term) => {
  const safe = escapeRegex(term);
  const rx = new RegExp(safe, 'i');
  return [
    { title: rx },
    { category: rx },
    { serviceType: rx },
    { 'location.city': rx },
    { 'location.neighborhood': rx },
    { state: rx },
    { lga: rx },
  ];
};

/**
 * Translate public feed filters (mode, category, condition, price, state, lga, spec_*) into a
 * MongoDB query. Pure and exported for tests. Spec filters only apply to physical goods, and
 * service categories are matched exactly as stored (never aliased).
 */
export const buildListingFilters = (params = {}) => {
  const { mode, category, condition, minPrice, maxPrice, state, lga } = params;
  const query = { status: 'active' };
  const keyParts = {};

  if (mode && ['second-hand', 'new', 'service'].includes(mode)) {
    query.mode = mode;
  }

  // Category filter (ReDoS safe). Goods categories also match their legacy names.
  if (typeof category === 'string' && category.trim() && category.toLowerCase() !== 'all') {
    const trimmed = category.trim().slice(0, 80);
    const values = categoryFilterValues(query.mode, trimmed);
    if (values) {
      query.category = { $in: values.map((v) => new RegExp(`^${escapeRegex(v)}$`, 'i')) };
      keyParts.category = values[0];
    } else {
      query.category = { $regex: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') };
      keyParts.category = trimmed.toLowerCase();
    }
  }

  if (
    typeof condition === 'string' &&
    ['brand-new', 'like-new', 'good', 'fair', 'for-parts'].includes(condition) &&
    query.mode !== 'service' &&
    (query.mode !== 'new' || condition === 'brand-new')
  ) {
    query.condition = condition;
    keyParts.condition = condition;
  }

  const parsedMin = minPrice !== undefined && minPrice !== '' ? Number(minPrice) : null;
  const parsedMax = maxPrice !== undefined && maxPrice !== '' ? Number(maxPrice) : null;
  const priceQuery = {};
  if (parsedMin !== null && Number.isFinite(parsedMin) && parsedMin >= 0) priceQuery.$gte = parsedMin;
  if (parsedMax !== null && Number.isFinite(parsedMax) && parsedMax >= 0) priceQuery.$lte = parsedMax;
  if (Object.keys(priceQuery).length > 0) {
    query.price = priceQuery;
    keyParts.price = priceQuery;
  }

  // State and LGA (canonical names; unknown values are ignored instead of returning nothing)
  const stateName = typeof state === 'string' ? normalizeStateName(state.slice(0, 60)) : null;
  if (stateName) {
    query.state = stateName;
    keyParts.state = stateName;
  }
  const lgas = typeof lga === 'string' ? parseLgaFilter(stateName, lga.slice(0, 300)) : [];
  if (lgas.length === 1) query.lga = lgas[0];
  else if (lgas.length > 1) query.lga = { $in: lgas };
  if (lgas.length) keyParts.lga = lgas;

  // Category-aware spec filters (goods only)
  if (query.mode !== 'service') {
    const specs = parseSpecFilters(params);
    const conditions = buildSpecFilterConditions(specs);
    if (conditions.length) {
      query.$and = conditions;
      keyParts.specs = specs;
    }
  }

  return { query, keyParts };
};

/**
 * Hybrid search. Queries of 3+ characters try the $text index first (fast whole-word and
 * stemmed matches across title, description and category). When it finds fewer than
 * TEXT_RESULT_THRESHOLD results (typical for partial words like "ipho" or "sams"), the query
 * falls back to partial-word regex matching, still including any $text hits.
 */
export const buildSearchQuery = async (baseQuery, term, ListingModel = Listing) => {
  if (!term) return { listingQuery: baseQuery, textMode: false };
  if (term.length >= TEXT_MIN_QUERY_LENGTH) {
    try {
      const probe = await ListingModel.find({ ...baseQuery, $text: { $search: term } })
        .select('_id')
        .limit(TEXT_RESULT_THRESHOLD)
        .lean();
      if (probe.length >= TEXT_RESULT_THRESHOLD) {
        return { listingQuery: { ...baseQuery, $text: { $search: term } }, textMode: true };
      }
      return {
        listingQuery: {
          ...baseQuery,
          $or: [{ _id: { $in: probe.map((p) => p._id) } }, ...buildPartialSearchConditions(term)],
        },
        textMode: false,
      };
    } catch {
      // Text index missing or query not supported: fall through to partial matching
    }
  }
  return { listingQuery: { ...baseQuery, $or: buildPartialSearchConditions(term) }, textMode: false };
};

export const getListings = async (req, res, next) => {
  try {
    const {
      search,
      lat,
      lng,
      userCity,
      radiusKm = 'all',
      sort = 'newest',
      page = 1,
      limit = 20,
    } = req.query;

    const { query, keyParts } = buildListingFilters(req.query);

    // The viewer's own listings are filtered out after the (shared, public) query so every
    // visitor hits the same cache entry instead of one cache bucket per user.
    const viewerId = req.user?._id ? req.user._id.toString() : null;

    // Keyword search is resolved below with the hybrid $text + partial-word strategy
    const searchTerm = typeof search === 'string' ? search.trim().slice(0, 100) : '';

    // Resolve the distance anchor (GPS or a chosen place) for proximity & distance calculation
    let userCoords = parseLngLat(lng, lat);
    if (!userCoords && typeof userCity === 'string' && userCity && userCity !== 'All Locations') {
      userCoords = resolveCityCoordinates(userCity);
    } else if (!userCoords && req.user?.location?.coordinates?.length === 2 && req.user.location.coordinates[0] !== 0) {
      userCoords = req.user.location.coordinates;
    }

    // Distance filter: only when a radius is set ("Anywhere" never geo filters).
    // Any custom value is accepted and clamped to 1 to 1000 km.
    const radius = parseRadiusKm(radiusKm);
    if (userCoords && radius) {
      query['location.coordinates'] = buildRadiusQuery(userCoords, radius);
    }

    // Sorting
    const sortOption = buildFeedSort(sort);

    // Clamp pagination bounds to prevent unbounded DB dump DoS
    const safePage = Math.max(1, Math.min(200, parseInt(page, 10) || 1));
    const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;

    // Check if an authenticated viewer has any active listings of their own.
    // Buyers & guests share the public hot cache; sellers with active items query with
    // `seller: { $ne: viewerId }` directly so pagination never shows an empty/shifted Page 1.
    let excludeSellerInQuery = false;
    if (viewerId) {
      const cachedFlag = getHotCache(sellerHasActiveCache, viewerId);
      if (cachedFlag !== null) {
        excludeSellerInQuery = cachedFlag;
      } else {
        const hasOwn = Boolean(
          await Listing.exists({ seller: viewerId, status: 'active' }).catch(() => false)
        );
        setHotCache(sellerHasActiveCache, viewerId, hasOwn, LISTINGS_CACHE_TTL_MS);
        excludeSellerInQuery = hasOwn;
      }
    }

    if (excludeSellerInQuery) {
      query.seller = { $ne: new mongoose.Types.ObjectId(viewerId) };
    }

    // Public cache key: shared for guests and buyers without active listings
    const coordsKey = userCoords ? userCoords.map((c) => Number(c).toFixed(3)).join(',') : '';
    const queryKey = JSON.stringify({
      mode: query.mode || '',
      filters: keyParts,
      search: searchTerm.toLowerCase(),
      coords: coordsKey,
      radiusKm: userCoords && radius ? radius : null,
      sort,
      ...(excludeSellerInQuery ? { ex: viewerId } : {}),
    });
    const hotCacheKey = `${queryKey}|${safePage}|${safeLimit}`;
    const bypassCache = req.query.fresh === '1' || req.query.fresh === 'true';

    const finalize = (payload) => {
      const visible =
        viewerId && !excludeSellerInQuery
          ? payload.listings.filter((l) => String(l.seller?._id || l.seller) !== viewerId)
          : payload.listings;
      if (bypassCache) {
        res.set('Cache-Control', 'no-store');
      } else if (!req.user) {
        res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      }
      return res.json({ ...payload, count: visible.length, listings: visible });
    };

    if (!excludeSellerInQuery && !bypassCache) {
      const cachedPayload = getHotCache(listingsHotCache, hotCacheKey);
      if (cachedPayload) return finalize(cachedPayload);
    }

    const { listingQuery, textMode } = await buildSearchQuery(query, searchTerm);
    const findQuery = Listing.find(listingQuery, LISTING_CARD_PROJECTION)
      .populate('seller', 'name avatar location isVerified createdAt')
      .sort(sortOption)
      .skip(skip)
      .limit(safeLimit + 1)
      .lean();

    // Exact totals are computed at most once per query per minute and capped, instead of a
    // full countDocuments on every page. hasMore comes from the limit + 1 probe.
    const countCacheKey = `count|${queryKey}`;
    const cachedTotal =
      excludeSellerInQuery || bypassCache ? null : getHotCache(listingsHotCache, countCacheKey);
    const [pageDocs, countedTotal] = await Promise.all([
      findQuery,
      cachedTotal !== null && cachedTotal !== undefined
        ? Promise.resolve(cachedTotal)
        : Listing.countDocuments(listingQuery, { limit: MAX_COUNTED_RESULTS }).catch(() => null),
    ]);
    if (!excludeSellerInQuery && countedTotal !== null && cachedTotal == null) {
      setHotCache(listingsHotCache, countCacheKey, countedTotal, 60 * 1000);
    }
    const hasMore = pageDocs.length > safeLimit;
    const listings = hasMore ? pageDocs.slice(0, safeLimit) : pageDocs;
    const total = Math.max(countedTotal ?? 0, skip + listings.length + (hasMore ? 1 : 0));
    await attachBulkBatchCounts(listings);

    // Attach calculated distance in km if userCoords are known
    const listingsWithDistance = listings.map((item) => {
      if (userCoords && item.location?.coordinates?.length === 2) {
        return {
          ...item,
          distanceKm: calculateDistanceKm(
            userCoords[0],
            userCoords[1],
            item.location.coordinates[0],
            item.location.coordinates[1]
          ),
        };
      }
      return item;
    });

    const responsePayload = {
      success: true,
      count: listingsWithDistance.length,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      currentPage: safePage,
      hasMore,
      searchMode: searchTerm ? (textMode ? 'text' : 'partial') : 'none',
      listings: listingsWithDistance,
    };

    if (!excludeSellerInQuery) {
      setHotCache(listingsHotCache, hotCacheKey, responsePayload, LISTINGS_CACHE_TTL_MS);
    }

    finalize(responsePayload);
  } catch (error) {
    next(error);
  }
};

// @desc    Get single listing by ID (includes sellerStats + relatedListings in 1 single round-trip!)
// @route   GET /api/listings/:id
// Count a view only the first time a viewer opens a listing within 30 days. The unique
// (listing, viewerKey) index makes the insert the dedupe check, so concurrent opens never double count.
export const recordUniqueView = async (listingId, viewerKey) => {
  try {
    await ListingView.create({ listing: listingId, viewerKey });
    await Listing.updateOne({ _id: listingId }, { $inc: { views: 1 } });
    await recordDailyView(listingId).catch(() => {});
    return true;
  } catch (err) {
    if (err?.code !== 11000) console.warn('[ListingView] tracking failed:', err?.message || err);
    return false;
  }
};

export const getListingById = async (req, res, next) => {
  try {
    const listingIdStr = String(req.params.id || '');
    const cacheKey = listingIdStr.toLowerCase();
    const viewerId = req.user?._id?.toString();
    const bypassCache = req.query.fresh === '1' || req.query.fresh === 'true';

    // Non-blocking unique view tracker helper (never delays HTTP response)
    const trackViewAsync = (docId, sellerIdStr) => {
      if (viewerId && viewerId === sellerIdStr) return;
      const viewerKey = viewerId
        ? `user:${viewerId}`
        : `ip:${crypto
            .createHash('sha256')
            .update(String(req.ip || req.headers['x-forwarded-for'] || 'guest'))
            .digest('hex')
            .slice(0, 16)}`;

      recordUniqueView(docId, viewerKey);
    };

    // Fast path: serve hot cached detail + stats + related listings (<2ms!)
    // Inactive/expired listings are never stored in detailHotCache.
    const cachedDetail = bypassCache ? null : getHotCache(detailHotCache, cacheKey);
    if (cachedDetail) {
      const cachedSellerId = (cachedDetail.listing?.seller?._id || cachedDetail.listing?.seller)?.toString();
      trackViewAsync(cachedDetail.listing._id, cachedSellerId);
      if (!req.user) {
        res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      }
      return res.json(cachedDetail);
    }

    // Public seller fields ONLY (never leak private seller email!)
    // soldTo (who bought it) is private to the seller and never sent on public detail pages
    const listing = await Listing.findById(listingIdStr)
      .select('-soldTo')
      .populate('seller', 'name avatar location isVerified createdAt bio feedbackScore detailedRatings')
      .lean();

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: 'Listing not found',
      });
    }

    const sellerId = (listing.seller?._id || listing.seller)?.toString() || null;
    const isOwnerOrAdmin = Boolean(viewerId && (viewerId === sellerId || req.user?.role === 'admin'));

    // Expired or paused listings are hidden from buyers and public links; only the owner/admin can open & renew them
    if (listing.status === 'inactive' && !isOwnerOrAdmin) {
      return res.status(404).json({
        success: false,
        code: 'listing_unavailable',
        message: 'This listing is no longer available.',
      });
    }

    trackViewAsync(listing._id, sellerId);

    // Run watching count, related listings, and (if not hot-cached) seller metrics in parallel with resilient fallbacks
    const relatedQuery = {
      status: 'active',
      _id: { $ne: listing._id },
      mode: listing.mode,
      category: listing.category,
    };

    const cachedSellerStats = !bypassCache && sellerId ? getHotCache(sellerStatsHotCache, sellerId) : null;

    // Bulk post siblings: the other active items the seller published in the same batch
    const batchQuery =
      listing.bulkBatchId && sellerId
        ? { seller: sellerId, bulkBatchId: listing.bulkBatchId, status: 'active', _id: { $ne: listing._id } }
        : null;

    const [realWatchingCount, relatedListings, computedSellerStats, batchItems] = await Promise.all([
      User.countDocuments({ favorites: listing._id }).catch(() => listing.favoritesCount || 0),
      Listing.find(relatedQuery, LISTING_CARD_PROJECTION)
        .populate('seller', 'name avatar location isVerified createdAt')
        .sort({ createdAt: -1 })
        .limit(8)
        .lean()
        .catch(() => []),
      cachedSellerStats
        ? Promise.resolve(cachedSellerStats)
        : !sellerId
          ? Promise.resolve({
              itemsSoldCount: 0,
              totalReviews: 0,
              averageRating: null,
              positivePercentage: null,
              activeListingsCount: 0,
              hasReviews: false,
              responseBadge: 'New Seller',
              responseRate: null,
            })
          : Promise.all([
              Listing.countDocuments({ seller: sellerId, status: { $in: ['sold', 'completed'] } }).catch(() => 0),
              computeSellerReviewStats(sellerId).catch(() => null),
              Listing.countDocuments({ seller: sellerId, status: 'active' }).catch(() => 0),
              // Reply Rate counts distinct buyers, not chats, so one buyer asking about several
              // items does not pull it down. A buyer counts as replied to if any of their chats
              // with this seller was accepted. Computed by aggregation, not by loading every chat.
              Conversation.aggregate([
                { $match: { receiver: new mongoose.Types.ObjectId(String(sellerId)) } },
                {
                  $group: {
                    _id: '$initiator',
                    accepted: { $max: { $cond: [{ $eq: ['$status', 'accepted'] }, 1, 0] } },
                  },
                },
                { $group: { _id: null, buyers: { $sum: 1 }, accepted: { $sum: '$accepted' } } },
              ]).catch(() => []),
            ]).then(([itemsSoldCount, reviewStats, activeListingsCount, replyAgg]) => {
              const totalReviews = reviewStats?.total || 0;
              const hasReviews = totalReviews > 0;
              const averageRating = hasReviews ? reviewStats.averageRating : null;
              const positivePercentage = hasReviews ? reviewStats.positivePercentage : null;

              const totalReceivedChats = replyAgg?.[0]?.buyers || 0;
              const acceptedChats = replyAgg?.[0]?.accepted || 0;
              let responseBadge = 'New Seller';
              let responseRate = null;
              if (totalReceivedChats > 0) {
                responseRate = Math.round((acceptedChats / totalReceivedChats) * 100);
                if (responseRate >= 50) responseBadge = `${responseRate}% Reply Rate`;
                else responseBadge = 'Responds Soon';
              } else if (activeListingsCount >= 3) {
                responseBadge = `${activeListingsCount} Active`;
              }

              const stats = {
                itemsSoldCount,
                totalReviews,
                averageRating,
                positivePercentage,
                activeListingsCount,
                hasReviews,
                responseBadge,
                responseRate,
              };
              setHotCache(sellerStatsHotCache, sellerId, stats, SELLER_STATS_CACHE_TTL_MS);
              return stats;
            }),
      batchQuery
        ? Listing.find(batchQuery, LISTING_CARD_PROJECTION).sort({ createdAt: 1, _id: 1 }).limit(20).lean().catch(() => [])
        : Promise.resolve([]),
    ]);

    if (listing.favoritesCount !== realWatchingCount) {
      listing.favoritesCount = realWatchingCount;
      Listing.updateOne({ _id: listing._id }, { $set: { favoritesCount: realWatchingCount } }).catch(() => {});
    }

    const detailPayload = {
      success: true,
      listing,
      relatedListings: batchItems.length
        ? relatedListings.filter((r) => !batchItems.some((b) => String(b._id) === String(r._id)))
        : relatedListings,
      batchItems,
      bulkBatchCount: listing.bulkBatchId ? batchItems.length + 1 : 0,
      sellerStats: computedSellerStats,
    };

    if (listing.status !== 'inactive') {
      setHotCache(detailHotCache, cacheKey, detailPayload, DETAIL_CACHE_TTL_MS);
      if (bypassCache) {
        res.set('Cache-Control', 'no-store');
      } else if (!req.user) {
        res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      }
    } else {
      res.set('Cache-Control', 'private, no-store');
    }

    res.json(detailPayload);
  } catch (error) {
    next(error);
  }
};

// @desc    Create new listing
// @route   POST /api/listings
export const createListing = async (req, res, next) => {
  try {
    const {
      mode,
      title,
      description,
      price,
      priceType,
      category,
      condition,
      serviceType,
      availabilityNotes,
      images,
      itemSpecifics,
      flawDescription,
      acceptsOffers,
      minimumOfferPrice,
      allowsDelivery,
      city,
      neighborhood,
      coordinates,
      preferredMeetup,
      state,
      lga,
      bulkBatchId,
    } = req.body;
    const batchId = parseBulkBatchId(bulkBatchId);

    if (
      typeof title !== 'string' ||
      !title.trim() ||
      typeof description !== 'string' ||
      !description.trim() ||
      typeof category !== 'string' ||
      !category.trim() ||
      typeof city !== 'string' ||
      !city.trim() ||
      price === undefined ||
      price === null ||
      price === '' ||
      typeof price === 'boolean' ||
      Array.isArray(price)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Title, description, price, category, and city are required',
      });
    }

    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid non-negative price',
      });
    }

    const place = resolveListingPlace({ city, neighborhood, state, lga, coordinates });

    const normalizedMode = ['second-hand', 'new', 'service'].includes(mode) ? mode : 'second-hand';
    // Goods categories are stored canonically; service categories are stored exactly as sent
    const finalCategory =
      normalizedMode === 'service'
        ? category.trim().slice(0, 80)
        : normalizeCategory(normalizedMode, category.slice(0, 80));
    const finalCondition =
      normalizedMode === 'service' || categoryHidesCondition(normalizedMode, finalCategory)
        ? 'not-applicable'
        : ['brand-new', 'like-new', 'good', 'fair', 'for-parts'].includes(condition)
          ? condition
          : undefined;

    // G5: prohibited item & scam phrase filter (title, description, service scope)
    const moderation = moderateListingText(title, description, serviceType);
    if (!moderation.allowed) {
      return res.status(400).json(buildModerationErrorPayload(moderation));
    }

    // G5: temporary posting cap for accounts younger than 7 days
    const postingCap = await checkNewAccountPostingCap(req.user);
    if (!postingCap.allowed) {
      return res.status(429).json({
        success: false,
        code: 'new_account_posting_limit',
        message: postingCap.message,
      });
    }

    // G5: perceptual photo fingerprints (resilient: failures never block publishing)
    const cleanImages = sanitizeImagesList(images);
    const imageHashes = await hashListingImages(cleanImages);
    const duplicateCheck = await checkImageDuplicates({
      sellerId: req.user._id,
      hashes: imageHashes,
      mode: normalizedMode,
      // Items of one bulk post are often shot on the same table or rail, so siblings never count as reposts
      excludeBatchId: batchId,
    });
    if (duplicateCheck.duplicateOfOwn) {
      return res.status(400).json({
        success: false,
        code: 'duplicate_listing_photo',
        message: DUPLICATE_LISTING_MESSAGE,
      });
    }

    // Clean itemSpecifics string map (safe keys, short values, canonical select options)
    const cleanSpecifics = sanitizeItemSpecifics(itemSpecifics);

    const parsedMinOffer =
      minimumOfferPrice !== undefined &&
      minimumOfferPrice !== null &&
      minimumOfferPrice !== '' &&
      typeof minimumOfferPrice !== 'boolean' &&
      !Array.isArray(minimumOfferPrice)
        ? Number(minimumOfferPrice)
        : 0;

    const listing = await Listing.create({
      seller: req.user._id,
      mode: normalizedMode,
      title: title.trim().slice(0, 100),
      description: description.trim().slice(0, 2000),
      price: numericPrice,
      priceType: ['fixed', 'negotiable', 'starting-at', 'hourly', 'free'].includes(priceType)
        ? priceType
        : normalizedMode === 'service'
          ? 'starting-at'
          : 'fixed',
      category: finalCategory,
      ...(finalCondition ? { condition: finalCondition } : {}),
      serviceType: typeof serviceType === 'string' ? serviceType.trim().slice(0, 80) : '',
      availabilityNotes:
        typeof availabilityNotes === 'string' ? availabilityNotes.trim().slice(0, 300) : '',
      images: cleanImages,
      imageHashes,
      imageHashBands: computeBandsForHashes(imageHashes),
      itemSpecifics: cleanSpecifics,
      flawDescription:
        normalizedMode === 'service'
          ? ''
          : typeof flawDescription === 'string'
            ? flawDescription.trim().slice(0, 500)
            : '',
      acceptsOffers: acceptsOffers !== undefined ? Boolean(acceptsOffers) : true,
      minimumOfferPrice: Number.isFinite(parsedMinOffer) && parsedMinOffer > 0 ? parsedMinOffer : 0,
      allowsDelivery:
        normalizedMode === 'service'
          ? false
          : allowsDelivery !== undefined
            ? Boolean(allowsDelivery)
            : false,
      location: {
        type: 'Point',
        city: city.trim().slice(0, 80),
        neighborhood: typeof neighborhood === 'string' ? neighborhood.trim().slice(0, 80) : '',
        coordinates: place.coordinates,
      },
      state: place.state,
      lga: place.lga,
      ...lifecycleFieldsForNewListing(normalizedMode),
      bumpedAt: new Date(),
      ...(batchId ? { bulkBatchId: batchId, postedVia: 'bulk' } : {}),
      preferredMeetup:
        typeof preferredMeetup === 'string' && preferredMeetup.trim()
          ? preferredMeetup.trim().slice(0, 300)
          : normalizedMode === 'service'
            ? ''
            : 'Open public meetup place (shopping plaza, supermarket parking, bank security zone)',
    });

    const populatedListing = await Listing.findById(listing._id)
      .select('-soldTo')
      .populate('seller', 'name avatar location isVerified createdAt');

    const io = req.app.get('io');
    invalidateListingsCache();
    invalidateSellerStatsCache(req.user._id);

    if (io) {
      io.emit('listing_created', populatedListing);
    }

    const warnings = duplicateCheck.reusedFromOthers ? [REUSED_PHOTO_WARNING.code] : [];

    // G9: saved-search pushes run after the response path (never delay or fail a publish)
    setImmediate(() => {
      notifySavedSearchMatches(listing.toObject()).catch(() => {});
    });

    res.status(201).json({
      success: true,
      message: 'Listing published successfully',
      listing: populatedListing,
      warnings,
      ...(warnings.length ? { warningMessages: [REUSED_PHOTO_WARNING.message] } : {}),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update listing (Explicit field allowlist - prevents mass assignment)
// @route   PUT /api/listings/:id
export const updateListing = async (req, res, next) => {
  try {
    let listing = await Listing.findById(req.params.id).select('+imageHashes');

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: 'Listing not found',
      });
    }

    if (listing.seller.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to update this listing',
      });
    }

    const {
      mode,
      title,
      description,
      price,
      priceType,
      category,
      condition,
      serviceType,
      availabilityNotes,
      images,
      itemSpecifics,
      flawDescription,
      acceptsOffers,
      minimumOfferPrice,
      allowsDelivery,
      city,
      neighborhood,
      preferredMeetup,
      state,
      lga,
      coordinates,
    } = req.body;

    const previousImageUrls = (listing.images || []).map((img) => img?.url).filter(Boolean);

    const allowedUpdates = {};
    if (['second-hand', 'new', 'service'].includes(mode)) {
      allowedUpdates.mode = mode;
    }
    if (typeof title === 'string' && title.trim()) allowedUpdates.title = title.trim().slice(0, 100);
    if (typeof description === 'string' && description.trim()) {
      allowedUpdates.description = description.trim().slice(0, 2000);
    }
    if (
      price !== undefined &&
      price !== null &&
      price !== '' &&
      typeof price !== 'boolean' &&
      !Array.isArray(price) &&
      Number.isFinite(Number(price)) &&
      Number(price) >= 0
    ) {
      allowedUpdates.price = Number(price);
    }
    if (['fixed', 'negotiable', 'starting-at', 'hourly', 'free'].includes(priceType)) {
      allowedUpdates.priceType = priceType;
    }
    const nextMode = allowedUpdates.mode || listing.mode;
    if (typeof category === 'string' && category.trim()) {
      allowedUpdates.category =
        nextMode === 'service' ? category.trim().slice(0, 80) : normalizeCategory(nextMode, category.slice(0, 80));
    }
    if (['brand-new', 'like-new', 'good', 'fair', 'for-parts', 'not-applicable'].includes(condition)) {
      allowedUpdates.condition = condition;
    }
    if (typeof serviceType === 'string') allowedUpdates.serviceType = serviceType.trim().slice(0, 80);
    if (typeof availabilityNotes === 'string') {
      allowedUpdates.availabilityNotes = availabilityNotes.trim().slice(0, 300);
    }
    if (Array.isArray(images)) allowedUpdates.images = sanitizeImagesList(images);
    if (itemSpecifics && typeof itemSpecifics === 'object' && !Array.isArray(itemSpecifics)) {
      allowedUpdates.itemSpecifics = sanitizeItemSpecifics(itemSpecifics);
    }
    const nextCategory = allowedUpdates.category || listing.category;
    if (nextMode === 'service' || categoryHidesCondition(nextMode, nextCategory)) {
      allowedUpdates.condition = 'not-applicable';
    } else if ((allowedUpdates.condition || listing.condition) === 'not-applicable') {
      allowedUpdates.condition = nextMode === 'new' ? 'brand-new' : 'good';
    }
    if (nextMode === 'service') {
      allowedUpdates.flawDescription = '';
    } else if (typeof flawDescription === 'string') {
      allowedUpdates.flawDescription = flawDescription.trim().slice(0, 500);
    }
    if (acceptsOffers !== undefined) allowedUpdates.acceptsOffers = Boolean(acceptsOffers);
    if (
      minimumOfferPrice !== undefined &&
      minimumOfferPrice !== null &&
      minimumOfferPrice !== '' &&
      typeof minimumOfferPrice !== 'boolean' &&
      !Array.isArray(minimumOfferPrice) &&
      Number.isFinite(Number(minimumOfferPrice)) &&
      Number(minimumOfferPrice) >= 0
    ) {
      allowedUpdates.minimumOfferPrice = Number(minimumOfferPrice);
    }
    if (allowsDelivery !== undefined) {
      allowedUpdates.allowsDelivery = nextMode === 'service' ? false : Boolean(allowsDelivery);
    }
    if (typeof preferredMeetup === 'string') {
      allowedUpdates.preferredMeetup = preferredMeetup.trim().slice(0, 300);
    }
    const locationTouched =
      (typeof city === 'string' && city.trim()) ||
      typeof neighborhood === 'string' ||
      typeof state === 'string' ||
      typeof lga === 'string' ||
      Array.isArray(coordinates);
    if (locationTouched) {
      const effectiveCity =
        typeof city === 'string' && city.trim()
          ? city.trim().slice(0, 80)
          : listing.location?.city || '';
      const nextNeighborhood =
        typeof neighborhood === 'string' ? neighborhood.trim().slice(0, 80) : listing.location?.neighborhood || '';
      const place = resolveListingPlace({
        city: effectiveCity,
        neighborhood: nextNeighborhood,
        state: typeof state === 'string' ? state : listing.state,
        lga: typeof lga === 'string' ? lga : listing.lga,
        coordinates,
      });
      allowedUpdates.location = {
        type: 'Point',
        city: effectiveCity,
        neighborhood: nextNeighborhood,
        coordinates: place.coordinates,
      };
      allowedUpdates.state = place.state;
      allowedUpdates.lga = place.lga;
    }

    // G10 lifecycle: edits count as seller activity. Switching to a service clears every goods
    // lifecycle field; switching a service to goods starts a fresh 45 day window.
    const now = new Date();
    allowedUpdates.lastActivityAt = now;
    if (nextMode === 'service') {
      allowedUpdates.expiresAt = null;
      allowedUpdates.expiredAt = null;
      allowedUpdates.stillAvailablePromptedAt = null;
    } else {
      allowedUpdates.stillAvailablePromptedAt = null;
      if (listing.mode === 'service' || !listing.expiresAt) {
        allowedUpdates.expiresAt = new Date(now.getTime() + LISTING_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
      }
    }
    const previousPrice = listing.price;

    // G5: re-run the prohibited content filter on the final title / description
    if (allowedUpdates.title || allowedUpdates.description || allowedUpdates.serviceType) {
      const moderation = moderateListingText(
        allowedUpdates.title ?? listing.title,
        allowedUpdates.description ?? listing.description,
        allowedUpdates.serviceType ?? listing.serviceType
      );
      if (!moderation.allowed) {
        return res.status(400).json(buildModerationErrorPayload(moderation));
      }
    }

    // G5: re-fingerprint photos when photos changed OR when switching from service -> physical goods
    let updateWarnings = [];
    const effectiveMode = allowedUpdates.mode || listing.mode;
    const switchedServiceToGoods = listing.mode === 'service' && isPhysicalMode(effectiveMode);
    let photosChanged = false;
    if (Array.isArray(images)) {
      const nextUrls = (allowedUpdates.images || []).map((img) => img.url);
      photosChanged =
        nextUrls.length !== previousImageUrls.length || nextUrls.some((u, i) => u !== previousImageUrls[i]);
    }
    if (photosChanged || (switchedServiceToGoods && listing.status === 'active')) {
      let imageHashes = Array.isArray(listing.imageHashes) ? listing.imageHashes : [];
      if (photosChanged || imageHashes.length === 0) {
        const targetImgs = Array.isArray(images) ? allowedUpdates.images || [] : listing.images || [];
        imageHashes = await hashListingImages(targetImgs);
        allowedUpdates.imageHashes = imageHashes;
        allowedUpdates.imageHashBands = computeBandsForHashes(imageHashes);
      }
      const duplicateCheck = await checkImageDuplicates({
        sellerId: listing.seller,
        hashes: imageHashes,
        mode: effectiveMode,
        excludeListingId: listing._id,
        excludeBatchId: listing.bulkBatchId || null,
      });
      if (duplicateCheck.duplicateOfOwn && listing.status === 'active') {
        return res.status(400).json({
          success: false,
          code: 'duplicate_listing_photo',
          message: DUPLICATE_LISTING_MESSAGE,
        });
      }
      if (duplicateCheck.reusedFromOthers) updateWarnings = [REUSED_PHOTO_WARNING.code];
    }

    listing = await Listing.findByIdAndUpdate(
      req.params.id,
      { $set: allowedUpdates },
      { new: true, runValidators: true }
    )
      .select('-soldTo')
      .populate('seller', 'name avatar location isVerified createdAt');

    // Orphan cleanup: purge any photos removed during edit from Cloudinary / MongoDB Media
    if (Array.isArray(images)) {
      const retainedUrls = new Set((allowedUpdates.images || []).map((img) => img.url));
      const removedUrls = await withoutUrlsInUse(
        previousImageUrls.filter((u) => !retainedUrls.has(u)),
        listing._id
      );
      if (removedUrls.length > 0) {
        deleteMediaAssets(removedUrls, { ownerId: listing.seller?._id || listing.seller }).catch(() => {});
      }
    }

    invalidateListingsCache(listing.bulkBatchId ? null : listing._id);

    // G9: price drop push to people who saved this listing (>= 5% drop, throttled)
    if (allowedUpdates.price !== undefined && shouldNotifyPriceDrop(previousPrice, allowedUpdates.price)) {
      const snapshot = listing.toObject();
      setImmediate(() => {
        notifyPriceDrop(snapshot, previousPrice, allowedUpdates.price).catch(() => {});
      });
    }

    const io = req.app.get('io');
    if (io && listing.status === 'active') {
      io.emit('listing_updated', listing);
    }

    res.json({
      success: true,
      message: 'Listing updated successfully',
      listing,
      warnings: updateWarnings,
      ...(updateWarnings.length ? { warningMessages: [REUSED_PHOTO_WARNING.message] } : {}),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete listing
// @route   DELETE /api/listings/:id
export const deleteListing = async (req, res, next) => {
  try {
    const listing = await Listing.findById(req.params.id);

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: 'Listing not found',
      });
    }

    if (listing.seller.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to delete this listing',
      });
    }

    // Photos moved to another listing (e.g. combined in the Bulk editor) are kept
    const orphanImageUrls = await withoutUrlsInUse(
      (listing.images || []).map((img) => img?.url).filter(Boolean),
      listing._id
    );

    // Keep every chat about this listing, but remember what it was so the inbox can show
    // "Listing removed" with the old title and price instead of a broken link.
    await Conversation.updateMany(
      { listing: listing._id },
      {
        $set: {
          listingSnapshot: { ...buildListingSnapshot(listing), image: '' },
          listingRemovedAt: new Date(),
        },
      }
    ).catch((err) => console.error(`Failed to mark chats for removed listing ${listing._id}: ${err.message}`));

    await listing.deleteOne();

    // Remove dangling favorite references so users' favorites arrays stay clean
    User.updateMany({ favorites: listing._id }, { $pull: { favorites: listing._id } }).catch(() => {});

    if (orphanImageUrls.length > 0) {
      deleteMediaAssets(orphanImageUrls, { ownerId: listing.seller }).catch(() => {});
    }

    invalidateListingsCache(listing.bulkBatchId ? null : req.params.id);
    invalidateSellerStatsCache(listing.seller);

    const io = req.app.get('io');
    if (io) {
      io.emit('listing_deleted', { id: req.params.id });
    }

    res.json({
      success: true,
      message: 'Listing removed successfully',
    });
  } catch (error) {
    next(error);
  }
};

// Bulk batch ids come from the browser: short, url safe, never trusted as anything else
export const parseBulkBatchId = (raw) =>
  typeof raw === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(raw.trim()) ? raw.trim() : null;

// @desc    All of the signed-in seller's listings from one Bulk post batch (oldest first)
// @route   GET /api/listings/bulk-batch/:batchId
export const getBulkBatch = async (req, res, next) => {
  try {
    const batchId = parseBulkBatchId(req.params.batchId);
    if (!batchId) return res.status(400).json({ success: false, message: 'Invalid batch.' });
    const listings = await Listing.find({ seller: req.user._id, bulkBatchId: batchId })
      .sort({ createdAt: 1, _id: 1 })
      .lean();
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, batchId, count: listings.length, listings });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user's own listings
// @route   GET /api/listings/user/my-listings
export const getMyListings = async (req, res, next) => {
  try {
    const listings = await Listing.find({ seller: req.user._id }).sort({ createdAt: -1 }).lean();
    // The owner sees every item of a batch, whatever its status
    await attachBulkBatchCounts(listings, { statuses: null });
    res.json({
      success: true,
      count: listings.length,
      listings,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update listing status (mark sold, completed, active, inactive)
// @route   PATCH /api/listings/:id/status
export const updateListingStatus = async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['active', 'sold', 'completed', 'inactive'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status. Allowed values: active, sold, completed, inactive.',
      });
    }

    const listing = await Listing.findById(req.params.id).select('+imageHashes');

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    if (listing.seller.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    if (status === 'sold' && !isPhysicalMode(listing.mode)) {
      return res.status(400).json({
        success: false,
        code: 'service_not_sellable',
        message: 'Services are not sold out. Mark a job as completed or pause the service instead.',
      });
    }

    // G5: new accounts keep the active-listing cap and duplicate-photo check when re-activating a listing
    if (status === 'active' && listing.status !== 'active') {
      if (listing.seller.toString() === req.user._id.toString()) {
        const postingCap = await checkNewAccountPostingCap(req.user, { countRecent: false });
        if (!postingCap.allowed) {
          return res.status(429).json({
            success: false,
            code: 'new_account_posting_limit',
            message: postingCap.message,
          });
        }
      }
      if (isPhysicalMode(listing.mode)) {
        const hashes =
          Array.isArray(listing.imageHashes) && listing.imageHashes.length
            ? listing.imageHashes
            : await hashListingImages(listing.images || []);
        const duplicateCheck = await checkImageDuplicates({
          sellerId: listing.seller,
          hashes,
          mode: listing.mode,
          excludeListingId: listing._id,
          excludeBatchId: listing.bulkBatchId || null,
        });
        if (duplicateCheck.duplicateOfOwn) {
          return res.status(400).json({
            success: false,
            code: 'duplicate_listing_photo',
            message: DUPLICATE_LISTING_MESSAGE,
          });
        }
      }
    }

    const now = new Date();
    if (isPhysicalMode(listing.mode)) {
      if (status === 'active' && listing.status !== 'active') {
        // Re-listing goods starts a fresh 45 day window
        listing.expiresAt = new Date(now.getTime() + LISTING_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
        listing.expiredAt = null;
        listing.lastActivityAt = now;
      }
      if (status === 'sold' && listing.status !== 'sold') listing.soldAt = now;
      if (status !== 'sold' && listing.status === 'sold') {
        listing.soldTo = null;
        listing.soldAt = null;
      }
      listing.stillAvailablePromptedAt = null;
    }
    listing.status = status;
    await listing.save();

    invalidateListingsCache(listing.bulkBatchId ? null : listing._id);
    invalidateSellerStatsCache(listing.seller);

    const io = req.app.get('io');
    if (io) {
      io.emit('listing_status_changed', { id: listing._id, status: listing.status });
    }

    res.json({
      success: true,
      message: `Listing marked as ${status}`,
      listing,
    });
  } catch (error) {
    next(error);
  }
};

// Load a listing the current user owns. Responds and returns null when not allowed.
const loadOwnedListing = async (req, res, { includeHashes = false } = {}) => {
  const id = String(req.params.id || '');
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(400).json({ success: false, message: 'Invalid listing.' });
    return null;
  }
  const query = Listing.findById(id);
  if (includeHashes) query.select('+imageHashes');
  const listing = await query;
  if (!listing) {
    res.status(404).json({ success: false, message: 'Listing not found' });
    return null;
  }
  if (listing.seller.toString() !== req.user._id.toString()) {
    res.status(403).json({ success: false, message: 'Only the seller can do this.' });
    return null;
  }
  return listing;
};

// @desc    Free weekly bump: move an active listing (goods or services) back to the top of "Newest"
// @route   POST /api/listings/:id/bump
export const bumpListing = async (req, res, next) => {
  try {
    const listing = await loadOwnedListing(req, res);
    if (!listing) return;
    const now = new Date();
    const status = bumpStatus(listing, now);
    if (!status.active) {
      return res.status(400).json({ success: false, code: 'not_active', message: 'Only active listings can be bumped.' });
    }
    if (!status.eligible) {
      return res.status(429).json({
        success: false,
        code: 'bump_cooldown',
        message: `You can bump this listing once every ${BUMP_COOLDOWN_DAYS} days.`,
        nextBumpAt: status.nextBumpAt,
      });
    }
    // Atomic guard: a double tap cannot bump twice
    const sameBase = listing.bumpedAt
      ? { bumpedAt: listing.bumpedAt }
      : { $or: [{ bumpedAt: { $exists: false } }, { bumpedAt: null }] };
    const updated = await Listing.findOneAndUpdate(
      { _id: listing._id, status: 'active', ...sameBase },
      { $set: { bumpedAt: now } },
      { new: true }
    ).lean();
    if (!updated) {
      return res.status(429).json({
        success: false,
        code: 'bump_cooldown',
        message: 'This listing was just bumped.',
        nextBumpAt: bumpStatus({ status: 'active', bumpedAt: now }, now).nextBumpAt,
      });
    }
    invalidateListingsCache(listing.bulkBatchId ? null : listing._id);
    const next = bumpStatus(updated, now);
    res.json({ success: true, message: 'Bumped to the top of Newest.', bumpedAt: updated.bumpedAt, nextBumpAt: next.nextBumpAt });
  } catch (error) {
    next(error);
  }
};

// @desc    Owner-only 7-day stats for every listing the seller owns
// @route   GET /api/listings/mine/stats
export const getMyListingStats = async (req, res, next) => {
  try {
    const stats = await getSellerListingStats(req.user._id);
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, windowDays: 7, stats });
  } catch (error) {
    next(error);
  }
};

const SERVICE_LIFECYCLE_MESSAGE = 'Services never expire. They stay up until you pause or delete them.';

const emitStatus = (req, listing) => {
  const io = req.app.get('io');
  if (io) io.emit('listing_status_changed', { id: listing._id, status: listing.status });
};

// @desc    Renew a goods listing for another 45 days (also brings back an expired listing)
// @route   POST /api/listings/:id/renew
export const renewListing = async (req, res, next) => {
  try {
    const listing = await loadOwnedListing(req, res, { includeHashes: true });
    if (!listing) return;
    if (!isPhysicalMode(listing.mode)) {
      return res.status(400).json({ success: false, code: 'service_never_expires', message: SERVICE_LIFECYCLE_MESSAGE });
    }
    const wasExpired = listing.status === 'inactive' && Boolean(listing.expiredAt);
    if (listing.status !== 'active' && !wasExpired) {
      return res.status(400).json({ success: false, message: 'Only active or expired listings can be renewed.' });
    }
    if (wasExpired) {
      const postingCap = await checkNewAccountPostingCap(req.user, { countRecent: false });
      if (!postingCap.allowed) {
        return res.status(429).json({ success: false, code: 'new_account_posting_limit', message: postingCap.message });
      }
      const hashes =
        Array.isArray(listing.imageHashes) && listing.imageHashes.length
          ? listing.imageHashes
          : await hashListingImages(listing.images || []);
      const duplicateCheck = await checkImageDuplicates({
        sellerId: listing.seller,
        hashes,
        mode: listing.mode,
        excludeListingId: listing._id,
        excludeBatchId: listing.bulkBatchId || null,
      });
      if (duplicateCheck.duplicateOfOwn) {
        return res.status(400).json({
          success: false,
          code: 'duplicate_listing_photo',
          message: DUPLICATE_LISTING_MESSAGE,
        });
      }
    }
    const now = new Date();
    listing.status = 'active';
    listing.expiresAt = new Date(now.getTime() + LISTING_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
    listing.expiredAt = null;
    listing.lastActivityAt = now;
    listing.stillAvailablePromptedAt = null;
    await listing.save();
    invalidateListingsCache(listing.bulkBatchId ? null : listing._id);
    invalidateSellerStatsCache(listing.seller);
    if (wasExpired) emitStatus(req, listing);
    res.json({ success: true, message: `Renewed for ${LISTING_LIFETIME_DAYS} days.`, listing });
  } catch (error) {
    next(error);
  }
};

// @desc    Seller answers "Still available?" with Yes (goods only)
// @route   POST /api/listings/:id/confirm-available
export const confirmListingAvailable = async (req, res, next) => {
  try {
    const listing = await loadOwnedListing(req, res);
    if (!listing) return;
    if (!isPhysicalMode(listing.mode)) {
      return res.status(400).json({ success: false, code: 'service_never_expires', message: SERVICE_LIFECYCLE_MESSAGE });
    }
    if (listing.status !== 'active') {
      return res.status(400).json({ success: false, message: 'This listing is not active.' });
    }
    const now = new Date();
    const fresh = new Date(now.getTime() + LISTING_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
    listing.lastActivityAt = now;
    listing.stillAvailablePromptedAt = null;
    if (!listing.expiresAt || listing.expiresAt < fresh) listing.expiresAt = fresh;
    await listing.save();
    invalidateListingDetail(listing._id);
    res.json({ success: true, message: 'Thanks, your listing stays up.', listing });
  } catch (error) {
    next(error);
  }
};

// @desc    People who chatted with the seller about this listing (for "Who bought this?")
// @route   GET /api/listings/:id/buyers
export const getListingBuyers = async (req, res, next) => {
  try {
    const listing = await loadOwnedListing(req, res);
    if (!listing) return;
    const convs = await Conversation.find({
      listing: listing._id,
      participants: req.user._id,
      status: { $in: ['accepted', 'pending'] },
    })
      .sort({ lastMessageAt: -1 })
      .limit(20)
      .populate('participants', 'name avatar')
      .lean();
    const seen = new Set();
    const buyers = [];
    for (const c of convs) {
      const other = (c.participants || []).find((p) => p && String(p._id) !== String(req.user._id));
      if (!other || seen.has(String(other._id))) continue;
      seen.add(String(other._id));
      buyers.push({
        _id: other._id,
        name: other.name || 'oBuy member',
        avatar: other.avatar || '',
        lastMessageAt: c.lastMessageAt,
        conversationId: c._id,
      });
    }
    res.json({ success: true, buyers });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark a goods listing as sold, optionally to one of the chat participants
// @route   POST /api/listings/:id/mark-sold   body: { soldToUserId?: string | null }
export const markListingSold = async (req, res, next) => {
  try {
    const listing = await loadOwnedListing(req, res);
    if (!listing) return;
    if (!isPhysicalMode(listing.mode)) {
      return res.status(400).json({
        success: false,
        code: 'service_not_sellable',
        message: 'Services are not sold out. Mark a job as completed or pause the service instead.',
      });
    }
    if (listing.status === 'sold') {
      return res.status(400).json({ success: false, message: 'This listing is already marked as sold.' });
    }

    const rawBuyer = req.body?.soldToUserId;
    let buyerId = null;
    if (rawBuyer !== undefined && rawBuyer !== null && rawBuyer !== '') {
      if (typeof rawBuyer !== 'string' || !mongoose.Types.ObjectId.isValid(rawBuyer)) {
        return res.status(400).json({ success: false, message: 'Invalid buyer.' });
      }
      if (rawBuyer === String(req.user._id)) {
        return res.status(400).json({ success: false, message: 'You cannot mark an item as sold to yourself.' });
      }
      const chatted = await Conversation.exists({
        listing: listing._id,
        participants: { $all: [req.user._id, rawBuyer] },
        status: { $ne: 'declined' },
      });
      if (!chatted) {
        return res.status(400).json({ success: false, message: 'Pick someone who chatted with you about this item.' });
      }
      buyerId = rawBuyer;
    }

    const now = new Date();
    const updated = await Listing.findOneAndUpdate(
      { _id: listing._id, status: { $ne: 'sold' } },
      {
        $set: {
          status: 'sold',
          soldAt: now,
          soldTo: buyerId,
          stillAvailablePromptedAt: null,
        },
      },
      { new: true }
    );
    if (!updated) {
      return res.status(400).json({ success: false, message: 'This listing is already marked as sold.' });
    }

    invalidateListingsCache(updated.bulkBatchId ? null : updated._id);
    invalidateSellerStatsCache(updated.seller);
    emitStatus(req, updated);

    if (buyerId) {
      const sellerName = req.user?.name || 'The seller';
      sendPushToUser(buyerId, {
        title: 'How did the deal go?',
        body: `${sellerName} marked "${updated.title}" as sold to you. Leave a quick review to help other buyers.`,
        url: `/usr/${req.user._id}?review=1&listingId=${updated._id}`,
        tag: `review-${updated._id}`,
      }).catch(() => {});
    }

    res.json({ success: true, message: 'Marked as sold.', listing: updated });
  } catch (error) {
    next(error);
  }
};

// @desc    Toggle favorite on a listing
// @route   POST /api/listings/:id/favorite
export const toggleFavorite = async (req, res, next) => {
  try {
    const listingId = String(req.params.id || '');
    const userId = req.user._id;
    const listingDoc = await Listing.findById(listingId).select('status').lean();
    if (!listingDoc) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    // Optional desired state ({ favorite: true|false }) makes double taps and retries idempotent;
    // without it the endpoint keeps its classic toggle behaviour.
    let desired = typeof req.body?.favorite === 'boolean' ? req.body.favorite : null;
    if (desired === null) {
      desired = !(await User.exists({ _id: userId, favorites: listingId }));
    }

    // Block saving expired/inactive/sold listings while still allowing users to remove them from saved
    if (desired && listingDoc.status !== 'active') {
      return res.status(400).json({
        success: false,
        code: 'listing_unavailable',
        message: 'This listing is no longer available to save.',
      });
    }

    // Atomic conditional update: only one request can ever flip the state
    const result = desired
      ? await User.updateOne({ _id: userId, favorites: { $ne: listingId } }, { $addToSet: { favorites: listingId } })
      : await User.updateOne({ _id: userId, favorites: listingId }, { $pull: { favorites: listingId } });

    if (result.modifiedCount === 1) {
      await Listing.updateOne(
        desired ? { _id: listingId } : { _id: listingId, favoritesCount: { $gt: 0 } },
        { $inc: { favoritesCount: desired ? 1 : -1 } }
      );
      invalidateListingDetail(listingId);
    }

    const [freshUser, freshListing] = await Promise.all([
      User.findById(userId).select('favorites').lean(),
      Listing.findById(listingId).select('favoritesCount').lean(),
    ]);

    res.json({
      success: true,
      isFavorite: desired,
      favorites: freshUser?.favorites || [],
      favoritesCount: Math.max(0, freshListing?.favoritesCount || 0),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get current user's favorite listings
// @route   GET /api/listings/user/favorites
export const getFavorites = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).populate({
      path: 'favorites',
      match: { status: 'active' },
      populate: { path: 'seller', select: 'name avatar location isVerified createdAt' },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const validFavorites = (user.favorites || []).filter(Boolean);

    res.json({
      success: true,
      count: validFavorites.length,
      listings: validFavorites,
    });
  } catch (error) {
    next(error);
  }
};

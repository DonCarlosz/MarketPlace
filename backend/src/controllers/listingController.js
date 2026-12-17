import crypto from 'crypto';
import mongoose from 'mongoose';
import Listing from '../models/Listing.js';
import User from '../models/User.js';
import ListingView from '../models/ListingView.js';
import { computeSellerReviewStats } from '../services/reviewStatsService.js';
import Conversation, { buildListingSnapshot } from '../models/Conversation.js';
import { resolveCityCoordinates, calculateDistanceKm } from '../utils/geo.js';
import { escapeRegex, isSafeImageUrl } from '../utils/sanitize.js';
import { deleteMediaAssets } from '../services/mediaStorageService.js';
import { moderateListingText, buildModerationErrorPayload } from '../utils/contentModeration.js';
import { computeBandsForHashes } from '../utils/imageHash.js';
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
  status: 1,
  createdAt: 1,
  views: 1,
  favoritesCount: 1,
  seller: 1,
  acceptsOffers: 1,
  allowsDelivery: 1,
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
  if (listingId) detailHotCache.delete(String(listingId));
};

export const invalidateListingsCache = (listingId = null) => {
  listingsHotCache.clear();
  if (listingId) {
    detailHotCache.delete(String(listingId));
  } else {
    detailHotCache.clear();
  }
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
  ];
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
      mode,
      category,
      search,
      minPrice,
      maxPrice,
      condition,
      lat,
      lng,
      userCity,
      radiusKm = 'all',
      sort = 'newest',
      page = 1,
      limit = 20,
    } = req.query;

    const query = { status: 'active' };

    // The viewer's own listings are filtered out after the (shared, public) query so every
    // visitor hits the same cache entry instead of one cache bucket per user.
    const viewerId = req.user?._id ? req.user._id.toString() : null;

    // Mode filter: 'second-hand', 'new', 'service'
    if (mode && ['second-hand', 'new', 'service'].includes(mode)) {
      query.mode = mode;
    }

    // Category filter (ReDoS safe)
    if (typeof category === 'string' && category.trim() && category.toLowerCase() !== 'all') {
      const safeCat = escapeRegex(category.trim().slice(0, 80));
      query.category = { $regex: new RegExp(`^${safeCat}$`, 'i') };
    }

    // Condition filter (for items)
    if (
      typeof condition === 'string' &&
      ['brand-new', 'like-new', 'good', 'fair', 'for-parts'].includes(condition)
    ) {
      query.condition = condition;
    }

    // Price range (only attach query.price when at least one valid non-negative bound exists)
    const parsedMin = minPrice !== undefined && minPrice !== '' ? Number(minPrice) : null;
    const parsedMax = maxPrice !== undefined && maxPrice !== '' ? Number(maxPrice) : null;
    const priceQuery = {};
    if (parsedMin !== null && Number.isFinite(parsedMin) && parsedMin >= 0) priceQuery.$gte = parsedMin;
    if (parsedMax !== null && Number.isFinite(parsedMax) && parsedMax >= 0) priceQuery.$lte = parsedMax;
    if (Object.keys(priceQuery).length > 0) {
      query.price = priceQuery;
    }

    // Keyword search is resolved below with the hybrid $text + partial-word strategy
    const searchTerm = typeof search === 'string' ? search.trim().slice(0, 100) : '';

    // Resolve user coordinates for proximity & distance calculation
    let userCoords = null;
    if (lat && lng && !isNaN(Number(lat)) && !isNaN(Number(lng))) {
      userCoords = [Number(lng), Number(lat)];
    } else if (typeof userCity === 'string' && userCity && userCity !== 'All Locations') {
      userCoords = resolveCityCoordinates(userCity);
    } else if (req.user?.location?.coordinates?.length === 2 && req.user.location.coordinates[0] !== 0) {
      userCoords = req.user.location.coordinates;
    }

    // Geospatial search: filter within radiusKm if not 'all'
    if (userCoords && radiusKm && radiusKm !== 'all' && !isNaN(Number(radiusKm))) {
      const clampedRadius = Math.max(1, Math.min(2000, Number(radiusKm)));
      const radiusInRadians = clampedRadius / 6378.1;
      query['location.coordinates'] = {
        $geoWithin: {
          $centerSphere: [userCoords, radiusInRadians],
        },
      };
    }

    // Sorting
    let sortOption = { createdAt: -1 };
    if (sort === 'oldest') sortOption = { createdAt: 1 };
    else if (sort === 'price-low') sortOption = { price: 1 };
    else if (sort === 'price-high') sortOption = { price: -1 };
    else if (sort === 'popular') sortOption = { views: -1 };

    // Clamp pagination bounds to prevent unbounded DB dump DoS
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;

    // Public cache key: depends only on the query itself and the resolved coordinates,
    // never on who is asking, so the feed cache is not fragmented per user.
    const coordsKey = userCoords ? userCoords.map((c) => Number(c).toFixed(3)).join(',') : '';
    const queryKey = JSON.stringify({
      mode: mode || '',
      category: category || '',
      search: searchTerm.toLowerCase(),
      minPrice: minPrice || '',
      maxPrice: maxPrice || '',
      condition: condition || '',
      coords: coordsKey,
      radiusKm,
      sort,
    });
    const hotCacheKey = `${queryKey}|${safePage}|${safeLimit}`;

    const finalize = (payload) => {
      const visible = viewerId
        ? payload.listings.filter((l) => String(l.seller?._id || l.seller) !== viewerId)
        : payload.listings;
      if (!req.user) {
        res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      }
      return res.json({ ...payload, count: visible.length, listings: visible });
    };

    const cachedPayload = getHotCache(listingsHotCache, hotCacheKey);
    if (cachedPayload) return finalize(cachedPayload);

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
    const cachedTotal = getHotCache(listingsHotCache, countCacheKey);
    const [pageDocs, countedTotal] = await Promise.all([
      findQuery,
      cachedTotal !== null && cachedTotal !== undefined
        ? Promise.resolve(cachedTotal)
        : Listing.countDocuments(listingQuery, { limit: MAX_COUNTED_RESULTS }).catch(() => null),
    ]);
    if (countedTotal !== null && cachedTotal == null) {
      setHotCache(listingsHotCache, countCacheKey, countedTotal, 60 * 1000);
    }
    const hasMore = pageDocs.length > safeLimit;
    const listings = hasMore ? pageDocs.slice(0, safeLimit) : pageDocs;
    const total = Math.max(countedTotal ?? 0, skip + listings.length + (hasMore ? 1 : 0));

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
      totalPages: hasMore ? safePage + 1 : safePage,
      currentPage: safePage,
      hasMore,
      searchMode: searchTerm ? (textMode ? 'text' : 'partial') : 'none',
      listings: listingsWithDistance,
    };

    setHotCache(listingsHotCache, hotCacheKey, responsePayload, LISTINGS_CACHE_TTL_MS);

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
    return true;
  } catch (err) {
    if (err?.code !== 11000) console.warn('[ListingView] tracking failed:', err?.message || err);
    return false;
  }
};

export const getListingById = async (req, res, next) => {
  try {
    const listingIdStr = String(req.params.id || '');
    const viewerId = req.user?._id?.toString();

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
    const cachedDetail = getHotCache(detailHotCache, listingIdStr);
    if (cachedDetail) {
      const cachedSellerId = (cachedDetail.listing?.seller?._id || cachedDetail.listing?.seller)?.toString();
      trackViewAsync(cachedDetail.listing._id, cachedSellerId);
      if (!req.user) {
        res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      }
      return res.json(cachedDetail);
    }

    // Public seller fields ONLY (never leak private seller email!)
    const listing = await Listing.findById(listingIdStr)
      .populate('seller', 'name avatar location isVerified createdAt bio feedbackScore detailedRatings')
      .lean();

    if (!listing) {
      return res.status(404).json({
        success: false,
        message: 'Listing not found',
      });
    }

    const sellerId = (listing.seller?._id || listing.seller)?.toString() || null;
    trackViewAsync(listing._id, sellerId);

    // Run watching count, related listings, and (if not hot-cached) seller metrics in parallel with resilient fallbacks
    const relatedQuery = {
      status: 'active',
      _id: { $ne: listing._id },
      mode: listing.mode,
      category: listing.category,
    };

    const cachedSellerStats = sellerId ? getHotCache(sellerStatsHotCache, sellerId) : null;

    const [realWatchingCount, relatedListings, computedSellerStats] = await Promise.all([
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
    ]);

    if (listing.favoritesCount !== realWatchingCount) {
      listing.favoritesCount = realWatchingCount;
      Listing.updateOne({ _id: listing._id }, { $set: { favoritesCount: realWatchingCount } }).catch(() => {});
    }

    const detailPayload = {
      success: true,
      listing,
      relatedListings,
      sellerStats: computedSellerStats,
    };

    setHotCache(detailHotCache, listingIdStr, detailPayload, DETAIL_CACHE_TTL_MS);

    if (!req.user) {
      res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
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
    } = req.body;

    if (!title || !description || price === undefined || !category || !city) {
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

    const resolvedCoords =
      Array.isArray(coordinates) &&
      coordinates.length === 2 &&
      coordinates.every((c) => typeof c === 'number' && Number.isFinite(c)) &&
      (coordinates[0] !== 0 || coordinates[1] !== 0)
        ? coordinates
        : resolveCityCoordinates(city);

    const normalizedMode = ['second-hand', 'new', 'service'].includes(mode) ? mode : 'second-hand';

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
    });
    if (duplicateCheck.duplicateOfOwn) {
      return res.status(400).json({
        success: false,
        code: 'duplicate_listing_photo',
        message: DUPLICATE_LISTING_MESSAGE,
      });
    }

    // Clean itemSpecifics string map
    const cleanSpecifics = {};
    if (itemSpecifics && typeof itemSpecifics === 'object' && !Array.isArray(itemSpecifics)) {
      Object.entries(itemSpecifics)
        .slice(0, 20)
        .forEach(([k, v]) => {
          if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
            cleanSpecifics[k.trim().slice(0, 50)] = v.trim().slice(0, 120);
          }
        });
    }

    const listing = await Listing.create({
      seller: req.user._id,
      mode: normalizedMode,
      title: String(title).trim().slice(0, 100),
      description: String(description).trim().slice(0, 2000),
      price: numericPrice,
      priceType: ['fixed', 'negotiable', 'starting-at', 'hourly', 'free'].includes(priceType)
        ? priceType
        : 'fixed',
      category: String(category).trim().slice(0, 80),
      condition: normalizedMode === 'service' ? 'not-applicable' : condition,
      serviceType: typeof serviceType === 'string' ? serviceType.trim().slice(0, 80) : '',
      availabilityNotes:
        typeof availabilityNotes === 'string' ? availabilityNotes.trim().slice(0, 300) : '',
      images: cleanImages,
      imageHashes,
      imageHashBands: computeBandsForHashes(imageHashes),
      itemSpecifics: cleanSpecifics,
      flawDescription: typeof flawDescription === 'string' ? flawDescription.trim().slice(0, 500) : '',
      acceptsOffers: acceptsOffers !== undefined ? Boolean(acceptsOffers) : true,
      minimumOfferPrice:
        minimumOfferPrice && Number(minimumOfferPrice) > 0 ? Number(minimumOfferPrice) : 0,
      allowsDelivery: allowsDelivery !== undefined ? Boolean(allowsDelivery) : false,
      location: {
        type: 'Point',
        city: String(city).trim().slice(0, 80),
        neighborhood: typeof neighborhood === 'string' ? neighborhood.trim().slice(0, 80) : '',
        coordinates: resolvedCoords,
      },
      preferredMeetup:
        typeof preferredMeetup === 'string' && preferredMeetup.trim()
          ? preferredMeetup.trim().slice(0, 300)
          : 'Open public meetup place (shopping plaza, supermarket parking, bank security zone)',
    });

    const populatedListing = await Listing.findById(listing._id).populate(
      'seller',
      'name avatar location isVerified createdAt'
    );

    const io = req.app.get('io');
    invalidateListingsCache();

    if (io) {
      io.emit('listing_created', populatedListing);
    }

    const warnings = duplicateCheck.reusedFromOthers ? [REUSED_PHOTO_WARNING.code] : [];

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
    let listing = await Listing.findById(req.params.id);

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
    if (price !== undefined && Number.isFinite(Number(price)) && Number(price) >= 0) {
      allowedUpdates.price = Number(price);
    }
    if (['fixed', 'negotiable', 'starting-at', 'hourly', 'free'].includes(priceType)) {
      allowedUpdates.priceType = priceType;
    }
    if (typeof category === 'string' && category.trim()) {
      allowedUpdates.category = category.trim().slice(0, 80);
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
      const cleanSpecifics = {};
      Object.entries(itemSpecifics)
        .slice(0, 20)
        .forEach(([k, v]) => {
          if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
            cleanSpecifics[k.trim().slice(0, 50)] = v.trim().slice(0, 120);
          }
        });
      allowedUpdates.itemSpecifics = cleanSpecifics;
    }
    if (typeof flawDescription === 'string') {
      allowedUpdates.flawDescription = flawDescription.trim().slice(0, 500);
    }
    if (acceptsOffers !== undefined) allowedUpdates.acceptsOffers = Boolean(acceptsOffers);
    if (minimumOfferPrice !== undefined && Number.isFinite(Number(minimumOfferPrice)) && Number(minimumOfferPrice) >= 0) {
      allowedUpdates.minimumOfferPrice = Number(minimumOfferPrice);
    }
    if (allowsDelivery !== undefined) allowedUpdates.allowsDelivery = Boolean(allowsDelivery);
    if (typeof preferredMeetup === 'string') {
      allowedUpdates.preferredMeetup = preferredMeetup.trim().slice(0, 300);
    }
    if (typeof city === 'string' && city.trim()) {
      allowedUpdates.location = {
        type: 'Point',
        city: city.trim().slice(0, 80),
        neighborhood:
          typeof neighborhood === 'string'
            ? neighborhood.trim().slice(0, 80)
            : listing.location?.neighborhood || '',
        coordinates: resolveCityCoordinates(city),
      };
    }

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

    // G5: re-fingerprint photos only when the photo set actually changed
    let updateWarnings = [];
    const effectiveMode = allowedUpdates.mode || listing.mode;
    if (Array.isArray(images)) {
      const nextUrls = (allowedUpdates.images || []).map((img) => img.url);
      const photosChanged =
        nextUrls.length !== previousImageUrls.length || nextUrls.some((u, i) => u !== previousImageUrls[i]);
      if (photosChanged) {
        const imageHashes = await hashListingImages(allowedUpdates.images || []);
        const duplicateCheck = await checkImageDuplicates({
          sellerId: listing.seller,
          hashes: imageHashes,
          mode: effectiveMode,
          excludeListingId: listing._id,
        });
        if (duplicateCheck.duplicateOfOwn && listing.status === 'active') {
          return res.status(400).json({
            success: false,
            code: 'duplicate_listing_photo',
            message: DUPLICATE_LISTING_MESSAGE,
          });
        }
        if (duplicateCheck.reusedFromOthers) updateWarnings = [REUSED_PHOTO_WARNING.code];
        allowedUpdates.imageHashes = imageHashes;
        allowedUpdates.imageHashBands = computeBandsForHashes(imageHashes);
      }
    }

    listing = await Listing.findByIdAndUpdate(
      req.params.id,
      { $set: allowedUpdates },
      { new: true, runValidators: true }
    ).populate('seller', 'name avatar location isVerified createdAt');

    // Orphan cleanup: purge any photos removed during edit from Cloudinary / MongoDB Media
    if (Array.isArray(images)) {
      const retainedUrls = new Set((allowedUpdates.images || []).map((img) => img.url));
      const removedUrls = previousImageUrls.filter((u) => !retainedUrls.has(u));
      if (removedUrls.length > 0) {
        deleteMediaAssets(removedUrls, { ownerId: listing.seller?._id || listing.seller }).catch(() => {});
      }
    }

    invalidateListingsCache(listing._id);

    const io = req.app.get('io');
    if (io) {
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

    const orphanImageUrls = (listing.images || []).map((img) => img?.url).filter(Boolean);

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

    if (orphanImageUrls.length > 0) {
      deleteMediaAssets(orphanImageUrls, { ownerId: listing.seller }).catch(() => {});
    }

    invalidateListingsCache(req.params.id);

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

// @desc    Get user's own listings
// @route   GET /api/listings/user/my-listings
export const getMyListings = async (req, res, next) => {
  try {
    const listings = await Listing.find({ seller: req.user._id }).sort({ createdAt: -1 }).lean();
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

    const listing = await Listing.findById(req.params.id);

    if (!listing) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    if (listing.seller.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    // G5: new accounts keep the active-listing cap when re-activating a listing
    if (status === 'active' && listing.status !== 'active' && listing.seller.toString() === req.user._id.toString()) {
      const postingCap = await checkNewAccountPostingCap(req.user, { countRecent: false });
      if (!postingCap.allowed) {
        return res.status(429).json({
          success: false,
          code: 'new_account_posting_limit',
          message: postingCap.message,
        });
      }
    }

    listing.status = status;
    await listing.save();

    invalidateListingsCache(listing._id);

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

// @desc    Toggle favorite on a listing
// @route   POST /api/listings/:id/favorite
export const toggleFavorite = async (req, res, next) => {
  try {
    const listingId = String(req.params.id || '');
    const userId = req.user._id;
    const listingExists = await Listing.exists({ _id: listingId });
    if (!listingExists) {
      return res.status(404).json({ success: false, message: 'Listing not found' });
    }

    // Optional desired state ({ favorite: true|false }) makes double taps and retries idempotent;
    // without it the endpoint keeps its classic toggle behaviour.
    let desired = typeof req.body?.favorite === 'boolean' ? req.body.favorite : null;
    if (desired === null) {
      desired = !(await User.exists({ _id: userId, favorites: listingId }));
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

// G17 per-listing 7-day stats and G18 free weekly bump.
import mongoose from 'mongoose';
import Listing from '../models/Listing.js';
import ListingView from '../models/ListingView.js';
import Conversation from '../models/Conversation.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DAILY_VIEWS_KEEP_DAYS = 14;
export const STATS_WINDOW_DAYS = 7;
export const BUMP_COOLDOWN_DAYS = 7;
const LAGOS_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos is UTC+1 all year (no DST)

// Calendar day in Nigeria, e.g. '2026-12-17'
export const lagosDayKey = (date = new Date()) => new Date(new Date(date).getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);

// Sum of the last `days` calendar days (today included) from the capped dailyViews array
export const sumRecentDailyViews = (dailyViews, now = new Date(), days = STATS_WINDOW_DAYS) => {
  if (!Array.isArray(dailyViews) || dailyViews.length === 0) return 0;
  const keys = new Set();
  for (let i = 0; i < days; i += 1) keys.add(lagosDayKey(new Date(now.getTime() - i * DAY_MS)));
  return dailyViews.reduce((sum, row) => (row && keys.has(row.d) ? sum + (Number(row.c) || 0) : sum), 0);
};

// Count one view on today's bucket, keeping at most 14 days. Two atomic steps: bump today's
// bucket if it exists, otherwise push a new bucket (the $ne guard stops duplicate buckets).
export async function recordDailyView(listingId, now = new Date()) {
  const d = lagosDayKey(now);
  const inc = await Listing.updateOne({ _id: listingId, 'dailyViews.d': d }, { $inc: { 'dailyViews.$.c': 1 } });
  if (inc.matchedCount === 1) return;
  const pushed = await Listing.updateOne(
    { _id: listingId, 'dailyViews.d': { $ne: d } },
    { $push: { dailyViews: { $each: [{ d, c: 1 }], $slice: -DAILY_VIEWS_KEEP_DAYS } } }
  );
  if (pushed.matchedCount === 0) {
    // Lost a race with another first view of the day: the bucket exists now
    await Listing.updateOne({ _id: listingId, 'dailyViews.d': d }, { $inc: { 'dailyViews.$.c': 1 } });
  }
}

// ---- Bump ----
export const bumpBaseDate = (listing) => new Date(listing?.bumpedAt || listing?.createdAt || 0);

export const bumpStatus = (listing, now = new Date()) => {
  const nextBumpAt = new Date(bumpBaseDate(listing).getTime() + BUMP_COOLDOWN_DAYS * DAY_MS);
  const active = listing?.status === 'active';
  return {
    eligible: active && now.getTime() >= nextBumpAt.getTime(),
    active,
    nextBumpAt,
  };
};

// Default "newest" order: bumped listings rise, everything else keeps its natural order
export const buildFeedSort = (sort) => {
  if (sort === 'oldest') return { createdAt: 1 };
  if (sort === 'price-low') return { price: 1 };
  if (sort === 'price-high') return { price: -1 };
  if (sort === 'popular') return { views: -1 };
  return { bumpedAt: -1, createdAt: -1 };
};

// Older listings had no bumpedAt: copy createdAt so the feed order does not change
export async function backfillBumpedAt() {
  const res = await Listing.updateMany(
    { $or: [{ bumpedAt: { $exists: false } }, { bumpedAt: null }] },
    [{ $set: { bumpedAt: '$createdAt' } }]
  );
  return res.modifiedCount || 0;
}

// ---- Owner stats ----
// Low engagement means few people opened it this week and nobody asked about it
export const needsMorePhotosTip = (listing, stats) =>
  listing?.status === 'active' &&
  (listing?.images?.length || 0) < 3 &&
  (stats?.chats7d || 0) === 0 &&
  (stats?.views7d ?? 0) < 25;

export async function getSellerListingStats(sellerId, now = new Date()) {
  const since = new Date(now.getTime() - STATS_WINDOW_DAYS * DAY_MS);
  const listings = await Listing.find({ seller: sellerId })
    .select('_id views favoritesCount dailyViews createdAt images status')
    .lean();
  if (listings.length === 0) return {};
  const ids = listings.map((l) => l._id);

  const [chatRows, viewRows] = await Promise.all([
    Conversation.aggregate([
      { $match: { listing: { $in: ids } } },
      {
        $group: {
          _id: '$listing',
          total: { $sum: 1 },
          recent: { $sum: { $cond: [{ $gte: ['$createdAt', since] }, 1, 0] } },
        },
      },
    ]),
    // Listings without daily buckets yet (tracked before G17) fall back to the unique view log
    ListingView.aggregate([
      {
        $match: {
          listing: { $in: listings.filter((l) => !Array.isArray(l.dailyViews) || l.dailyViews.length === 0).map((l) => l._id) },
          createdAt: { $gte: since },
        },
      },
      { $group: { _id: '$listing', count: { $sum: 1 } } },
    ]),
  ]);
  const chats = new Map(chatRows.map((r) => [String(r._id), r]));
  const loggedViews = new Map(viewRows.map((r) => [String(r._id), r.count]));

  const out = {};
  for (const l of listings) {
    const id = String(l._id);
    const hasBuckets = Array.isArray(l.dailyViews) && l.dailyViews.length > 0;
    const totalViews = Number(l.views) || 0;
    let views7d = hasBuckets ? sumRecentDailyViews(l.dailyViews, now) : loggedViews.get(id) || 0;
    // Brand new listings: every view is from this week
    if (new Date(l.createdAt).getTime() >= since.getTime()) views7d = Math.max(views7d, totalViews);
    const stats = {
      views7d,
      totalViews,
      saves: Number(l.favoritesCount) || 0,
      chats7d: chats.get(id)?.recent || 0,
      totalChats: chats.get(id)?.total || 0,
    };
    stats.tip = needsMorePhotosTip(l, stats) ? 'more_photos' : null;
    out[id] = stats;
  }
  return out;
}

export const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));

import Listing from '../models/Listing.js';
import Conversation from '../models/Conversation.js';
import { sendPushToUser } from './pushService.js';
import { isPhysicalMode, PHYSICAL_MODES } from '../shared/taxonomy.js';

// Lifecycle rules for PHYSICAL GOODS ONLY (second-hand and new).
// Services never expire and are never asked "Still available?": they stay up until the provider
// pauses or deletes them. Every query below is scoped to physical modes on purpose.

export const LISTING_LIFETIME_DAYS = 45;
export const STILL_AVAILABLE_AFTER_DAYS = 7;
export const UNANSWERED_BUYER_AFTER_HOURS = 48;
// Older listings get at least this much notice before their first expiry
export const LEGACY_GRACE_DAYS = 14;
// "Still available?" is asked on second-hand items only (one-off items that actually sell out)
export const STILL_AVAILABLE_MODES = ['second-hand'];

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export const computeExpiresAt = (mode, from = new Date()) =>
  isPhysicalMode(mode) ? new Date(from.getTime() + LISTING_LIFETIME_DAYS * DAY_MS) : null;

export const lifecycleFieldsForNewListing = (mode, now = new Date()) => ({
  expiresAt: computeExpiresAt(mode, now),
  expiredAt: null,
  lastActivityAt: now,
  stillAvailablePromptedAt: null,
});

// Pure helpers (exported for tests)
export const shouldExpire = (listing, now = new Date()) =>
  Boolean(
    listing &&
      isPhysicalMode(listing.mode) &&
      listing.status === 'active' &&
      listing.expiresAt &&
      new Date(listing.expiresAt).getTime() <= now.getTime()
  );

export const isExpiredListing = (listing) =>
  Boolean(listing && isPhysicalMode(listing.mode) && listing.status === 'inactive' && listing.expiredAt);

const lastActivityOf = (listing) =>
  new Date(listing.lastActivityAt || listing.updatedAt || listing.createdAt || Date.now());

export const needsStillAvailablePrompt = (listing, { now = new Date(), hasUnansweredBuyer = false } = {}) => {
  if (!listing || !STILL_AVAILABLE_MODES.includes(listing.mode) || listing.status !== 'active') return false;
  if (listing.stillAvailablePromptedAt) return false;
  const idleMs = now.getTime() - lastActivityOf(listing).getTime();
  if (idleMs >= STILL_AVAILABLE_AFTER_DAYS * DAY_MS) return true;
  return hasUnansweredBuyer && idleMs >= UNANSWERED_BUYER_AFTER_HOURS * HOUR_MS;
};

export const isUnansweredBuyerMessage = (conversation, listing, now = new Date()) => {
  const lastMsg = conversation?.lastMessage;
  if (!lastMsg || typeof lastMsg !== 'object' || !lastMsg.sender) return false;
  if (String(lastMsg.sender?._id || lastMsg.sender) === String(listing.seller?._id || listing.seller)) {
    return false;
  }
  const msgTime = new Date(lastMsg.createdAt || conversation.lastMessageAt || 0).getTime();
  if (!Number.isFinite(msgTime) || msgTime <= 0) return false;
  const sellerLast = lastActivityOf(listing).getTime();
  if (msgTime <= sellerLast) return false;
  return now.getTime() - msgTime >= UNANSWERED_BUYER_AFTER_HOURS * HOUR_MS;
};

// Legacy physical listings without an expiry get max(createdAt + 45d, now + 14d)
export const legacyExpiryFor = (listing, now = new Date()) => {
  const created = new Date(listing.createdAt || now);
  const natural = created.getTime() + LISTING_LIFETIME_DAYS * DAY_MS;
  const grace = now.getTime() + LEGACY_GRACE_DAYS * DAY_MS;
  return new Date(Math.max(natural, grace));
};

/**
 * One idempotent pass of the lifecycle job:
 * 1. give legacy physical listings an expiry date,
 * 2. expire physical listings past expiresAt (status 'inactive' + expiredAt) and push the seller,
 * 3. flag idle second-hand listings with "Still available?" and push the seller once.
 */
export async function runListingLifecycleSweep({ now = new Date(), push = sendPushToUser, onChanged = null, io = null } = {}) {
  const summary = { backfilled: 0, expired: 0, prompted: 0 };

  // 1. Legacy backfill (physical only)
  const legacy = await Listing.find({
    mode: { $in: PHYSICAL_MODES },
    status: 'active',
    $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }],
  })
    .select('_id createdAt updatedAt lastActivityAt')
    .limit(1000)
    .lean();
  for (const l of legacy) {
    const res = await Listing.updateOne(
      { _id: l._id, mode: { $in: PHYSICAL_MODES }, $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }] },
      { $set: { expiresAt: legacyExpiryFor(l, now), lastActivityAt: l.lastActivityAt || l.updatedAt || l.createdAt || now } }
    );
    summary.backfilled += res.modifiedCount;
  }

  // 2. Expire
  const due = await Listing.find({
    mode: { $in: PHYSICAL_MODES },
    status: 'active',
    expiresAt: { $ne: null, $lte: now },
  })
    .select('_id seller title mode')
    .limit(500)
    .lean();
  for (const l of due) {
    const res = await Listing.updateOne(
      { _id: l._id, mode: { $in: PHYSICAL_MODES }, status: 'active', expiresAt: { $ne: null, $lte: now } },
      { $set: { status: 'inactive', expiredAt: now, stillAvailablePromptedAt: null } }
    );
    if (res.modifiedCount !== 1) continue;
    summary.expired += 1;
    io?.emit?.('listing_status_changed', { id: l._id, status: 'inactive' });
    push(l.seller, {
      title: 'Listing expired',
      body: `"${l.title}" was hidden after ${LISTING_LIFETIME_DAYS} days. Still selling it? Renew in one tap.`,
      url: '/profile?tab=active',
      tag: `listing-expired-${l._id}`,
    })?.catch?.(() => {});
  }

  // 3. "Still available?" (second-hand only)
  const idleSince = new Date(now.getTime() - UNANSWERED_BUYER_AFTER_HOURS * HOUR_MS);
  const candidates = await Listing.find({
    mode: { $in: STILL_AVAILABLE_MODES },
    status: 'active',
    stillAvailablePromptedAt: null,
    lastActivityAt: { $ne: null, $lte: idleSince },
  })
    .select('_id seller title mode status lastActivityAt updatedAt createdAt stillAvailablePromptedAt')
    .limit(500)
    .lean();
  for (const l of candidates) {
    // Only count an unanswered buyer when a non-declined thread has a real lastMessage sent
    // by someone other than the seller at least 48h ago (and after seller's last activity)
    const threads = await Conversation.find({
      listing: l._id,
      status: { $ne: 'declined' },
      lastMessage: { $ne: null },
      lastMessageAt: { $gt: lastActivityOf(l), $lte: idleSince },
    })
      .select('lastMessage lastMessageAt')
      .populate('lastMessage', 'sender createdAt')
      .limit(20)
      .lean();
    const hasUnansweredBuyer = threads.some((conv) => isUnansweredBuyerMessage(conv, l, now));
    if (!needsStillAvailablePrompt(l, { now, hasUnansweredBuyer })) continue;
    const res = await Listing.updateOne(
      { _id: l._id, mode: { $in: STILL_AVAILABLE_MODES }, status: 'active', stillAvailablePromptedAt: null },
      { $set: { stillAvailablePromptedAt: now } }
    );
    if (res.modifiedCount !== 1) continue;
    summary.prompted += 1;
    push(l.seller, {
      title: 'Still available?',
      body: hasUnansweredBuyer
        ? `A buyer is waiting on "${l.title}". Is it still available?`
        : `Is "${l.title}" still available? Confirm or mark it sold in one tap.`,
      url: '/profile?tab=active',
      tag: `still-available-${l._id}`,
    })?.catch?.(() => {});
  }

  if ((summary.expired || summary.prompted || summary.backfilled) && typeof onChanged === 'function') onChanged();
  return summary;
}

// Seller replied in a chat about their own listing: counts as activity (physical only, cheap update)
export async function touchListingActivity(listingId, sellerId, now = new Date()) {
  if (!listingId || !sellerId) return;
  try {
    await Listing.updateOne(
      { _id: listingId, seller: sellerId, mode: { $in: PHYSICAL_MODES }, status: 'active' },
      { $set: { lastActivityAt: now } }
    );
  } catch {
    // Non-critical
  }
}

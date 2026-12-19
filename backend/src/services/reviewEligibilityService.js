import mongoose from 'mongoose';
import Conversation from '../models/Conversation.js';
import Listing from '../models/Listing.js';
import Review from '../models/Review.js';

const isId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/**
 * A buyer may only review a seller after an ACTIVE (accepted) chat about one of that
 * seller's listings. Returns { ok, listingId } or { ok: false, status, message }.
 * When listingId is omitted (profile page), prefers the most recent eligible unreviewed chat
 * before falling back to the most recent eligible chat.
 */
export async function resolveReviewEligibility({ buyerId, sellerId, listingId }) {
  const base = {
    participants: { $all: [buyerId, sellerId] },
    status: 'accepted',
    listing: { $ne: null },
  };

  if (listingId !== undefined && listingId !== null && listingId !== '') {
    if (!isId(String(listingId))) {
      return { ok: false, status: 400, message: 'Invalid listing.' };
    }
    const conv = await Conversation.findOne({ ...base, listing: listingId })
      .select('listing receiver listingRemovedAt')
      .lean();
    if (!conv) {
      return {
        ok: false,
        status: 403,
        message: 'You can only review a seller after an active chat with them about this listing.',
      };
    }
    const owned = await Listing.exists({ _id: listingId, seller: sellerId });
    // A removed listing can no longer be looked up; the chat's receiver was its seller
    const ownedViaRemovedListing =
      !owned && conv.listingRemovedAt && String(conv.receiver || '') === String(sellerId);
    if (!owned && !ownedViaRemovedListing) {
      return { ok: false, status: 403, message: 'This listing does not belong to this seller.' };
    }
    return { ok: true, listingId: String(listingId) };
  }

  const convs = await Conversation.find(base)
    .sort({ lastMessageAt: -1 })
    .limit(20)
    .select('listing receiver listingRemovedAt')
    .lean();

  const eligibleListingIds = [];
  const seen = new Set();
  for (const conv of convs) {
    const lid = String(conv.listing || '');
    if (!lid || seen.has(lid)) continue;
    const owned = await Listing.exists({ _id: conv.listing, seller: sellerId });
    if (owned || (conv.listingRemovedAt && String(conv.receiver || '') === String(sellerId))) {
      seen.add(lid);
      eligibleListingIds.push(lid);
    }
  }

  if (eligibleListingIds.length === 0) {
    return {
      ok: false,
      status: 403,
      message: 'You can only review a seller after an active chat with them about one of their listings.',
    };
  }

  const reviewed = await Review.find({
    seller: sellerId,
    buyer: buyerId,
    listing: { $in: eligibleListingIds },
  })
    .select('listing')
    .lean();
  const reviewedSet = new Set(reviewed.map((r) => String(r.listing)));
  const firstUnreviewed = eligibleListingIds.find((id) => !reviewedSet.has(id));

  return { ok: true, listingId: firstUnreviewed || eligibleListingIds[0] };
}

import Listing from '../models/Listing.js';
import User from '../models/User.js';
import { sendPushToUser } from './pushService.js';
import { formatNairaPlain } from '../utils/formatNaira.js';

export const PRICE_DROP_MIN_RATIO = 0.05;
// One price drop push per listing in this window, so repeated small edits never spam watchers
export const PRICE_DROP_THROTTLE_MS = 6 * 60 * 60 * 1000;

// True when the price fell by at least 5% (free listings and increases never notify)
export const shouldNotifyPriceDrop = (oldPrice, newPrice) => {
  const before = Number(oldPrice);
  const after = Number(newPrice);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return false;
  if (before <= 0 || after <= 0 || after >= before) return false;
  return (before - after) / before >= PRICE_DROP_MIN_RATIO;
};

/**
 * Push "Price dropped" to everyone who saved the listing (except the seller). Fire and forget.
 */
export async function notifyPriceDrop(listing, oldPrice, newPrice, { now = new Date(), push = sendPushToUser } = {}) {
  try {
    if (!listing || listing.status !== 'active' || !shouldNotifyPriceDrop(oldPrice, newPrice)) return 0;
    const claim = await Listing.updateOne(
      {
        _id: listing._id,
        $or: [
          { priceDropNotifiedAt: null },
          { priceDropNotifiedAt: { $exists: false } },
          { priceDropNotifiedAt: { $lte: new Date(now.getTime() - PRICE_DROP_THROTTLE_MS) } },
        ],
      },
      { $set: { priceDropNotifiedAt: now } }
    );
    if (claim.modifiedCount !== 1) return 0;

    const sellerId = listing.seller?._id || listing.seller;
    const watchers = await User.find({ favorites: listing._id, _id: { $ne: sellerId } })
      .select('_id')
      .limit(1000)
      .lean();
    for (const w of watchers) {
      push(w._id, {
        title: 'Price drop on a saved item',
        body: `Price dropped on ${listing.title}: now ${formatNairaPlain(newPrice)}`,
        url: `/listing/${listing._id}`,
        tag: `price-drop-${listing._id}`,
      })?.catch?.(() => {});
    }
    return watchers.length;
  } catch (err) {
    console.warn('[PriceDrop] notify failed:', err?.message || err);
    return 0;
  }
}

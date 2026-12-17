import mongoose from 'mongoose';
import Listing from '../models/Listing.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One-off, idempotent corrections to live listings, requested by the owner.
 * Each fix only applies while the document still has the wrong values, so restarts are no-ops.
 */
export const LISTING_FIXES = [
  {
    // Boutique clothing (jeans, tops, gowns) posted by mistake as a service in "Barbers & Hair"
    id: '6b212a005641e30b6bd4281f',
    when: { mode: 'service', category: 'Barbers & Hair' },
    set: (now) => ({
      mode: 'new',
      category: 'Fashion & Clothing',
      condition: 'brand-new',
      itemSpecifics: { size: '26 to 36', gender: 'Women' },
      expiresAt: new Date(now.getTime() + 45 * DAY_MS),
      lastActivityAt: now,
    }),
    unset: { serviceType: '', availabilityNotes: '', expiredAt: '', stillAvailablePromptedAt: '' },
  },
  {
    // Published from Bulk post on 17 Dec 2026 (2:53 PM WAT) before batch ids existed.
    // Linking it lets "Edit" open the Bulk editor like every newer bulk item.
    id: '6b23e96b2f6b40bc1cbe14d6',
    when: { seller: '6afe0e8321731cab26fbfa93', bulkBatchId: null },
    set: () => ({ bulkBatchId: 'legacy_6b23e96b2f6b', postedVia: 'bulk' }),
    unset: {},
  },
];

export async function applyListingFixes({ now = new Date() } = {}) {
  let changed = 0;
  for (const fix of LISTING_FIXES) {
    if (!mongoose.isValidObjectId(fix.id)) continue;
    const res = await Listing.updateOne(
      { _id: fix.id, ...fix.when },
      { $set: fix.set(now), ...(Object.keys(fix.unset || {}).length ? { $unset: fix.unset } : {}) }
    );
    if (res.modifiedCount) {
      changed += 1;
      console.log(`[DataFix] Corrected listing ${fix.id}`);
    }
  }
  return changed;
}

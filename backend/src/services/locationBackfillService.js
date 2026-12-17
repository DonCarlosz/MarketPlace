import Listing from '../models/Listing.js';
import { inferStateLga } from '../shared/nigeria.js';

/**
 * Fill state / lga on listings saved before the State + LGA picker existed.
 * Paced, idempotent and non-blocking: a listing whose place cannot be inferred gets state null
 * so it is not scanned again.
 */
export async function backfillListingLocations({ batchSize = 200, maxBatches = 50 } = {}) {
  let updated = 0;
  let inferred = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    const docs = await Listing.find({ state: { $exists: false } })
      .select('_id location.city location.neighborhood')
      .limit(batchSize)
      .lean();
    if (docs.length === 0) break;
    const ops = docs.map((d) => {
      const place = inferStateLga({ city: d.location?.city, neighborhood: d.location?.neighborhood });
      if (place.state) inferred += 1;
      return {
        updateOne: {
          filter: { _id: d._id, state: { $exists: false } },
          update: { $set: { state: place.state || null, lga: place.lga || null } },
        },
      };
    });
    const res = await Listing.bulkWrite(ops, { ordered: false });
    updated += res.modifiedCount || 0;
    if (docs.length < batchSize) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (updated > 0) console.log(`[Location] Backfilled ${updated} listings (${inferred} with a known state)`);
  return { updated, inferred };
}

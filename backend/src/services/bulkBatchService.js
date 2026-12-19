import Listing from '../models/Listing.js';

/**
 * Adds bulkBatchCount to every listing that belongs to a Bulk post batch, so cards can show
 * "Batch · N". By default only active items count (what buyers can actually see).
 * Mutates and returns the same array; listings without a batch are left untouched.
 */
export async function attachBulkBatchCounts(listings, { statuses = ['active'] } = {}) {
  if (!Array.isArray(listings) || listings.length === 0) return listings;
  const bySeller = new Map();
  for (const l of listings) {
    if (l?.bulkBatchId) {
      const rawSeller = l.seller?._id || l.seller;
      if (!rawSeller) continue;
      const sellerKey = String(rawSeller);
      if (!bySeller.has(sellerKey)) {
        bySeller.set(sellerKey, { seller: rawSeller, batches: new Set() });
      }
      bySeller.get(sellerKey).batches.add(l.bulkBatchId);
    }
  }
  if (bySeller.size === 0) return listings;

  const orClauses = [...bySeller.values()].map(({ seller, batches }) => ({
    seller,
    bulkBatchId: { $in: [...batches] },
  }));

  const rows = await Listing.aggregate([
    {
      $match: {
        $or: orClauses,
        ...(statuses ? { status: { $in: statuses } } : {}),
      },
    },
    { $group: { _id: { seller: '$seller', batch: '$bulkBatchId' }, count: { $sum: 1 } } },
  ]).catch(() => []);
  const counts = new Map(rows.map((r) => [`${String(r._id.seller)}|${r._id.batch}`, r.count]));
  for (const l of listings) {
    if (!l?.bulkBatchId) continue;
    const key = `${String(l.seller?._id || l.seller || '')}|${l.bulkBatchId}`;
    l.bulkBatchCount = counts.get(key) || 1;
  }
  return listings;
}

import mongoose from 'mongoose';
import Review from '../models/Review.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Seller reputation computed by a single MongoDB $group aggregation (never loads every review).
 * Mirrors the legacy in-memory rules: missing ratingType falls back to stars, missing sub-scores count as 3.
 */
export async function computeSellerReviewStats(sellerId, now = new Date()) {
  const sellerObjectId = new mongoose.Types.ObjectId(String(sellerId));
  const t = now.getTime();
  const oneMonthAgo = new Date(t - 30 * DAY_MS);
  const sixMonthsAgo = new Date(t - 180 * DAY_MS);
  const twelveMonthsAgo = new Date(t - 365 * DAY_MS);

  const typeExpr = {
    $cond: [
      { $in: ['$ratingType', ['positive', 'neutral', 'negative']] },
      '$ratingType',
      {
        $switch: {
          branches: [
            { case: { $gte: [{ $ifNull: ['$stars', 0] }, 4] }, then: 'positive' },
            { case: { $eq: [{ $ifNull: ['$stars', 0] }, 3] }, then: 'neutral' },
          ],
          default: 'negative',
        },
      },
    ],
  };
  const scoreOr3 = (field) => ({
    $cond: [{ $gt: [{ $ifNull: [field, 0] }, 0] }, field, 3],
  });
  const count = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
  const isType = (type) => ({ $eq: ['$_type', type] });
  const since = (date, type) => count({ $and: [isType(type), { $gte: ['$createdAt', date] }] });

  const [row] = await Review.aggregate([
    { $match: { seller: sellerObjectId } },
    {
      $project: {
        createdAt: 1,
        _type: typeExpr,
        _acc: scoreOr3('$itemAccuracy'),
        _comm: scoreOr3('$communication'),
        _punct: scoreOr3('$punctuality'),
        _stars: '$stars',
      },
    },
    {
      $project: {
        createdAt: 1,
        _type: 1,
        _acc: 1,
        _comm: 1,
        _punct: 1,
        _stars: {
          $cond: [
            { $gte: [{ $ifNull: ['$_stars', 0] }, 1] },
            '$_stars',
            { $switch: { branches: [{ case: isType('negative'), then: 1 }, { case: isType('neutral'), then: 3 }], default: 5 } },
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        positive: count(isType('positive')),
        neutral: count(isType('neutral')),
        negative: count(isType('negative')),
        sumAcc: { $sum: '$_acc' },
        sumComm: { $sum: '$_comm' },
        sumPunct: { $sum: '$_punct' },
        sumStars: { $sum: '$_stars' },
        m1p: since(oneMonthAgo, 'positive'),
        m1u: since(oneMonthAgo, 'neutral'),
        m1n: since(oneMonthAgo, 'negative'),
        m6p: since(sixMonthsAgo, 'positive'),
        m6u: since(sixMonthsAgo, 'neutral'),
        m6n: since(sixMonthsAgo, 'negative'),
        m12p: since(twelveMonthsAgo, 'positive'),
        m12u: since(twelveMonthsAgo, 'neutral'),
        m12n: since(twelveMonthsAgo, 'negative'),
      },
    },
  ]);

  return formatStats(row);
}

export function formatStats(row) {
  const r = row || {};
  const total = r.total || 0;
  const avg = (sum) => (total > 0 ? Number((sum / total).toFixed(1)) : 0);
  return {
    total,
    positive: r.positive || 0,
    neutral: r.neutral || 0,
    negative: r.negative || 0,
    positivePercentage: total > 0 ? Math.round(((r.positive || 0) / total) * 100) : 0,
    averageRating: total > 0 ? Number(((r.sumStars || 0) / total).toFixed(1)) : null,
    detailedRatings: {
      itemAccuracy: avg(r.sumAcc || 0),
      communication: avg(r.sumComm || 0),
      punctuality: avg(r.sumPunct || 0),
    },
    matrix: {
      oneMonth: { positive: r.m1p || 0, neutral: r.m1u || 0, negative: r.m1n || 0 },
      sixMonths: { positive: r.m6p || 0, neutral: r.m6u || 0, negative: r.m6n || 0 },
      twelveMonths: { positive: r.m12p || 0, neutral: r.m12u || 0, negative: r.m12n || 0 },
    },
  };
}

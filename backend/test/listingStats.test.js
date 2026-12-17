import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lagosDayKey,
  sumRecentDailyViews,
  bumpStatus,
  buildFeedSort,
  needsMorePhotosTip,
  BUMP_COOLDOWN_DAYS,
} from '../src/services/listingStatsService.js';

const DAY = 864e5;
const NOW = new Date('2026-12-17T12:00:00Z');

test('day keys follow Nigerian time (UTC+1)', () => {
  assert.equal(lagosDayKey(new Date('2026-12-17T22:59:00Z')), '2026-12-17');
  assert.equal(lagosDayKey(new Date('2026-12-17T23:01:00Z')), '2026-12-18');
});

test('7-day views sum only the last 7 calendar days', () => {
  const rows = [];
  for (let i = 0; i < 14; i += 1) rows.push({ d: lagosDayKey(new Date(NOW.getTime() - i * DAY)), c: i + 1 });
  // today=1 ... 6 days ago=7 => 28
  assert.equal(sumRecentDailyViews(rows, NOW), 28);
  assert.equal(sumRecentDailyViews([], NOW), 0);
  assert.equal(sumRecentDailyViews(undefined, NOW), 0);
  assert.equal(sumRecentDailyViews([{ d: 'bad', c: 5 }, null], NOW), 0);
});

test('weekly bump: blocked before 7 days, eligible after, inactive never', () => {
  const created = new Date(NOW.getTime() - 3 * DAY);
  let s = bumpStatus({ status: 'active', createdAt: created }, NOW);
  assert.equal(s.eligible, false);
  assert.equal(s.nextBumpAt.getTime(), created.getTime() + BUMP_COOLDOWN_DAYS * DAY);

  s = bumpStatus({ status: 'active', createdAt: new Date(NOW.getTime() - 8 * DAY) }, NOW);
  assert.equal(s.eligible, true);

  // A recent bump restarts the cooldown even on an old listing
  s = bumpStatus({ status: 'active', createdAt: new Date(NOW.getTime() - 60 * DAY), bumpedAt: new Date(NOW.getTime() - DAY) }, NOW);
  assert.equal(s.eligible, false);
  assert.equal(s.nextBumpAt.getTime(), NOW.getTime() + 6 * DAY);

  s = bumpStatus({ status: 'sold', createdAt: new Date(NOW.getTime() - 30 * DAY) }, NOW);
  assert.equal(s.eligible, false);
  assert.equal(s.active, false);

  // Exactly 7 days is allowed
  s = bumpStatus({ status: 'active', bumpedAt: new Date(NOW.getTime() - 7 * DAY) }, NOW);
  assert.equal(s.eligible, true);
});

test('default sort puts bumped listings first, other sorts unchanged', () => {
  assert.deepEqual(buildFeedSort('newest'), { bumpedAt: -1, createdAt: -1 });
  assert.deepEqual(buildFeedSort(undefined), { bumpedAt: -1, createdAt: -1 });
  assert.deepEqual(buildFeedSort('oldest'), { createdAt: 1 });
  assert.deepEqual(buildFeedSort('price-low'), { price: 1 });
  assert.deepEqual(buildFeedSort('popular'), { views: -1 });
  const docs = [
    { id: 'old-bumped', createdAt: new Date(NOW - 20 * DAY), bumpedAt: new Date(NOW - DAY) },
    { id: 'new', createdAt: new Date(NOW - 2 * DAY), bumpedAt: new Date(NOW - 2 * DAY) },
    { id: 'older', createdAt: new Date(NOW - 10 * DAY), bumpedAt: new Date(NOW - 10 * DAY) },
  ];
  const sorted = [...docs].sort((a, b) => b.bumpedAt - a.bumpedAt || b.createdAt - a.createdAt).map((d) => d.id);
  assert.deepEqual(sorted, ['old-bumped', 'new', 'older']);
});

test('photo tip only for active listings with under 3 photos and no traction; never a price tip', () => {
  const quiet = { views7d: 4, chats7d: 0 };
  assert.equal(needsMorePhotosTip({ status: 'active', images: [{}] }, quiet), true);
  assert.equal(needsMorePhotosTip({ status: 'active', images: [{}, {}, {}] }, quiet), false);
  assert.equal(needsMorePhotosTip({ status: 'active', images: [] }, { views7d: 4, chats7d: 2 }), false);
  assert.equal(needsMorePhotosTip({ status: 'sold', images: [] }, quiet), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isBroadUnfilteredIntent,
  buildNarrowingFollowUps,
  buildRefinementFollowUps,
  buildBroadNarrowingFallbackReply,
} from '../src/services/aiService.js';

test('isBroadUnfilteredIntent flags unfiltered browse_all and stopword-only searches', () => {
  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'browse_all',
      query: '',
      category: null,
      mode: null,
      city: null,
      maxPrice: null,
      minPrice: null,
      sellerName: null,
      sortBy: 'newest',
    }),
    true
  );

  // "Nigeria" is nationwide, not a real city filter
  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'browse_all',
      query: 'available items on obuy',
      category: null,
      mode: null,
      city: 'Nigeria',
      maxPrice: null,
      minPrice: null,
      sellerName: null,
      sortBy: 'newest',
    }),
    true
  );

  // Empty search with no filters is also broad
  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'search',
      query: 'show me all listings',
      category: null,
      mode: null,
      city: null,
      maxPrice: null,
      minPrice: null,
      sellerName: null,
      sortBy: 'newest',
    }),
    true
  );
});

test('isBroadUnfilteredIntent allows targeted searches with at least one filter and ignores non-search intents', () => {
  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'search',
      query: 'iphone',
      category: null,
      mode: null,
      city: null,
      maxPrice: null,
      minPrice: null,
      sellerName: null,
    }),
    false
  );

  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'browse_all',
      query: '',
      category: 'Electronics',
      mode: null,
      city: null,
      maxPrice: null,
      minPrice: null,
      sellerName: null,
    }),
    false
  );

  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'browse_all',
      query: '',
      category: null,
      mode: null,
      city: 'Benin City',
      maxPrice: null,
      minPrice: null,
      sellerName: null,
    }),
    false
  );

  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'browse_all',
      query: '',
      category: null,
      mode: null,
      city: null,
      maxPrice: 50000,
      minPrice: null,
      sellerName: null,
    }),
    false
  );

  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'browse_all',
      query: '',
      category: null,
      mode: 'service',
      city: null,
      maxPrice: null,
      minPrice: null,
      sellerName: null,
    }),
    false
  );

  assert.equal(
    isBroadUnfilteredIntent({
      intentType: 'platform_qa',
      query: '',
      category: null,
      mode: null,
      city: null,
      maxPrice: null,
      minPrice: null,
      sellerName: null,
    }),
    false
  );
});

test('buildNarrowingFollowUps builds grounded unique chips and handles empty snapshots', () => {
  const chips = buildNarrowingFollowUps(
    {
      totalActive: 1000000,
      countsByMode: { 'second-hand': 600000, new: 300000, service: 100000 },
      topCategories: [
        { name: 'Phones & Tablets', count: 250000 },
        { name: 'Electronics', count: 180000 },
      ],
      topCities: [
        { name: 'Lagos', count: 400000 },
        { name: 'Abuja', count: 200000 },
      ],
    },
    { city: 'Benin City' }
  );

  assert.equal(chips.length, 4);
  assert.ok(chips.some((c) => c.includes('Phones & Tablets')));
  assert.ok(chips.some((c) => c.includes('Electronics')));
  assert.ok(chips.some((c) => c.includes('Benin City')));
  assert.ok(chips.some((c) => /service/i.test(c)));

  const emptyChips = buildNarrowingFollowUps({}, {});
  assert.equal(emptyChips.length, 4);
});

test('buildRefinementFollowUps only proposes missing filter dimensions', () => {
  const chips = buildRefinementFollowUps(
    { query: 'iPhone', city: 'Lagos', maxPrice: null, mode: null },
    { topCities: [{ name: 'Lagos', count: 50 }] },
    { city: 'Lagos' }
  );

  // Should not suggest city since Lagos is already filtered, should suggest budget & mode
  assert.ok(!chips.some((c) => /in Lagos/i.test(c)));
  assert.ok(chips.some((c) => /under ₦100,000/i.test(c)));
  assert.ok(chips.some((c) => /Second-hand iphone/i.test(c)));
});

test('buildBroadNarrowingFallbackReply summarizes scale without em dashes', () => {
  const reply = buildBroadNarrowingFallbackReply({
    totalActive: 1000000,
    topCategories: [{ name: 'Phones & Tablets', count: 250000 }, { name: 'Laptops', count: 120000 }],
    topCities: [{ name: 'Lagos', count: 400000 }, { name: 'Warri', count: 50000 }],
  });

  assert.match(reply, /1,000,000/);
  assert.match(reply, /Phones & Tablets/);
  assert.match(reply, /Lagos/);
  assert.match(reply, /narrow it down/i);
  assert.ok(!/[—–]/.test(reply), 'Reply should not contain em or en dashes');
});

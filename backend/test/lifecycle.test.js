import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LISTING_LIFETIME_DAYS,
  computeExpiresAt,
  lifecycleFieldsForNewListing,
  shouldExpire,
  isExpiredListing,
  needsStillAvailablePrompt,
  legacyExpiryFor,
} from '../src/services/listingLifecycleService.js';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date(Date.UTC(2026, 11, 17, 12));
const ago = (days) => new Date(now.getTime() - days * DAY);

test('goods get a 45 day expiry; services never do', () => {
  assert.equal(LISTING_LIFETIME_DAYS, 45);
  assert.equal(computeExpiresAt('second-hand', now).getTime(), now.getTime() + 45 * DAY);
  assert.equal(computeExpiresAt('new', now).getTime(), now.getTime() + 45 * DAY);
  assert.equal(computeExpiresAt('service', now), null);
  assert.equal(lifecycleFieldsForNewListing('service', now).expiresAt, null);
});

test('only active goods past expiresAt expire', () => {
  assert.equal(shouldExpire({ mode: 'second-hand', status: 'active', expiresAt: ago(1) }, now), true);
  assert.equal(shouldExpire({ mode: 'new', status: 'active', expiresAt: ago(0) }, now), true);
  assert.equal(shouldExpire({ mode: 'second-hand', status: 'active', expiresAt: new Date(now.getTime() + DAY) }, now), false);
  assert.equal(shouldExpire({ mode: 'second-hand', status: 'sold', expiresAt: ago(1) }, now), false);
  // Services are excluded even with a stray expiry date
  assert.equal(shouldExpire({ mode: 'service', status: 'active', expiresAt: ago(100) }, now), false);
});

test('expired = inactive goods with expiredAt', () => {
  assert.equal(isExpiredListing({ mode: 'second-hand', status: 'inactive', expiredAt: now }), true);
  assert.equal(isExpiredListing({ mode: 'second-hand', status: 'inactive', expiredAt: null }), false);
  assert.equal(isExpiredListing({ mode: 'service', status: 'inactive', expiredAt: now }), false);
});

test('"Still available?" after 7 idle days, or 48h with a waiting buyer, second-hand only', () => {
  const base = { mode: 'second-hand', status: 'active', stillAvailablePromptedAt: null };
  assert.equal(needsStillAvailablePrompt({ ...base, lastActivityAt: ago(8) }, { now }), true);
  assert.equal(needsStillAvailablePrompt({ ...base, lastActivityAt: ago(3) }, { now }), false);
  assert.equal(needsStillAvailablePrompt({ ...base, lastActivityAt: ago(3) }, { now, hasUnansweredBuyer: true }), true);
  assert.equal(needsStillAvailablePrompt({ ...base, lastActivityAt: ago(1) }, { now, hasUnansweredBuyer: true }), false);
  assert.equal(needsStillAvailablePrompt({ ...base, lastActivityAt: ago(30), stillAvailablePromptedAt: ago(1) }, { now }), false);
  assert.equal(needsStillAvailablePrompt({ ...base, status: 'sold', lastActivityAt: ago(30) }, { now }), false);
  assert.equal(needsStillAvailablePrompt({ ...base, mode: 'service', lastActivityAt: ago(90) }, { now, hasUnansweredBuyer: true }), false);
  assert.equal(needsStillAvailablePrompt({ ...base, mode: 'new', lastActivityAt: ago(90) }, { now }), false);
});

test('legacy goods get at least 14 days notice before their first expiry', () => {
  assert.equal(legacyExpiryFor({ createdAt: ago(100) }, now).getTime(), now.getTime() + 14 * DAY);
  assert.equal(legacyExpiryFor({ createdAt: ago(5) }, now).getTime(), ago(5).getTime() + 45 * DAY);
});

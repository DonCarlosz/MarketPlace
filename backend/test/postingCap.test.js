import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateNewAccountPostingCap,
  isNewAccount,
  NEW_ACCOUNT_DAILY_LIMIT,
  NEW_ACCOUNT_ACTIVE_LIMIT,
} from '../src/services/listingIntegrityService.js';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 17, 12);
const userAged = (days, extra = {}) => ({ _id: 'u1', role: 'user', createdAt: new Date(now - days * DAY), ...extra });

test('accounts 7+ days old are never restricted', () => {
  const res = evaluateNewAccountPostingCap({ user: userAged(7), recentCount: 50, activeCount: 80, now });
  assert.deepEqual(res, { allowed: true });
  assert.equal(isNewAccount(userAged(30), now), false);
});

test('admins and legacy users without createdAt are not restricted', () => {
  assert.equal(evaluateNewAccountPostingCap({ user: userAged(1, { role: 'admin' }), recentCount: 9, activeCount: 9, now }).allowed, true);
  assert.equal(evaluateNewAccountPostingCap({ user: { _id: 'x', role: 'user' }, recentCount: 9, activeCount: 9, now }).allowed, true);
});

test('new accounts may post up to the daily limit', () => {
  const user = userAged(2);
  assert.equal(evaluateNewAccountPostingCap({ user, recentCount: NEW_ACCOUNT_DAILY_LIMIT - 1, activeCount: 2, now }).allowed, true);
  const blocked = evaluateNewAccountPostingCap({ user, recentCount: NEW_ACCOUNT_DAILY_LIMIT, activeCount: 3, now });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'daily');
  assert.match(blocked.message, /lifts automatically in 5 days/);
});

test('new accounts are capped on active listings', () => {
  const blocked = evaluateNewAccountPostingCap({ user: userAged(6.5), recentCount: 0, activeCount: NEW_ACCOUNT_ACTIVE_LIMIT, now });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'active');
  assert.match(blocked.message, /in 1 day/);
  assert.ok(!blocked.message.includes('\u2014'));
});

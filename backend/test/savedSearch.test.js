import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSavedSearchInput,
  listingMatchesSavedSearch,
  buildSavedSearchUrl,
  MAX_SAVED_SEARCHES,
} from '../src/services/savedSearchService.js';
import { shouldNotifyPriceDrop } from '../src/services/priceDropService.js';

const listing = (extra = {}) => ({
  _id: 'l1',
  status: 'active',
  mode: 'second-hand',
  title: 'iPhone 13 Pro 256GB',
  description: 'Clean UK used phone',
  category: 'Phones & Tablets',
  price: 450000,
  condition: 'good',
  state: 'Lagos',
  lga: 'Ikeja',
  location: { city: 'Lagos', neighborhood: 'Computer Village' },
  itemSpecifics: { brand: 'Apple', storage: '256GB', usedGrade: 'UK-used' },
  ...extra,
});

const saved = (body) => {
  const parsed = normalizeSavedSearchInput(body);
  assert.ok(parsed.ok, parsed.message);
  return parsed.value;
};

test('max 10 saved searches per user', () => {
  assert.equal(MAX_SAVED_SEARCHES, 10);
});

test('an empty saved search is rejected', () => {
  assert.equal(normalizeSavedSearchInput({}).ok, false);
  assert.equal(normalizeSavedSearchInput({ filters: { mode: 'second-hand', category: 'All' } }).ok, false);
});

test('input is canonicalised and the signature ignores case and order', () => {
  const a = saved({ query: ' iPhone ', filters: { mode: 'second-hand', category: 'Phones & Tablets', state: 'lagos state', specs: { storage: '256GB', brand: 'Apple' } } });
  const b = saved({ query: 'iphone', filters: { mode: 'second-hand', category: 'phones & tablets', state: 'Lagos', specs: { brand: 'apple', storage: '256gb' } } });
  assert.equal(a.filters.state, 'Lagos');
  assert.equal(a.signature, b.signature);
  assert.match(a.name, /iPhone/);
});

test('services never keep goods spec or condition filters', () => {
  const s = saved({ query: 'barber', filters: { mode: 'service', condition: 'good', specs: { brand: 'x' } } });
  assert.equal(s.filters.condition, '');
  assert.deepEqual(s.filters.specs, {});
});

test('matching: partial query, category aliases, place, price, specs', () => {
  assert.equal(listingMatchesSavedSearch(listing(), saved({ query: 'ipho' })), true);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ query: 'iphone 256' })), true);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ query: 'samsung' })), false);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ filters: { state: 'Lagos', lga: 'Ikeja' } })), true);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ filters: { state: 'Edo' } })), false);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ filters: { maxPrice: 400000 } })), false);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ filters: { minPrice: 400000, maxPrice: 500000 } })), true);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ filters: { mode: 'second-hand', specs: { brand: 'app', usedGrade: 'UK-used' } } })), true);
  assert.equal(listingMatchesSavedSearch(listing(), saved({ filters: { mode: 'second-hand', specs: { storage: '128GB' } } })), false);
  // Legacy category name on an old listing still matches the canonical filter
  const old = listing({ category: 'Clothing & Shoes', title: 'Nike sneakers', itemSpecifics: {} });
  assert.equal(listingMatchesSavedSearch(old, saved({ filters: { mode: 'second-hand', category: 'Fashion & Clothing' } })), true);
});

test('matching respects mode and only active listings', () => {
  assert.equal(listingMatchesSavedSearch(listing({ mode: 'new' }), saved({ query: 'iphone', filters: { mode: 'second-hand' } })), false);
  assert.equal(listingMatchesSavedSearch(listing({ status: 'sold' }), saved({ query: 'iphone' })), false);
  const svc = listing({ mode: 'service', title: 'Barber home service', category: 'Barbers & Hair', itemSpecifics: {} });
  assert.equal(listingMatchesSavedSearch(svc, saved({ query: 'barber', filters: { mode: 'service', category: 'Barbers & Hair' } })), true);
});

test('deep link re-runs the search on the Market page', () => {
  const s = { _id: 'abc', ...saved({ query: 'iphone', filters: { mode: 'second-hand', state: 'Edo', lga: 'Oredo,Egor', specs: { brand: 'Apple' } } }) };
  const url = buildSavedSearchUrl(s);
  assert.ok(url.startsWith('/market?'));
  const p = new URLSearchParams(url.split('?')[1]);
  assert.equal(p.get('search'), 'iphone');
  assert.equal(p.get('state'), 'Edo');
  assert.equal(p.get('lga'), 'Oredo,Egor');
  assert.equal(p.get('spec_brand'), 'Apple');
  assert.equal(p.get('saved'), 'abc');
});

test('price drop pushes only for drops of 5% or more', () => {
  assert.equal(shouldNotifyPriceDrop(100000, 95000), true);
  assert.equal(shouldNotifyPriceDrop(100000, 96000), false);
  assert.equal(shouldNotifyPriceDrop(100000, 120000), false);
  assert.equal(shouldNotifyPriceDrop(0, 0), false);
  assert.equal(shouldNotifyPriceDrop(100000, 0), false);
  assert.equal(shouldNotifyPriceDrop('abc', 10), false);
});

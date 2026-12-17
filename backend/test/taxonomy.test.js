import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES_BY_MODE,
  SERVICE_CATEGORIES,
  normalizeCategory,
  categoryLabel,
  categoryFilterValues,
  categoryHidesCondition,
  getSpecKeysForCategory,
  getFilterKeysForCategory,
  sanitizeItemSpecifics,
  parseSpecFilters,
  specsMatch,
  buildSpecFilterConditions,
} from '../src/shared/taxonomy.js';
import { buildListingFilters } from '../src/controllers/listingController.js';

const EXPECTED = [
  'Phones & Tablets',
  'Computers & Laptops',
  'Electronics',
  'Vehicles',
  'Vehicle Parts',
  'Property',
  'Fashion & Clothing',
  'Furniture & Home',
  'Babies & Kids',
  'Health & Beauty',
  'Sports & Fitness',
  'Tools & Hardware',
  'Books & Media',
  'Collectibles & Other',
];

test('physical categories match the Nigerian taxonomy', () => {
  assert.deepEqual(CATEGORIES_BY_MODE['second-hand'], EXPECTED);
  for (const name of EXPECTED) assert.ok(CATEGORIES_BY_MODE.new.includes(name));
});

test('service categories are exactly the original list', () => {
  assert.deepEqual(CATEGORIES_BY_MODE.service, [
    'Barbers & Hair',
    'Nail & Lash Techs',
    'Photography & Video',
    'Home Repair & Handyman',
    'Tutors & Lessons',
    'House Cleaning',
    'Auto Detailing & Mechanics',
    'Events & Catering',
    'Personal Trainers',
    'Other',
  ]);
  assert.equal(CATEGORIES_BY_MODE.service, SERVICE_CATEGORIES);
});

test('legacy goods categories map to the new canonical names', () => {
  const cases = {
    Furniture: 'Furniture & Home',
    'Home & Garden': 'Furniture & Home',
    'Home Decor': 'Furniture & Home',
    'Clothing & Shoes': 'Fashion & Clothing',
    'Fashion & Apparel': 'Fashion & Clothing',
    'Sports & Outdoors': 'Sports & Fitness',
    'Fitness & Gear': 'Sports & Fitness',
    Collectibles: 'Collectibles & Other',
    Tools: 'Tools & Hardware',
    'Books & Games': 'Books & Media',
    'Beauty & Personal Care': 'Health & Beauty',
    'Gadgets & Tech': 'Electronics',
    'Home Appliances': 'Electronics',
    'Computers & Tech': 'Computers & Laptops',
    Other: 'Collectibles & Other',
    'Something unknown': 'Collectibles & Other',
  };
  for (const [legacy, canonical] of Object.entries(cases)) {
    assert.equal(normalizeCategory('second-hand', legacy), canonical, legacy);
  }
  assert.equal(normalizeCategory('new', 'Groceries & Snacks'), 'Groceries & Snacks');
  assert.equal(normalizeCategory('second-hand', 'Groceries & Snacks'), 'Collectibles & Other');
  assert.equal(categoryLabel('second-hand', 'Clothing & Shoes'), 'Fashion & Clothing');
});

test('service categories are never normalised or aliased', () => {
  for (const c of ['Barbers & Hair', 'Repairs & Tech', 'Home Services & Trades', 'Other', 'Electronics']) {
    assert.equal(normalizeCategory('service', c), c);
    assert.equal(categoryLabel('service', c), c);
    assert.equal(categoryFilterValues('service', c), null);
    assert.deepEqual(getSpecKeysForCategory('service', c), []);
    assert.deepEqual(getFilterKeysForCategory('service', c), []);
  }
});

test('category filters include legacy names so old listings keep matching', () => {
  const values = categoryFilterValues('second-hand', 'Furniture & Home');
  for (const v of ['Furniture & Home', 'Furniture', 'Home & Garden', 'Home Decor']) assert.ok(values.includes(v));
  assert.ok(categoryFilterValues('second-hand', 'Fashion & Apparel').includes('Clothing & Shoes'));
});

test('per-category spec schemas', () => {
  assert.deepEqual(getSpecKeysForCategory('second-hand', 'Phones & Tablets').slice(0, 5), ['brand', 'model', 'storage', 'ram', 'batteryHealth']);
  assert.ok(getSpecKeysForCategory('second-hand', 'Vehicles').includes('mileage'));
  assert.ok(getSpecKeysForCategory('second-hand', 'Property').includes('bedrooms'));
  assert.equal(categoryHidesCondition('second-hand', 'Property'), true);
  assert.equal(categoryHidesCondition('second-hand', 'Phones & Tablets'), false);
});

test('itemSpecifics sanitising keeps safe keys and snaps select options', () => {
  const clean = sanitizeItemSpecifics({
    brand: '  Apple ',
    storage: '256gb',
    usedGrade: 'uk-used',
    'bad.key': 'x',
    $where: 'x',
    empty: '   ',
    long: 'y'.repeat(500),
  });
  assert.deepEqual(Object.keys(clean).sort(), ['brand', 'long', 'storage', 'usedGrade']);
  assert.equal(clean.brand, 'Apple');
  assert.equal(clean.storage, '256GB');
  assert.equal(clean.usedGrade, 'UK-used');
  assert.equal(clean.long.length, 120);
  assert.deepEqual(sanitizeItemSpecifics(['a']), {});
});

test('spec filters: whitelist, prefix brand, exact selects, legacy storageRam', () => {
  assert.deepEqual(parseSpecFilters({ spec_brand: ' Apple ', spec_model: 'x', spec_evil: 'x', spec_storage: '128GB' }), {
    brand: 'Apple',
    storage: '128GB',
  });
  assert.equal(specsMatch({ brand: 'Apple', storage: '128GB' }, { brand: 'app', storage: '128gb' }), true);
  assert.equal(specsMatch({ brand: 'Samsung' }, { brand: 'app' }), false);
  assert.equal(specsMatch({ storageRam: '256GB / 8GB RAM' }, { storage: '256GB', ram: '8GB' }), true);
  assert.equal(specsMatch({ storageRam: '256GB / 8GB RAM' }, { ram: '6GB' }), false);
  const conds = buildSpecFilterConditions({ brand: 'Apple (UK)', storage: '128GB' });
  assert.equal(conds.length, 2);
  assert.ok(conds[0]['itemSpecifics.brand'].test('Apple (UK) iPhone'));
  assert.ok(!conds[0]['itemSpecifics.brand'].test('Pineapple (UK)'));
  assert.ok(Array.isArray(conds[1].$or));
});

test('feed filters: legacy aliases for goods, exact match and no specs for services', () => {
  const goods = buildListingFilters({ mode: 'second-hand', category: 'Furniture & Home', spec_brand: 'Ikea' });
  assert.ok(Array.isArray(goods.query.category.$in));
  assert.ok(goods.query.category.$in.some((rx) => rx.test('Home & Garden')));
  assert.ok(goods.query.$and?.length === 1);

  const svc = buildListingFilters({ mode: 'service', category: 'Barbers & Hair', spec_brand: 'Ikea' });
  assert.ok(svc.query.category.$regex.test('barbers & hair'));
  assert.ok(!svc.query.category.$regex.test('Barbers & Hair Extra'));
  assert.equal(svc.query.$and, undefined);
});

test('feed filters: state and LGA are canonicalised, unknown values ignored', () => {
  const a = buildListingFilters({ state: 'abuja', lga: 'bwari' });
  assert.equal(a.query.state, 'FCT');
  assert.equal(a.query.lga, 'Bwari');
  const b = buildListingFilters({ state: 'Edo', lga: 'Oredo,Egor' });
  assert.deepEqual(b.query.lga, { $in: ['Oredo', 'Egor'] });
  const c = buildListingFilters({ state: 'Atlantis', lga: 'Nowhere' });
  assert.equal(c.query.state, undefined);
  assert.equal(c.query.lga, undefined);
  assert.equal(c.query.status, 'active');
});

test('feed cache key changes with every new filter', () => {
  const k = (p) => JSON.stringify(buildListingFilters(p).keyParts);
  assert.notEqual(k({ state: 'Lagos' }), k({ state: 'Edo' }));
  assert.notEqual(k({ state: 'Edo', lga: 'Oredo' }), k({ state: 'Edo' }));
  assert.notEqual(k({ spec_brand: 'Apple' }), k({}));
});

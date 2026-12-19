// oBuy category taxonomy and per-category item specs.
// SHARED FILE: an identical copy lives in backend/src/shared and frontend/src/shared.
// Edit both together; a backend test fails if they drift apart.
//
// Physical goods (second-hand and new) share one canonical category list. Older category names
// are kept as aliases, so listings saved before this taxonomy keep matching filters.
// Service categories are deliberately NOT normalised: they pass through exactly as stored.

export const PHYSICAL_MODES = ['second-hand', 'new'];
export const isPhysicalMode = (mode) => mode === 'second-hand' || mode === 'new';

// Spec field definitions. `filter: true` marks fields buyers can filter by on the Market page.
export const SPEC_FIELDS = {
  brand: { label: 'Brand', type: 'text', placeholder: 'e.g. Apple, Samsung, Toyota', filter: true, match: 'prefix' },
  model: { label: 'Model', type: 'text', placeholder: 'e.g. iPhone 13 Pro, Corolla' },
  storage: {
    label: 'Storage',
    type: 'select',
    options: ['16GB', '32GB', '64GB', '128GB', '256GB', '512GB', '1TB', '2TB'],
    filter: true,
  },
  ram: {
    label: 'RAM',
    type: 'select',
    options: ['2GB', '3GB', '4GB', '6GB', '8GB', '12GB', '16GB', '32GB', '64GB'],
    filter: true,
  },
  batteryHealth: { label: 'Battery health', type: 'text', placeholder: 'e.g. 88%' },
  usedGrade: {
    label: 'Grade',
    type: 'select',
    options: ['Brand New', 'UK-used', 'Foreign-used', 'Nigerian-used'],
    filter: true,
  },
  processor: { label: 'Processor', type: 'text', placeholder: 'e.g. Core i5 11th Gen, M1' },
  screenSize: { label: 'Screen size', type: 'text', placeholder: 'e.g. 14 inch' },
  year: { label: 'Year', type: 'text', inputMode: 'numeric', placeholder: 'e.g. 2015' },
  mileage: { label: 'Mileage', type: 'text', placeholder: 'e.g. 85,000 km' },
  transmission: { label: 'Transmission', type: 'select', options: ['Automatic', 'Manual'], filter: true },
  fuel: { label: 'Fuel', type: 'select', options: ['Petrol', 'Diesel', 'Hybrid', 'Electric', 'CNG'], filter: true },
  partType: { label: 'Part', type: 'text', placeholder: 'e.g. Headlamp, Gearbox, Tyre' },
  compatibleWith: { label: 'Fits', type: 'text', placeholder: 'e.g. Toyota Camry 2008 to 2011' },
  listingType: { label: 'Listing type', type: 'select', options: ['For Rent', 'For Sale', 'Shortlet'], filter: true },
  propertyType: {
    label: 'Property type',
    type: 'select',
    options: ['Self-contain', 'Mini flat', 'Flat / Apartment', 'Duplex', 'Bungalow', 'Room in shared apartment', 'Shop / Office', 'Land'],
    filter: true,
  },
  bedrooms: { label: 'Bedrooms', type: 'select', options: ['1', '2', '3', '4', '5+'], filter: true },
  bathrooms: { label: 'Bathrooms', type: 'select', options: ['1', '2', '3', '4', '5+'] },
  furnishing: { label: 'Furnishing', type: 'select', options: ['Furnished', 'Semi-furnished', 'Unfurnished'], filter: true },
  size: { label: 'Size', type: 'text', placeholder: 'e.g. 42, XL, 32 waist' },
  gender: { label: 'For', type: 'select', options: ['Men', 'Women', 'Unisex', 'Boys', 'Girls'], filter: true },
  color: { label: 'Colour', type: 'text', placeholder: 'e.g. Midnight Blue' },
  material: { label: 'Material', type: 'text', placeholder: 'e.g. Solid wood, Leather' },
  ageRange: {
    label: 'Age range',
    type: 'select',
    options: ['0 to 6 months', '6 to 12 months', '1 to 3 years', '3 to 6 years', '6 to 12 years', '12+ years'],
    filter: true,
  },
  powerSource: { label: 'Power', type: 'select', options: ['Electric', 'Cordless / Battery', 'Petrol', 'Manual'], filter: true },
  author: { label: 'Author / Artist', type: 'text', placeholder: 'e.g. Chinua Achebe' },
  format: { label: 'Format', type: 'select', options: ['Paperback', 'Hardcover', 'Textbook', 'Game disc', 'Console', 'Vinyl / CD', 'Other'], filter: true },
  quantity: { label: 'Pack size', type: 'text', placeholder: 'e.g. 1 carton, 50kg bag' },
};

// Canonical physical categories. `specs` drive the create form, `filters` the Market facets.
export const PHYSICAL_CATEGORIES = [
  {
    name: 'Phones & Tablets',
    aliases: ['Phones', 'Mobile Phones', 'Tablets'],
    specs: ['brand', 'model', 'storage', 'ram', 'batteryHealth', 'usedGrade', 'color'],
    filters: ['brand', 'storage', 'ram', 'usedGrade'],
  },
  {
    name: 'Computers & Laptops',
    aliases: ['Computers & Tech', 'Computers', 'Laptops'],
    specs: ['brand', 'model', 'processor', 'ram', 'storage', 'screenSize', 'usedGrade'],
    filters: ['brand', 'ram', 'storage', 'usedGrade'],
  },
  {
    name: 'Electronics',
    aliases: ['Gadgets & Tech', 'Home Appliances', 'Appliances'],
    specs: ['brand', 'model', 'usedGrade', 'color'],
    filters: ['brand', 'usedGrade'],
  },
  {
    name: 'Vehicles',
    aliases: ['Cars', 'Motorcycles'],
    specs: ['brand', 'model', 'year', 'mileage', 'transmission', 'fuel', 'usedGrade', 'color'],
    filters: ['brand', 'transmission', 'fuel', 'usedGrade'],
    specLabels: { brand: 'Make', usedGrade: 'Grade (Tokunbo or local)' },
  },
  {
    name: 'Vehicle Parts',
    aliases: ['Auto Parts', 'Car Parts', 'Spare Parts'],
    specs: ['partType', 'brand', 'compatibleWith', 'usedGrade'],
    filters: ['brand', 'usedGrade'],
    specLabels: { brand: 'Make' },
  },
  {
    name: 'Property',
    aliases: ['Real Estate', 'Property & Rentals', 'Houses & Apartments'],
    specs: ['listingType', 'propertyType', 'bedrooms', 'bathrooms', 'furnishing'],
    filters: ['listingType', 'propertyType', 'bedrooms', 'furnishing'],
    noCondition: true,
  },
  {
    name: 'Fashion & Clothing',
    aliases: ['Clothing & Shoes', 'Fashion & Apparel', 'Fashion', 'Clothing'],
    specs: ['brand', 'size', 'gender', 'color', 'material'],
    filters: ['gender'],
  },
  {
    name: 'Furniture & Home',
    aliases: ['Furniture', 'Home & Garden', 'Home Decor', 'Home & Kitchen'],
    specs: ['material', 'color', 'size'],
    filters: [],
  },
  {
    name: 'Babies & Kids',
    aliases: ['Baby & Kids', 'Kids', 'Toys'],
    specs: ['brand', 'ageRange', 'gender'],
    filters: ['ageRange'],
  },
  {
    name: 'Health & Beauty',
    aliases: ['Beauty & Personal Care', 'Beauty', 'Health'],
    specs: ['brand', 'quantity'],
    filters: ['brand'],
  },
  {
    name: 'Sports & Fitness',
    aliases: ['Sports & Outdoors', 'Fitness & Gear', 'Sports'],
    specs: ['brand', 'size'],
    filters: ['brand'],
  },
  {
    name: 'Tools & Hardware',
    aliases: ['Tools', 'Hardware'],
    specs: ['brand', 'powerSource'],
    filters: ['brand', 'powerSource'],
  },
  {
    name: 'Books & Media',
    aliases: ['Books & Games', 'Books', 'Games', 'Video Games'],
    specs: ['author', 'format'],
    filters: ['format'],
  },
  {
    name: 'Collectibles & Other',
    aliases: ['Collectibles', 'Other'],
    specs: ['brand', 'material'],
    filters: [],
  },
];

// Extra categories that only make sense for brand-new stock
export const NEW_ONLY_CATEGORIES = [
  { name: 'Groceries & Snacks', aliases: ['Groceries', 'Food & Drinks'], specs: ['brand', 'quantity'], filters: ['brand'] },
  { name: 'Handmade & Crafts', aliases: ['Handmade', 'Crafts'], specs: ['material', 'color', 'size'], filters: [] },
];

// Service categories stay exactly as they were. Never aliased, never given goods specs.
export const SERVICE_CATEGORIES = [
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
];

export const CATEGORIES_BY_MODE = {
  'second-hand': PHYSICAL_CATEGORIES.map((c) => c.name),
  new: [...PHYSICAL_CATEGORIES.filter((c) => c.name !== 'Collectibles & Other').map((c) => c.name), ...NEW_ONLY_CATEGORIES.map((c) => c.name), 'Collectibles & Other'],
  service: SERVICE_CATEGORIES,
};

const keyOf = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

const CATEGORY_DEFS = [...PHYSICAL_CATEGORIES, ...NEW_ONLY_CATEGORIES];
const DEF_BY_KEY = new Map();
for (const def of CATEGORY_DEFS) {
  DEF_BY_KEY.set(keyOf(def.name), def);
  for (const alias of def.aliases) DEF_BY_KEY.set(keyOf(alias), def);
}

// Canonical category definition for a physical listing, or null (unknown or service)
export const getCategoryDef = (mode, category) => {
  if (mode === 'service') return null;
  const def = DEF_BY_KEY.get(keyOf(category));
  if (!def) return null;
  if (mode === 'second-hand' && NEW_ONLY_CATEGORIES.includes(def)) return null;
  return def;
};

/**
 * Normalise a category for display or storage.
 * Physical modes map legacy names to the canonical name (unknown names fall back to "Collectibles & Other").
 * Service mode returns the input untouched.
 */
export const normalizeCategory = (mode, category) => {
  if (mode === 'service') return typeof category === 'string' ? category : '';
  const raw = typeof category === 'string' ? category.trim() : '';
  if (!raw) return 'Collectibles & Other';
  const def = DEF_BY_KEY.get(keyOf(raw));
  if (!def) return 'Collectibles & Other';
  if (mode === 'second-hand' && NEW_ONLY_CATEGORIES.includes(def)) return 'Collectibles & Other';
  return def.name;
};

// Display label: canonical name for goods, untouched for services and unknown modes
export const categoryLabel = (mode, category) => {
  if (!isPhysicalMode(mode)) return category || '';
  const def = DEF_BY_KEY.get(keyOf(category));
  return def ? def.name : category || '';
};

/**
 * Every stored category value that should match a filter for `category`.
 * Returns null when the filter should fall back to an exact case-insensitive match
 * (service mode, or a category we do not know).
 */
export const categoryFilterValues = (mode, category) => {
  if (mode === 'service') return null;
  const def = DEF_BY_KEY.get(keyOf(category));
  if (!def) return null;
  return [def.name, ...def.aliases];
};

export const getSpecKeysForCategory = (mode, category) => getCategoryDef(mode, category)?.specs || [];
export const getFilterKeysForCategory = (mode, category) => getCategoryDef(mode, category)?.filters || [];
export const categoryHidesCondition = (mode, category) => Boolean(getCategoryDef(mode, category)?.noCondition);

export const getSpecLabel = (key, mode, category) => {
  const def = getCategoryDef(mode, category);
  return def?.specLabels?.[key] || SPEC_FIELDS[key]?.label || humanizeSpecKey(key);
};

// Keys used by the original generic form, kept so older listings still render nicely
const LEGACY_SPEC_LABELS = {
  storageram: 'Storage / RAM',
  yearmileage: 'Year / Mileage',
  materialsize: 'Material / Size',
  servicescope: 'Service format',
};

export const humanizeSpecKey = (key) => {
  const raw = String(key || '');
  const lower = raw.toLowerCase();
  const legacy = Object.hasOwn(LEGACY_SPEC_LABELS, lower) ? LEGACY_SPEC_LABELS[lower] : null;
  if (legacy) return legacy;
  const spaced = raw.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase() : '';
};

// Every spec key that may be used as a filter (for request whitelisting)
export const FILTERABLE_SPEC_KEYS = Object.keys(SPEC_FIELDS).filter((k) => SPEC_FIELDS[k].filter);

/**
 * Clean an itemSpecifics object coming from a client.
 * Keeps at most 16 short string values, trims them, drops empty values and unsafe keys,
 * and snaps select fields to their canonical option spelling when it matches case-insensitively.
 */
export const sanitizeItemSpecifics = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(input)) {
    if (count >= 16) break;
    const key = String(rawKey || '').trim();
    if (!key || key.length > 40 || !/^[A-Za-z][A-Za-z0-9 _-]*$/.test(key)) continue;
    if (rawValue === null || rawValue === undefined) continue;
    let value = String(rawValue).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!value) continue;
    const field = SPEC_FIELDS[key];
    if (field?.type === 'select') {
      const hit = field.options.find((o) => o.toLowerCase() === value.toLowerCase());
      if (hit) value = hit;
    }
    out[key] = value;
    count += 1;
  }
  return out;
};

/**
 * Read spec filters from a flat query object (keys like "spec_brand").
 * Only whitelisted filterable keys are kept; values are trimmed and capped.
 */
export const parseSpecFilters = (query = {}) => {
  const specs = {};
  for (const key of FILTERABLE_SPEC_KEYS) {
    const raw = query[`spec_${key}`];
    if (typeof raw !== 'string') continue;
    const value = raw.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (value) specs[key] = value;
  }
  return specs;
};

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// True when one listing's specs satisfy the given spec filters (used for saved-search matching and tests)
export const specsMatch = (itemSpecifics, specFilters) => {
  const entries = Object.entries(specFilters || {});
  if (entries.length === 0) return true;
  const specs =
    itemSpecifics instanceof Map ? Object.fromEntries(itemSpecifics) : itemSpecifics && typeof itemSpecifics === 'object' ? itemSpecifics : {};
  return entries.every(([key, wanted]) => {
    const field = SPEC_FIELDS[key];
    const value = String(specs[key] ?? '').trim();
    const w = String(wanted).trim().toLowerCase();
    if (value) {
      if (field?.match === 'prefix') return value.toLowerCase().startsWith(w);
      return value.toLowerCase() === w;
    }
    // Listings made with the old combined "storageRam" field still match storage and RAM filters
    if ((key === 'storage' || key === 'ram') && specs.storageRam) {
      const num = w.replace(/[^0-9a-z]/g, '');
      return new RegExp(`\\b${escapeRegex(num.replace(/(gb|tb)$/, ''))}\\s?${escapeRegex((num.match(/(gb|tb)$/) || [''])[0])}\\b`, 'i').test(
        String(specs.storageRam)
      );
    }
    return false;
  });
};

/**
 * Build MongoDB conditions for spec filters. Returns an array to push into $and.
 * Prefix match for free-text fields (brand), exact case-insensitive match for select fields.
 */
export const buildSpecFilterConditions = (specFilters) => {
  const conditions = [];
  for (const [key, wanted] of Object.entries(specFilters || {})) {
    const field = SPEC_FIELDS[key];
    if (!field || !field.filter) continue;
    const safe = escapeRegex(String(wanted).trim());
    const pattern = field.match === 'prefix' ? new RegExp(`^${safe}`, 'i') : new RegExp(`^${safe}$`, 'i');
    const condition = { [`itemSpecifics.${key}`]: pattern };
    if (key === 'storage' || key === 'ram') {
      const num = String(wanted).toLowerCase().replace(/[^0-9a-z]/g, '');
      const unit = (num.match(/(gb|tb)$/) || [''])[0];
      const digits = num.replace(/(gb|tb)$/, '');
      const legacy = new RegExp(`\\b${escapeRegex(digits)}\\s?${escapeRegex(unit)}\\b`, 'i');
      conditions.push({ $or: [condition, { 'itemSpecifics.storageRam': legacy }] });
    } else {
      conditions.push(condition);
    }
  }
  return conditions;
};

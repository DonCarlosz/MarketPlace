// Distance filter helpers shared by the Market feed and saved searches.
// "Anywhere" (no radius) is the default: listings are never geo filtered unless a radius is set.

export const MIN_RADIUS_KM = 1;
export const MAX_RADIUS_KM = 1000;

const ANYWHERE_VALUES = new Set(['', 'all', 'any', 'anywhere', 'null', 'undefined']);

/** Parse a radius from a query or body. Returns a km number (1 to 1000, one decimal) or null for Anywhere. */
export const parseRadiusKm = (raw) => {
  if (raw === undefined || raw === null || typeof raw === 'boolean' || Array.isArray(raw)) return null;
  if (typeof raw === 'string' && ANYWHERE_VALUES.has(raw.trim().toLowerCase())) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  const clamped = Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, n));
  return Math.round(clamped * 10) / 10;
};

/** Validate a latitude / longitude pair. Returns GeoJSON order [lng, lat] or null. */
export const parseLngLat = (lng, lat) => {
  if (
    lng === undefined ||
    lat === undefined ||
    lng === null ||
    lat === null ||
    typeof lng === 'boolean' ||
    typeof lat === 'boolean' ||
    Array.isArray(lng) ||
    Array.isArray(lat)
  ) {
    return null;
  }
  if ((typeof lng === 'string' && !lng.trim()) || (typeof lat === 'string' && !lat.trim())) {
    return null;
  }
  const x = Number(lng);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < -180 || x > 180 || y < -90 || y > 90) return null;
  if (x === 0 && y === 0) return null;
  return [x, y];
};

/** Round coordinates to about 100 m so stored anchors never pin a user's exact spot. */
export const roundLngLat = (coords) =>
  Array.isArray(coords) && coords.length === 2 ? coords.map((c) => Math.round(Number(c) * 1000) / 1000) : null;

/** Great circle distance in km between two [lng, lat] points. */
export const haversineKm = (a, b) => {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** Mongo filter for listings within radiusKm of center ([lng, lat]). */
export const buildRadiusQuery = (center, radiusKm) => ({
  $geoWithin: { $centerSphere: [center, radiusKm / 6378.1] },
});

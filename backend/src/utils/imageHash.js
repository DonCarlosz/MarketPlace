import sharp from 'sharp';

/**
 * Perceptual image fingerprinting (dHash) for duplicate / reused photo detection.
 *
 * dHash: shrink to 9x8 grayscale, compare each pixel with its right neighbour
 * (8 comparisons x 8 rows = 64 bits). The result survives resizing, re-saving,
 * WhatsApp compression and small crops, so near-identical photos land within a
 * few bits of each other.
 */

export const HASH_HEX_LENGTH = 16;
export const DUPLICATE_HAMMING_THRESHOLD = 6;

// Pigeonhole banding: split 64 bits into 7 bands. Two hashes within 6 bits of each
// other must share at least one identical band, so an indexed `$in` lookup on bands
// finds every near-duplicate candidate without scanning the collection.
const BAND_WIDTHS = [10, 9, 9, 9, 9, 9, 9];

const HEX_RE = /^[0-9a-f]{16}$/;

export const isValidImageHash = (hash) => typeof hash === 'string' && HEX_RE.test(hash);

/** Compute a 64-bit dHash (16 hex chars) from an image buffer. */
export const computeDHash = async (input) => {
  const { data, info } = await sharp(input, { failOn: 'none', limitInputPixels: 50_000_000 })
    .rotate()
    .flatten({ background: '#ffffff' })
    .grayscale()
    .resize(9, 8, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels || 1;
  let bits = 0n;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const left = data[(row * 9 + col) * channels];
      const right = data[(row * 9 + col + 1) * channels];
      bits = (bits << 1n) | (left < right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(HASH_HEX_LENGTH, '0');
};

/** Number of differing bits between two 16-char hex hashes (Infinity when invalid). */
export const hammingDistance = (a, b) => {
  if (!isValidImageHash(a) || !isValidImageHash(b)) return Infinity;
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (x) {
    x &= x - 1n;
    count += 1;
  }
  return count;
};

export const isNearDuplicateHash = (a, b, threshold = DUPLICATE_HAMMING_THRESHOLD) =>
  hammingDistance(a, b) <= threshold;

/**
 * Flat or near-blank images (solid colour, plain white background) produce
 * almost-zero hashes that would "match" any other blank image. Skip them.
 */
export const isInformativeHash = (hash) => {
  if (!isValidImageHash(hash)) return false;
  let x = BigInt(`0x${hash}`);
  let ones = 0;
  while (x) {
    x &= x - 1n;
    ones += 1;
  }
  return ones >= 4 && ones <= 60;
};

/** Band keys for indexed candidate lookup, e.g. ["0:1f3", "1:0a2", ...]. */
export const computeHashBands = (hash) => {
  if (!isValidImageHash(hash)) return [];
  const value = BigInt(`0x${hash}`);
  const bands = [];
  let shift = 64;
  BAND_WIDTHS.forEach((width, idx) => {
    shift -= width;
    const mask = (1n << BigInt(width)) - 1n;
    const band = (value >> BigInt(shift)) & mask;
    bands.push(`${idx}:${band.toString(16)}`);
  });
  return bands;
};

export const computeBandsForHashes = (hashes = []) =>
  Array.from(new Set(hashes.filter(isInformativeHash).flatMap(computeHashBands)));

/** True if any hash in `candidate` is a near duplicate of any hash in `reference`. */
export const hashListsOverlap = (reference = [], candidate = [], threshold = DUPLICATE_HAMMING_THRESHOLD) => {
  for (const a of reference) {
    if (!isInformativeHash(a)) continue;
    for (const b of candidate) {
      if (isInformativeHash(b) && hammingDistance(a, b) <= threshold) return true;
    }
  }
  return false;
};

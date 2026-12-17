import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  computeDHash,
  hammingDistance,
  isNearDuplicateHash,
  computeHashBands,
  computeBandsForHashes,
  hashListsOverlap,
  isInformativeHash,
  DUPLICATE_HAMMING_THRESHOLD,
} from '../src/utils/imageHash.js';

const svgScene = (variant = 'a') => {
  const shapes =
    variant === 'a'
      ? `<rect x="80" y="60" width="300" height="420" rx="40" fill="#1f2937"/>
         <circle cx="230" cy="140" r="40" fill="#f97316"/>
         <rect x="460" y="200" width="260" height="120" fill="#0ea5e9"/>
         <polygon points="500,520 760,380 760,560" fill="#22c55e"/>`
      : `<circle cx="600" cy="300" r="220" fill="#7c3aed"/>
         <rect x="40" y="380" width="380" height="160" fill="#facc15"/>
         <polygon points="60,40 360,60 200,300" fill="#ef4444"/>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${variant === 'a' ? '#fde68a' : '#cbd5e1'}"/>
      <stop offset="1" stop-color="${variant === 'a' ? '#fb7185' : '#0f172a'}"/></linearGradient></defs>
    <rect width="800" height="600" fill="url(#g)"/>${shapes}</svg>`);
};

const render = (svg) => sharp(svg).png().toBuffer();

test('dHash is a stable 16-char hex fingerprint', async () => {
  const img = await render(svgScene('a'));
  const h1 = await computeDHash(img);
  const h2 = await computeDHash(img);
  assert.match(h1, /^[0-9a-f]{16}$/);
  assert.equal(h1, h2);
  assert.equal(hammingDistance(h1, h2), 0);
});

test('resized, recompressed and slightly cropped copies stay within threshold', async () => {
  const original = await render(svgScene('a'));
  const base = await computeDHash(original);

  const whatsapp = await sharp(original).resize(480).jpeg({ quality: 35 }).toBuffer();
  const webp = await sharp(original).resize(1200).webp({ quality: 50 }).toBuffer();
  const cropped = await sharp(original).extract({ left: 12, top: 10, width: 776, height: 580 }).jpeg({ quality: 70 }).toBuffer();

  for (const [label, buf] of [['whatsapp jpeg', whatsapp], ['upscaled webp', webp], ['2% crop', cropped]]) {
    const h = await computeDHash(buf);
    const d = hammingDistance(base, h);
    assert.ok(d <= DUPLICATE_HAMMING_THRESHOLD, `${label} distance ${d} exceeds threshold`);
    assert.ok(isNearDuplicateHash(base, h));
  }
});

test('different images are far apart', async () => {
  const a = await computeDHash(await render(svgScene('a')));
  const b = await computeDHash(await render(svgScene('b')));
  assert.ok(hammingDistance(a, b) > DUPLICATE_HAMMING_THRESHOLD * 2, `distance only ${hammingDistance(a, b)}`);
  assert.equal(isNearDuplicateHash(a, b), false);
});

test('hamming distance basics and invalid input', () => {
  assert.equal(hammingDistance('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(hammingDistance('00000000000000ff', '000000000000000f'), 4);
  assert.equal(hammingDistance('nothex', '0000000000000000'), Infinity);
});

test('blank images are ignored as non-informative', async () => {
  const blank = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const h = await computeDHash(blank);
  assert.equal(isInformativeHash(h), false);
  assert.equal(hashListsOverlap([h], [h]), false);
});

test('pigeonhole bands: any hash within 6 bits shares at least one band', () => {
  const base = 0x9f3c5a7e12d4b680n;
  const toHex = (v) => v.toString(16).padStart(16, '0');
  const baseBands = new Set(computeHashBands(toHex(base)));
  assert.equal(baseBands.size, 7);
  for (let trial = 0; trial < 2000; trial += 1) {
    let v = base;
    const flips = new Set();
    while (flips.size < 6) flips.add(Math.floor(Math.random() * 64));
    flips.forEach((bit) => {
      v ^= 1n << BigInt(bit);
    });
    const shared = computeHashBands(toHex(v)).some((b) => baseBands.has(b));
    assert.ok(shared, `no shared band after flipping bits ${[...flips]}`);
  }
  assert.equal(computeBandsForHashes(['0000000000000000']).length, 0);
});

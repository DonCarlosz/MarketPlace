// Client-side WhatsApp Status card (1080x1920) for a listing, drawn on a canvas.
// No server work and no external services: the card is generated on the device.
import { resolveMediaUrl, optimizeImageUrl } from '../services/api';
import { formatPrice } from './format';
import { SITE_URL, buildListingShareText } from './seo';
import { categoryLabel } from '../shared/taxonomy';

const W = 1080;
const H = 1920;
const FONT = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const COLORS = {
  bg: '#0B1220',
  panel: '#111A2E',
  emerald: '#10B981',
  emeraldSoft: 'rgba(16, 185, 129, 0.16)',
  white: '#FFFFFF',
  slate300: '#CBD5E1',
  slate400: '#94A3B8',
  slate500: '#64748B',
};

const CONDITION_LABELS = {
  'brand-new': 'Brand New',
  'like-new': 'Like New',
  good: 'Used, Good',
  fair: 'Used, Fair',
  'for-parts': 'For Parts',
};

export const listingShareUrl = (listing) => `${SITE_URL}/listing/${listing?._id || ''}`;

export const buildWhatsAppShareUrl = (listing) => {
  const text = `${buildListingShareText(listing)}\n${listingShareUrl(listing)}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
};

// Pill text: Nigerian grade (UK-used, Tokunbo...) first, then condition, then mode
export const cardBadgeFor = (listing) => {
  if (!listing) return '';
  if (listing.mode === 'service') return 'Service';
  const specs = listing.itemSpecifics || {};
  const grade = typeof specs.get === 'function' ? specs.get('usedGrade') : specs.usedGrade;
  if (grade) return String(grade);
  if (listing.condition && CONDITION_LABELS[listing.condition]) return CONDITION_LABELS[listing.condition];
  return listing.mode === 'new' ? 'Brand New' : 'Second-hand';
};

export const cardLocationFor = (listing) => {
  const parts = [];
  const push = (v) => {
    const t = String(v || '').trim();
    if (t && !parts.some((p) => p.toLowerCase() === t.toLowerCase())) parts.push(t);
  };
  push(listing?.location?.neighborhood);
  push(listing?.location?.city);
  if (listing?.lga) push(listing.lga);
  if (listing?.state) push(listing.state === 'FCT' ? 'Abuja' : listing.state);
  return parts.slice(0, 3).join(', ') || 'Nigeria';
};

const loadImage = (src, withCors = true) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    if (withCors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed'));
    img.src = src;
  });

// Try a CORS-clean image first, then a fetched blob. Returns null when neither works,
// so a tainted canvas can never break the export.
const loadPhoto = async (listing) => {
  const raw = listing?.images?.[0]?.url;
  if (!raw) return null;
  const url = optimizeImageUrl(resolveMediaUrl(raw), 1080);
  try {
    return await loadImage(url, true);
  } catch {
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) return null;
      const blobUrl = URL.createObjectURL(await res.blob());
      try {
        return await loadImage(blobUrl, false);
      } finally {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
      }
    } catch {
      return null;
    }
  }
};

const roundRect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

const truncateToFit = (ctx, value, maxWidth) => {
  if (ctx.measureText(value).width <= maxWidth) return value;
  let trimmed = value;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}...`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed.trimEnd()}...`;
};

const wrapLines = (ctx, text, maxWidth, maxLines) => {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let line = '';
  let overflowed = false;

  for (let i = 0; i < words.length; i += 1) {
    let word = words[i];
    if (ctx.measureText(word).width > maxWidth) {
      word = truncateToFit(ctx, word, maxWidth);
      overflowed = true;
    }
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
      continue;
    }
    if (line) {
      lines.push(line);
      if (lines.length === maxLines) {
        overflowed = true;
        line = '';
        break;
      }
    }
    line = word;
  }

  if (line) {
    if (lines.length < maxLines) {
      lines.push(line);
    } else {
      overflowed = true;
    }
  }

  if (overflowed && lines.length) {
    const last = lines[lines.length - 1];
    if (!last.endsWith('...')) {
      lines[lines.length - 1] = truncateToFit(ctx, `${last}...`, maxWidth);
    }
  }
  return lines;
};

const fitText = (ctx, text, maxWidth, startSize, minSize, weight) => {
  let size = startSize;
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 4;
    ctx.font = `${weight} ${size}px ${FONT}`;
  }
  return size;
};

const drawCover = (ctx, img, x, y, w, h) => {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
};

const ensureFonts = async () => {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load(`800 64px ${FONT}`),
        document.fonts.load(`600 48px ${FONT}`),
      ]),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  } catch {
    // System fonts are fine
  }
};

/** Draw the Status card and resolve with a JPEG Blob. */
export async function createStatusCardBlob(listing) {
  await ensureFonts();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Background with a soft emerald glow
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 420, 60, W / 2, 420, 900);
  glow.addColorStop(0, 'rgba(16, 185, 129, 0.20)');
  glow.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Thin emerald frame
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
  roundRect(ctx, 40, 40, W - 80, H - 80, 48);
  ctx.stroke();

  // Header: wordmark and badge
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = COLORS.white;
  ctx.font = `800 64px ${FONT}`;
  ctx.fillText('oBuy', 96, 168);
  ctx.fillStyle = COLORS.emerald;
  ctx.beginPath();
  ctx.arc(96 + ctx.measureText('oBuy').width + 16, 156, 9, 0, Math.PI * 2);
  ctx.fill();

  const badge = cardBadgeFor(listing).slice(0, 24);
  if (badge) {
    ctx.font = `700 34px ${FONT}`;
    const bw = ctx.measureText(badge).width + 56;
    const bx = W - 96 - bw;
    ctx.fillStyle = COLORS.emeraldSoft;
    roundRect(ctx, bx, 112, bw, 66, 33);
    ctx.fill();
    ctx.fillStyle = COLORS.emerald;
    ctx.fillText(badge, bx + 28, 157);
  }

  // Photo
  const px = 96;
  const py = 232;
  const pw = W - 192;
  const ph = 888;
  ctx.save();
  roundRect(ctx, px, py, pw, ph, 40);
  ctx.clip();
  const photo = await loadPhoto(listing);
  if (photo) {
    drawCover(ctx, photo, px, py, pw, ph);
  } else {
    const ph1 = ctx.createLinearGradient(px, py, px + pw, py + ph);
    ph1.addColorStop(0, '#16233D');
    ph1.addColorStop(1, '#0E1A2F');
    ctx.fillStyle = ph1;
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.font = `800 220px ${FONT}`;
    const initial = (categoryLabel(listing?.mode, listing?.category) || listing?.title || 'o').charAt(0).toUpperCase();
    const iw = ctx.measureText(initial).width;
    ctx.fillText(initial, px + (pw - iw) / 2, py + ph / 2 + 80);
  }
  ctx.restore();

  // Title (up to 2 lines)
  let y = py + ph + 104;
  ctx.fillStyle = COLORS.white;
  ctx.font = `700 56px ${FONT}`;
  const titleLines = wrapLines(ctx, listing?.title || 'Listing on oBuy', W - 192, 2);
  for (const line of titleLines) {
    ctx.fillText(line, 96, y);
    y += 72;
  }

  // Price
  y += 44;
  const priceText = formatPrice(listing?.price, listing?.priceType);
  const priceSize = fitText(ctx, priceText, W - 192, 128, 72, 800);
  ctx.fillStyle = COLORS.white;
  ctx.font = `800 ${priceSize}px ${FONT}`;
  ctx.fillText(priceText, 96, y + priceSize * 0.35);
  y += priceSize * 0.35 + 30;
  ctx.fillStyle = COLORS.emerald;
  roundRect(ctx, 96, y, 120, 8, 4);
  ctx.fill();

  // Location
  y += 92;
  const place = cardLocationFor(listing);
  ctx.fillStyle = COLORS.emerald;
  ctx.beginPath();
  ctx.arc(110, y - 14, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = COLORS.slate300;
  fitText(ctx, place, W - 240, 42, 30, 600);
  ctx.fillText(place, 140, y);

  // Footer: safety line + link
  const fy = H - 236;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, fy);
  ctx.lineTo(W - 96, fy);
  ctx.stroke();
  ctx.fillStyle = COLORS.slate400;
  ctx.font = `600 32px ${FONT}`;
  ctx.fillText('Inspect before you pay. Chat safely on oBuy.', 96, fy + 70);
  const link = listingShareUrl(listing).replace(/^https?:\/\//, '');
  ctx.fillStyle = COLORS.emerald;
  fitText(ctx, link, W - 192, 36, 24, 700);
  ctx.fillText(link, 96, fy + 130);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not create image'))), 'image/jpeg', 0.92);
  });
}

const safeFileName = (title) =>
  `obuy-${String(title || 'listing')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'listing'}.jpg`;

/**
 * Share the card as an image file when the device supports it (WhatsApp Status picks it up),
 * otherwise download it. Resolves to 'shared', 'downloaded' or 'cancelled'.
 */
export async function shareOrDownloadStatusCard(listing) {
  const blob = await createStatusCardBlob(listing);
  const fileName = safeFileName(listing?.title);
  const file = typeof File !== 'undefined' ? new File([blob], fileName, { type: 'image/jpeg' }) : null;

  if (file && navigator.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({
        files: [file],
        title: listing?.title || 'oBuy listing',
        text: `${buildListingShareText(listing)}\n${listingShareUrl(listing)}`,
      });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      // Fall through to a download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}

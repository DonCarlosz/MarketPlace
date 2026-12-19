import express from 'express';
import Media from '../models/Media.js';

const router = express.Router();

const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

// Bounded in-memory LRU cache (16 MB cap, max 80 entries) so hot thumbnails & voice notes serve in <2ms without re-hitting MongoDB Atlas
const MAX_MEDIA_CACHE_BYTES = 16 * 1024 * 1024;
const MAX_MEDIA_CACHE_ITEMS = 80;
const mediaMemoryCache = new Map();
let mediaCacheBytes = 0;

function getCachedMedia(filename) {
  const entry = mediaMemoryCache.get(filename);
  if (!entry) return null;
  mediaMemoryCache.delete(filename);
  mediaMemoryCache.set(filename, entry);
  return entry;
}

function setCachedMedia(filename, entry) {
  const size = entry?.buffer?.length || 0;
  // Don't cache giant single blobs (> 3 MB) in RAM
  if (size <= 0 || size > 3 * 1024 * 1024) return;

  if (mediaMemoryCache.has(filename)) {
    const prev = mediaMemoryCache.get(filename);
    mediaCacheBytes -= prev?.buffer?.length || 0;
    mediaMemoryCache.delete(filename);
  }

  while (
    (mediaCacheBytes + size > MAX_MEDIA_CACHE_BYTES || mediaMemoryCache.size >= MAX_MEDIA_CACHE_ITEMS) &&
    mediaMemoryCache.size > 0
  ) {
    const oldestKey = mediaMemoryCache.keys().next().value;
    const oldest = mediaMemoryCache.get(oldestKey);
    mediaCacheBytes -= oldest?.buffer?.length || 0;
    mediaMemoryCache.delete(oldestKey);
  }

  mediaMemoryCache.set(filename, entry);
  mediaCacheBytes += size;
}

export function evictCachedMedia(filename) {
  if (!filename || !mediaMemoryCache.has(filename)) return;
  const prev = mediaMemoryCache.get(filename);
  mediaCacheBytes -= prev?.buffer?.length || 0;
  mediaMemoryCache.delete(filename);
}

/**
 * Parse a single HTTP `Range: bytes=start-end` header per RFC 9110.
 * Returns `{ start, end }`, `'invalid'` (respond 416), or `null` (ignore unrecognized unit).
 */
export function parseByteRange(rangeHeader, totalLength) {
  if (typeof rangeHeader !== 'string') return null;
  const trimmed = rangeHeader.trim();
  if (!trimmed.startsWith('bytes=')) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(trimmed);
  if (!match) return 'invalid';

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';
  if (!Number.isInteger(totalLength) || totalLength <= 0) return 'invalid';

  let start;
  let end;
  if (!rawStart && rawEnd) {
    // Suffix byte range: last N bytes (`bytes=-N`)
    const suffixLength = parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return 'invalid';
    start = Math.max(0, totalLength - suffixLength);
    end = totalLength - 1;
  } else {
    start = parseInt(rawStart, 10);
    end = rawEnd ? Math.min(parseInt(rawEnd, 10), totalLength - 1) : totalLength - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalLength || start > end) {
    return 'invalid';
  }
  return { start, end };
}

// @route   HEAD /api/media/:filename
// @desc    Lightweight metadata probe (required by iOS Safari <audio> pre-playback Range negotiation)
router.head('/:filename', async (req, res, next) => {
  try {
    const { filename } = req.params;
    if (!filename || !SAFE_FILENAME_RE.test(filename) || filename.includes('..')) {
      return res.status(400).end();
    }

    const cached = getCachedMedia(filename);
    if (cached) {
      res.set({
        'Content-Type': cached.contentType,
        'Content-Length': cached.buffer.length,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Content-Type-Options': 'nosniff',
        ETag: cached.etag,
      });
      return res.status(200).end();
    }

    const meta = await Media.findOne({ filename }).select('_id contentType size').lean();
    if (!meta) return res.status(404).end();

    res.set({
      'Content-Type': meta.contentType || 'application/octet-stream',
      ...(meta.size ? { 'Content-Length': meta.size } : {}),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"${meta._id.toString()}"`,
    });
    return res.status(200).end();
  } catch (err) {
    next(err);
  }
});

// @route   GET /api/media/:filename
// @desc    Serve persistent uploaded images and voice notes stored in MongoDB Atlas (supports HTTP Range for audio playback)
router.get('/:filename', async (req, res, next) => {
  try {
    const { filename } = req.params;
    if (!filename || !SAFE_FILENAME_RE.test(filename) || filename.includes('..')) {
      return res.status(400).json({ success: false, message: 'Invalid media filename.' });
    }

    let entry = getCachedMedia(filename);

    if (!entry) {
      const media = await Media.findOne({ filename }).lean();
      if (!media || !media.data) {
        return res.status(404).json({ success: false, message: 'Media file not found.' });
      }
      const buffer = Buffer.isBuffer(media.data)
        ? media.data
        : Buffer.from(media.data.buffer || media.data);
      entry = {
        etag: `"${media._id.toString()}"`,
        contentType: media.contentType || 'application/octet-stream',
        buffer,
      };
      setCachedMedia(filename, entry);
    }

    const { etag, contentType, buffer } = entry;
    if (req.headers['if-none-match'] === etag && !req.headers.range) {
      return res.status(304).end();
    }

    const totalLength = buffer.length;

    // Support HTTP Range requests (required for HTML5 <audio> playback & seeking on iOS Safari and Chrome)
    const range = req.headers.range;
    if (range) {
      const parsed = parseByteRange(range, totalLength);
      if (parsed === 'invalid') {
        res.set('Content-Range', `bytes */${totalLength}`);
        return res.status(416).end();
      }
      if (parsed) {
        const { start, end } = parsed;
        const chunk = buffer.subarray(start, end + 1);
        res.set({
          'Content-Type': contentType,
          'Content-Length': chunk.length,
          'Content-Range': `bytes ${start}-${end}/${totalLength}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'X-Content-Type-Options': 'nosniff',
          ETag: etag,
        });
        return res.status(206).send(chunk);
      }
    }

    res.set({
      'Content-Type': contentType,
      'Content-Length': totalLength,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
    });

    return res.status(200).send(buffer);
  } catch (err) {
    next(err);
  }
});

export default router;

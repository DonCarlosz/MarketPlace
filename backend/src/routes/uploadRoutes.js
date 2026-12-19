import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import path from 'path';
import crypto from 'crypto';
import { protect } from '../middleware/auth.js';
import { uploadLimiter } from '../middleware/rateLimiter.js';
import { transcodeVoiceToMp3, detectSilentAudio } from '../utils/audioTranscode.js';
import { uploadImageAsset, uploadAudioAsset, deleteMediaAssets } from '../services/mediaStorageService.js';
import Listing from '../models/Listing.js';
import User from '../models/User.js';
import LogisticsPartner from '../models/LogisticsPartner.js';

const router = express.Router();

// Keep incoming files in memory buffer for immediate Sharp validation & compression
const storage = multer.memoryStorage();

const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
]);

const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|gif|avif|heic|heif)$/i;
const HEIC_EXT_RE = /\.(heic|heif)$/i;

const badUploadError = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
};

const fileFilter = (req, file, cb) => {
  const mime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
  const originalName = String(file.originalname || '').trim();
  const hasExt = /\.[a-z0-9]+$/i.test(originalName);
  const validMime = ALLOWED_MIMES.has(mime);
  const validExt = IMAGE_EXT_RE.test(originalName);
  // iOS Safari / Android share intents sometimes send HEIC/HEIF with empty or octet-stream MIME,
  // or send valid image blobs without a filename extension. Sharp still strictly decodes every byte.
  const heicFallback =
    HEIC_EXT_RE.test(originalName) && (!mime || mime === 'application/octet-stream');
  const extensionlessImage = validMime && !hasExt;

  if ((validMime && validExt) || heicFallback || extensionlessImage) {
    cb(null, true);
  } else {
    cb(badUploadError('Only valid image files (JPEG, PNG, WebP, GIF, AVIF, HEIC) are accepted.'));
  }
};

const upload = multer({
  storage,
  limits: {
    fileSize: 8 * 1024 * 1024, // 8MB max per image
    files: 6,
  },
  fileFilter,
});

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/aac',
  'audio/x-m4a',
  'video/webm', // Some Chromium builds report MediaRecorder audio-only webm as video/webm
]);

const audioUpload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB max per voice note
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const baseMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (ALLOWED_AUDIO_MIMES.has(baseMime)) {
      cb(null, true);
    } else {
      cb(badUploadError('Only valid audio recordings (WebM, OGG, MP4/M4A, MP3, WAV) are accepted.'));
    }
  },
});

const audioExtFromMime = (mime) => {
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
};

// @route   POST /api/upload
// @desc    Compress images to lightweight WebP (EXIF stripped) and persist to Cloudinary / MongoDB Atlas
router.post('/', protect, uploadLimiter, upload.array('images', 6), async (req, res) => {
  const uploadedUrls = [];
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ success: false, message: 'No image files provided.' });
    }

    const rawPurpose = String(req.query.purpose || req.body?.purpose || 'listing').toLowerCase();
    const purpose = ['avatar', 'cover', 'listing'].includes(rawPurpose) ? rawPurpose : 'listing';

    const processedImages = [];

    for (const file of req.files) {
      const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
      const outputFilename = `${purpose}-${uniqueSuffix}.webp`;

      let data;
      let info;
      try {
        let pipeline = sharp(file.buffer, {
          failOn: 'error',
          limitInputPixels: 100000000, // 100MP decompression-bomb guard
        }).rotate();

        if (purpose === 'avatar') {
          pipeline = pipeline.resize({
            width: 400,
            height: 400,
            fit: 'cover',
            position: 'centre',
          });
        } else if (purpose === 'cover') {
          pipeline = pipeline.resize({
            width: 1400,
            height: 500,
            fit: 'inside',
            withoutEnlargement: true,
          });
        } else {
          pipeline = pipeline.resize({
            width: 1200,
            height: 1200,
            fit: 'inside',
            withoutEnlargement: true,
          });
        }

        const result = await pipeline
          .webp({ quality: purpose === 'listing' ? 80 : 82, effort: 4 })
          .toBuffer({ resolveWithObject: true });
        data = result.data;
        info = result.info;
      } catch (decodeErr) {
        decodeErr.isImageDecodeError = true;
        throw decodeErr;
      }

      // Persist to Cloudinary CDN (with automatic MongoDB fallback if env vars are absent)
      const stored = await uploadImageAsset({
        buffer: data,
        filename: outputFilename,
        purpose,
        width: info.width,
        height: info.height,
        uploadedBy: req.user?._id || null,
      });
      uploadedUrls.push(stored.url);

      const originalKb = Math.round(file.size / 1024);
      const compressedKb = Math.round(info.size / 1024);
      const percentSaved = Math.max(0, Math.round((1 - info.size / file.size) * 100));

      processedImages.push({
        url: stored.url,
        storageProvider: stored.provider,
        originalName: path.basename(file.originalname || 'image.webp'),
        format: 'webp',
        width: info.width,
        height: info.height,
        sizeKb: compressedKb,
        originalSizeKb: originalKb,
        percentSaved,
      });
    }

    res.status(201).json({
      success: true,
      message: `${processedImages.length} image(s) compressed and stored persistently.`,
      images: processedImages,
    });
  } catch (err) {
    if (uploadedUrls.length > 0 && req.user?._id) {
      deleteMediaAssets(uploadedUrls, { ownerId: req.user._id }).catch(() => {});
    }
    if (err?.isImageDecodeError) {
      console.error('Image compression error:', err.message);
      return res.status(400).json({
        success: false,
        message: 'Failed to process image. Please upload a valid JPG, PNG, WebP, or HEIC photo.',
      });
    }
    console.error('Image storage error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to store uploaded image. Please try again in a moment.',
    });
  }
});

// @route   POST /api/upload/audio
// @desc    Transcode voice note to universal iOS/Android MP3 and persist to Cloudinary / MongoDB Atlas
router.post('/audio', protect, uploadLimiter, audioUpload.single('audio'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
      return res.status(400).json({ success: false, message: 'No audio recording provided.' });
    }

    const baseMime = (req.file.mimetype || 'audio/webm').split(';')[0].trim().toLowerCase();
    const rawContentType = baseMime === 'video/webm' ? 'audio/webm' : baseMime;
    const rawExt = audioExtFromMime(rawContentType);
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
    const rawDuration = Number(req.body?.duration);
    const duration = Number.isFinite(rawDuration) ? Math.max(1, Math.min(300, Math.round(rawDuration))) : 1;

    // Always re-encode through FFmpeg (including claimed MP3s) so invalid/polyglot payloads are never stored raw
    let finalBuffer;
    const finalContentType = 'audio/mpeg';
    const finalExt = 'mp3';
    try {
      finalBuffer = await transcodeVoiceToMp3(req.file.buffer, rawExt);
    } catch (transcodeErr) {
      console.warn('[Voice Transcode] Rejected invalid/untranscodable audio upload:', transcodeErr.message);
      return res.status(400).json({
        success: false,
        message: 'Unable to process voice recording. Please try recording again.',
      });
    }

    // Reject dead-silent recordings (muted or blocked microphone) before storing them
    const silence = await detectSilentAudio(finalBuffer, finalExt);
    if (silence.silent) {
      console.warn(`[Voice Silence Check] Rejected silent voice note (${silence.reason}, max_volume=${silence.maxVolumeDb}).`);
      return res.status(400).json({
        success: false,
        message: 'No sound was detected in this voice note. Please check your microphone and try again.',
      });
    }

    const outputFilename = `voice-${uniqueSuffix}.${finalExt}`;

    const storedAudio = await uploadAudioAsset({
      buffer: finalBuffer,
      filename: outputFilename,
      contentType: finalContentType,
      duration,
      uploadedBy: req.user?._id || null,
    });

    res.status(201).json({
      success: true,
      audio: {
        url: storedAudio.url,
        storageProvider: storedAudio.provider,
        mimeType: finalContentType,
        duration,
        sizeKb: Math.max(1, Math.round(finalBuffer.length / 1024)),
      },
    });
  } catch (err) {
    console.error('Voice upload error:', err.message);
    res.status(500).json({
      success: false,
      message: 'Failed to save voice recording. Please try again.',
    });
  }
});

// @route   DELETE /api/upload
// @desc    Purge unpublished/removed orphan photo uploads owned by the caller (never deletes in-use media)
router.delete('/', protect, uploadLimiter, async (req, res) => {
  try {
    const rawList = Array.isArray(req.body?.urls)
      ? req.body.urls
      : req.body?.url
        ? [req.body.url]
        : [];
    const urls = [...new Set(rawList.filter((u) => typeof u === 'string' && u.trim()).map((u) => u.trim()))].slice(0, 20);
    if (urls.length === 0) {
      return res.json({ success: true, deletedCount: 0 });
    }

    // Never purge a photo still referenced by any saved listing, user profile, or logistics partner
    const [usedByListings, usedByUsers, usedByLogistics] = await Promise.all([
      Listing.find({ 'images.url': { $in: urls } }).select('images.url').lean(),
      User.find({ $or: [{ avatar: { $in: urls } }, { coverImage: { $in: urls } }] })
        .select('avatar coverImage')
        .lean(),
      LogisticsPartner.find({ avatar: { $in: urls } }).select('avatar').lean(),
    ]);

    const inUse = new Set();
    usedByListings.forEach((doc) => {
      (doc.images || []).forEach((img) => {
        if (img?.url) inUse.add(img.url);
      });
    });
    usedByUsers.forEach((u) => {
      if (u.avatar) inUse.add(u.avatar);
      if (u.coverImage) inUse.add(u.coverImage);
    });
    usedByLogistics.forEach((p) => {
      if (p.avatar) inUse.add(p.avatar);
    });

    const orphans = urls.filter((u) => !inUse.has(u));
    if (orphans.length > 0) {
      await deleteMediaAssets(orphans, { ownerId: req.user._id });
    }

    return res.json({ success: true, deletedCount: orphans.length });
  } catch (err) {
    console.warn('[UploadCleanup] Orphan delete failed:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Failed to clean up uploaded photos.' });
  }
});

export default router;

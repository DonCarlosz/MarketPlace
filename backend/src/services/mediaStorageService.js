import { v2 as cloudinary } from 'cloudinary';
import Media from '../models/Media.js';
import MediaAsset from '../models/MediaAsset.js';
import { evictCachedMedia } from '../routes/mediaRoutes.js';
import { evictOgImageCache } from '../routes/seoRoutes.js';

let configuredSignature = null;

function ensureCloudinaryConfigured() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();

  if (!cloudName || !apiKey || !apiSecret) {
    return false;
  }

  const sig = `${cloudName}|${apiKey}|${apiSecret}`;
  if (configuredSignature !== sig) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
    configuredSignature = sig;
  }
  return true;
}

async function recordOwnership({ url, provider, publicId, resourceType = 'image', purpose, uploadedBy }) {
  if (!url || !publicId) return;
  try {
    await MediaAsset.updateOne(
      { url },
      { $setOnInsert: { url, provider, publicId, resourceType, purpose, uploadedBy: uploadedBy || null } },
      { upsert: true }
    );
  } catch (err) {
    console.warn('[MediaOwnership] Failed to record owner:', err?.message || err);
  }
}

function uploadBufferToCloudinary(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error) return reject(error);
      return resolve(result);
    });
    stream.end(buffer);
  });
}

/**
 * Persist a compressed WebP image to Cloudinary (with automatic MongoDB fallback if misconfigured).
 */
export async function uploadImageAsset({
  buffer,
  filename,
  purpose = 'listing',
  width = 0,
  height = 0,
  uploadedBy = null,
}) {
  const safePurpose = ['avatar', 'cover', 'listing'].includes(purpose) ? purpose : 'listing';

  if (ensureCloudinaryConfigured()) {
    try {
      const folder = `obuy/${safePurpose}s`;
      const publicId = filename.replace(/\.[^/.]+$/, '');
      const result = await uploadBufferToCloudinary(buffer, {
        folder,
        public_id: publicId,
        resource_type: 'image',
        format: 'webp',
        overwrite: true,
      });

      if (result?.secure_url) {
        await recordOwnership({
          url: result.secure_url,
          provider: 'cloudinary',
          publicId: result.public_id,
          resourceType: 'image',
          purpose: safePurpose,
          uploadedBy,
        });
        return {
          url: result.secure_url,
          provider: 'cloudinary',
          publicId: result.public_id,
        };
      }
    } catch (err) {
      console.warn(
        `[Cloudinary] Image upload failed (${err?.message || err}); falling back to MongoDB Media. Check CLOUDINARY_CLOUD_NAME in .env / Render.`
      );
    }
  }

  await Media.create({
    filename,
    contentType: 'image/webp',
    data: buffer,
    size: buffer.length,
    width,
    height,
    purpose: safePurpose,
    uploadedBy,
  });
  await recordOwnership({
    url: `/api/media/${filename}`,
    provider: 'mongodb',
    publicId: filename,
    purpose: safePurpose,
    uploadedBy,
  });

  return {
    url: `/api/media/${filename}`,
    provider: 'mongodb',
    publicId: filename,
  };
}

/**
 * Persist a transcoded MP3/audio voice note to Cloudinary (with automatic MongoDB fallback).
 */
export async function uploadAudioAsset({
  buffer,
  filename,
  contentType = 'audio/mpeg',
  duration = 1,
  uploadedBy = null,
}) {
  if (ensureCloudinaryConfigured()) {
    try {
      const publicId = filename.replace(/\.[^/.]+$/, '');
      const ext = filename.split('.').pop()?.toLowerCase() || 'mp3';
      // Cloudinary stores audio files under resource_type: 'video'
      const result = await uploadBufferToCloudinary(buffer, {
        folder: 'obuy/voice',
        public_id: publicId,
        resource_type: 'video',
        format: ext,
        overwrite: true,
      });

      if (result?.secure_url) {
        await recordOwnership({
          url: result.secure_url,
          provider: 'cloudinary',
          publicId: result.public_id,
          resourceType: 'video',
          purpose: 'audio',
          uploadedBy,
        });
        return {
          url: result.secure_url,
          provider: 'cloudinary',
          publicId: result.public_id,
        };
      }
    } catch (err) {
      console.warn(
        `[Cloudinary] Audio upload failed (${err?.message || err}); falling back to MongoDB Media. Check CLOUDINARY_CLOUD_NAME in .env / Render.`
      );
    }
  }

  await Media.create({
    filename,
    contentType,
    data: buffer,
    size: buffer.length,
    duration,
    purpose: 'audio',
    uploadedBy,
  });
  await recordOwnership({
    url: `/api/media/${filename}`,
    provider: 'mongodb',
    publicId: filename,
    resourceType: 'video',
    purpose: 'audio',
    uploadedBy,
  });

  return {
    url: `/api/media/${filename}`,
    provider: 'mongodb',
    publicId: filename,
  };
}

/**
 * Extract Cloudinary resource_type and public_id from a standard res.cloudinary.com URL.
 */
function parseCloudinaryUrl(url) {
  if (typeof url !== 'string' || !url.includes('res.cloudinary.com')) return null;
  try {
    const parsed = new URL(url);
    // Pattern: /<cloud_name>/<resource_type>/upload/(v<digits>/)?<public_id>.<ext>
    if (parsed.hostname !== 'res.cloudinary.com') return null;
    const match = parsed.pathname.match(
      /^\/([^/]+)\/(image|video|raw)\/upload\/(?:v\d+\/)?(.+)\.[^./]+$/i
    );
    if (!match) return null;
    return {
      cloudName: match[1].toLowerCase(),
      resourceType: match[2].toLowerCase(),
      publicId: decodeURIComponent(match[3]),
    };
  } catch {
    return null;
  }
}

const sameId = (a, b) => Boolean(a && b && a.toString() === b.toString());

/**
 * Delete a single media asset from Cloudinary or the MongoDB Media collection, but ONLY when:
 *  (a) it lives in oBuy's own storage (Cloudinary "obuy/" folder on our cloud, or /api/media/), and
 *  (b) its recorded uploader matches ownerId.
 * Legacy assets with no recorded owner, external URLs and OAuth avatars are always left untouched.
 * Never throws.
 */
export async function deleteMediaAsset(url, { ownerId } = {}) {
  if (typeof url !== 'string' || !url.trim()) return false;
  if (!ownerId) return false;
  const trimmed = url.trim();

  try {
    // 1. MongoDB Media document served from /api/media/<filename>
    const localMatch = trimmed.match(/\/api\/media\/([a-zA-Z0-9._-]+)$/);
    if (localMatch) {
      const filename = localMatch[1];
      const res = await Media.deleteOne({ filename, uploadedBy: ownerId });
      if (res.deletedCount > 0) {
        evictCachedMedia(filename);
        evictOgImageCache(filename);
        await MediaAsset.deleteOne({ provider: 'mongodb', publicId: filename }).catch(() => {});
        return true;
      }
      return false;
    }

    // 2. Cloudinary hosted asset inside our own cloud and obuy/ folder
    const cloudAsset = parseCloudinaryUrl(trimmed);
    if (!cloudAsset || !ensureCloudinaryConfigured()) return false;
    const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim().toLowerCase();
    if (cloudAsset.cloudName !== cloudName) return false;
    if (!cloudAsset.publicId.startsWith('obuy/')) return false;

    const record = await MediaAsset.findOne({
      provider: 'cloudinary',
      publicId: cloudAsset.publicId,
    }).lean();
    if (!record || !sameId(record.uploadedBy, ownerId)) return false;

    const res = await cloudinary.uploader.destroy(cloudAsset.publicId, {
      resource_type: cloudAsset.resourceType,
      invalidate: true,
    });
    const ok = res?.result === 'ok' || res?.result === 'not found';
    if (ok) await MediaAsset.deleteOne({ _id: record._id }).catch(() => {});
    return ok;
  } catch (err) {
    console.warn(`[MediaCleanup] Failed to remove orphan asset "${trimmed}":`, err?.message || err);
  }
  return false;
}

/**
 * Verify that a voice note URL belongs to oBuy's own media storage (local /api/media/voice-...
 * on our API host, or our Cloudinary cloud's obuy/voice/ folder). Prevents attackers from
 * embedding arbitrary third-party tracking/SSRF URLs into WhatsApp-style auto-downloaded voice notes.
 */
export function isTrustedVoiceUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) return false;

  // Relative local media path served by our backend
  if (/^\/api\/media\/voice-[a-zA-Z0-9._-]+$/.test(trimmed) && !trimmed.includes('..')) {
    return true;
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();

  // Absolute URL pointing to our own API /api/media/voice-...
  const selfHosts = new Set(['api.obuy.com.ng', 'marketplace-5wy3.onrender.com', 'localhost', '127.0.0.1']);
  for (const candidate of [process.env.PUBLIC_API_URL, process.env.API_PUBLIC_URL, process.env.CLIENT_URL]) {
    if (!candidate) continue;
    try {
      selfHosts.add(new URL(candidate).hostname.toLowerCase());
    } catch {
      // ignore invalid env value
    }
  }
  if (process.env.RENDER_EXTERNAL_HOSTNAME) {
    selfHosts.add(String(process.env.RENDER_EXTERNAL_HOSTNAME).trim().toLowerCase());
  }

  if (
    selfHosts.has(host) &&
    /^\/api\/media\/voice-[a-zA-Z0-9._-]+$/.test(parsed.pathname) &&
    !parsed.pathname.includes('..')
  ) {
    return true;
  }

  // Cloudinary voice asset in our configured cloud under obuy/voice/
  if (parsed.protocol === 'https:' && host === 'res.cloudinary.com') {
    const cloudAsset = parseCloudinaryUrl(trimmed);
    if (!cloudAsset || cloudAsset.resourceType !== 'video') return false;
    if (!cloudAsset.publicId.startsWith('obuy/voice/')) return false;
    const configuredCloud = (process.env.CLOUDINARY_CLOUD_NAME || '').trim().toLowerCase();
    if (configuredCloud && cloudAsset.cloudName !== configuredCloud) return false;
    return true;
  }

  return false;
}

/**
 * Delete an array of media URLs owned by ownerId in parallel (non-blocking orphan cleanup).
 */
export async function deleteMediaAssets(urls = [], { ownerId } = {}) {
  if (!Array.isArray(urls) || urls.length === 0 || !ownerId) return;
  const uniqueUrls = [...new Set(urls.filter((u) => typeof u === 'string' && u.trim()))];
  if (uniqueUrls.length === 0) return;
  await Promise.allSettled(uniqueUrls.map((u) => deleteMediaAsset(u, { ownerId })));
}

export const __test__ = { parseCloudinaryUrl, isTrustedVoiceUrl };

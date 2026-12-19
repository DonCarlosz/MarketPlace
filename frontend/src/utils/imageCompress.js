// G19: zero-dependency photo compression in the browser, before upload.
// Resizes to 1600px on the longest edge and encodes WebP (q 0.82), falling back to JPEG.
// Small photos (under 250 KB and already within 1600px) are sent untouched.

export const MAX_EDGE = 1600;
export const QUALITY = 0.82;
export const SKIP_BELOW_BYTES = 250 * 1024;

export const formatBytes = (bytes) => {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${n} B`;
};

export const formatSaving = (originalBytes, finalBytes) => `${formatBytes(originalBytes)} -> ${formatBytes(finalBytes)}`;

let webpSupport = null;
const canEncodeWebp = () => {
  if (webpSupport !== null) return webpSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    webpSupport = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    webpSupport = false;
  }
  return webpSupport;
};

const loadBitmap = async (file) => {
  if (typeof createImageBitmap === 'function') {
    try {
      // Respect EXIF rotation from phone cameras where supported
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      // Fall through to <img> (older Safari, HEIC on some browsers)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode_failed'));
      el.src = url;
    });
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
};

const canvasToBlob = (canvas, type, quality) =>
  new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob((b) => resolve(b), type, quality);
    else resolve(null);
  });

const renameFor = (name, type) => {
  const base = String(name || 'photo').replace(/\.[^.]+$/, '').slice(0, 60) || 'photo';
  return `${base}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
};

/**
 * Compress one photo. Never throws: on any failure the original file is returned so the
 * upload can still go ahead (the server compresses too).
 * @returns {Promise<{file: File, originalSize: number, finalSize: number, compressed: boolean, width?: number, height?: number}>}
 */
export async function compressImage(file, { maxEdge = MAX_EDGE, quality = QUALITY } = {}) {
  const originalSize = file?.size || 0;
  const passthrough = { file, originalSize, finalSize: originalSize, compressed: false };
  if (!file || !/^image\//.test(file.type || '') || /gif$/i.test(file.type)) return passthrough;

  let bitmap;
  try {
    bitmap = await loadBitmap(file);
  } catch {
    return passthrough;
  }

  let bitmapClosed = false;
  const closeBitmap = () => {
    if (!bitmapClosed) {
      bitmapClosed = true;
      bitmap?.close?.();
    }
  };

  try {
    const w = bitmap.width || bitmap.naturalWidth;
    const h = bitmap.height || bitmap.naturalHeight;
    if (!w || !h) return passthrough;

    const longest = Math.max(w, h);
    if (originalSize < SKIP_BELOW_BYTES && longest <= maxEdge) {
      return { ...passthrough, width: w, height: h };
    }

    const scale = Math.min(1, maxEdge / longest);
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return passthrough;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, tw, th);
    closeBitmap();

    const type = canEncodeWebp() ? 'image/webp' : 'image/jpeg';
    const blob = await canvasToBlob(canvas, type, quality);
    if (!blob || blob.size === 0) return passthrough;
    // Keep the original when re-encoding would not help (already optimised photo)
    if (blob.size >= originalSize && longest <= maxEdge) return { ...passthrough, width: w, height: h };
    const out = new File([blob], renameFor(file.name, type), { type, lastModified: Date.now() });
    return { file: out, originalSize, finalSize: out.size, compressed: true, width: tw, height: th };
  } catch {
    return passthrough;
  } finally {
    closeBitmap();
  }
}

// Small JPEG data URL for AI drafting (keeps the request light on mobile data)
export async function fileToAiPayload(file, maxEdge = 1024) {
  const { file: small } = await compressImage(file, { maxEdge, quality: 0.75 });
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('read_failed'));
    fr.readAsDataURL(small);
  });
  const [head, data] = dataUrl.split(',');
  const mimeType = (head.match(/data:([^;]+)/) || [])[1] || small.type || 'image/jpeg';
  return { imageBase64: data || '', mimeType };
}

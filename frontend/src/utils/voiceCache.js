// WhatsApp-style voice note downloader and cache.
// Voice notes are downloaded in full as soon as they are sent or received, stored in the
// Cache API (persistent) plus an in-memory map, and played back from a local blob: URL.

import { resolveMediaUrl, SERVER_BASE_URL } from '../services/api';

export const VOICE_CACHE_NAME = 'obuy-voice-notes-v1';
export const MAX_PERSISTED_VOICE_NOTES = 100;
export const MAX_CONCURRENT_DOWNLOADS = 3;

const memoryBlobs = new Map(); // key -> Blob
const objectUrls = new Map(); // key -> blob: URL
const statuses = new Map(); // key -> 'idle' | 'downloading' | 'ready' | 'error'
const inflight = new Map(); // key -> Promise<string>
const listeners = new Map(); // key -> Set<fn>
const retained = new Map(); // blob: URL -> retain count
const pendingRevokes = new Set(); // blob: URLs waiting to be revoked once released
const lru = []; // keys, least recently used first
let persistChain = Promise.resolve();
let cacheEpoch = 0;

// Queue entries: { key, priority, run }
const queue = [];
let activeDownloads = 0;
let pumpScheduled = false;

const isTrustedVoiceDownloadUrl = (resolved) => {
  try {
    const parsed = new URL(resolved);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.pathname.includes('..')) return false;

    const allowedOrigins = new Set();
    try {
      allowedOrigins.add(new URL(SERVER_BASE_URL).origin);
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      allowedOrigins.add(window.location.origin);
    }

    if (
      allowedOrigins.has(parsed.origin) &&
      /^\/(?:api\/media|uploads)\/[a-zA-Z0-9._-]+$/.test(parsed.pathname)
    ) {
      return true;
    }

    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'res.cloudinary.com' &&
      /^\/[^/]+\/video\/upload\/.+\/obuy\/voice\/[^/]+$/i.test(parsed.pathname)
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
};

export const normalizeVoiceUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('blob:') || url.startsWith('data:')) return '';
  const resolved = resolveMediaUrl(url) || '';
  if (!resolved || !isTrustedVoiceDownloadUrl(resolved)) return '';
  return resolved;
};

const emit = (key) => {
  const set = listeners.get(key);
  if (!set) return;
  const snapshot = getVoiceNoteState(key);
  set.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // Listener errors must not break the cache
    }
  });
};

const setStatus = (key, status) => {
  statuses.set(key, status);
  emit(key);
};

const touch = (key) => {
  const idx = lru.indexOf(key);
  if (idx >= 0) lru.splice(idx, 1);
  lru.push(key);
};

const safeRevoke = (blobUrl) => {
  if (!blobUrl) return;
  if ((retained.get(blobUrl) || 0) > 0) {
    pendingRevokes.add(blobUrl);
    return;
  }
  pendingRevokes.delete(blobUrl);
  try {
    URL.revokeObjectURL(blobUrl);
  } catch {
    // Ignore
  }
};

const rememberBlob = (key, blob) => {
  const prevBlob = memoryBlobs.get(key);
  const prevUrl = objectUrls.get(key);
  memoryBlobs.set(key, blob);
  let objUrl = prevUrl;
  if (!objUrl || prevBlob !== blob) {
    objUrl = URL.createObjectURL(blob);
    objectUrls.set(key, objUrl);
    if (prevUrl && prevUrl !== objUrl) {
      safeRevoke(prevUrl);
    }
  }
  touch(key);
  setStatus(key, 'ready');
  return objUrl;
};

const cacheStorageAvailable = () => {
  try {
    return typeof caches !== 'undefined' && caches && typeof caches.open === 'function';
  } catch {
    return false;
  }
};

const readPersisted = async (key) => {
  if (!cacheStorageAvailable()) return null;
  try {
    const cache = await caches.open(VOICE_CACHE_NAME);
    const res = await cache.match(key);
    if (!res) return null;
    const blob = await res.blob();
    return blob && blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
};

const persistBlob = (key, blob, epoch = cacheEpoch) => {
  if (!cacheStorageAvailable()) return Promise.resolve();
  persistChain = persistChain
    .then(async () => {
      if (epoch !== cacheEpoch) return;
      const cache = await caches.open(VOICE_CACHE_NAME);
      const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'audio/mpeg';
      await cache.put(
        key,
        new Response(blob, {
          headers: {
            'Content-Type': type,
            'X-Obuy-Cached-At': String(Date.now()),
          },
        })
      );
      await evictPersisted(cache);
    })
    .catch(() => {
      // Quota exceeded or private mode: memory cache still works
    });
  return persistChain;
};

const evictPersisted = async (cache) => {
  const keys = await cache.keys();
  if (keys.length <= MAX_PERSISTED_VOICE_NOTES) return;
  const dated = await Promise.all(
    keys.map(async (req) => {
      const res = await cache.match(req);
      const at = Number(res?.headers?.get('X-Obuy-Cached-At')) || 0;
      return { req, at };
    })
  );
  dated.sort((a, b) => a.at - b.at);
  const removeCount = keys.length - MAX_PERSISTED_VOICE_NOTES;
  for (let i = 0; i < removeCount; i++) {
    await cache.delete(dated[i].req);
  }
};

const evictMemory = () => {
  while (lru.length > MAX_PERSISTED_VOICE_NOTES) {
    const victimIdx = lru.findIndex((k) => {
      const objUrl = objectUrls.get(k);
      return !objUrl || (retained.get(objUrl) || 0) === 0;
    });
    if (victimIdx < 0) return;
    const [victim] = lru.splice(victimIdx, 1);
    const objUrl = objectUrls.get(victim);
    objectUrls.delete(victim);
    memoryBlobs.delete(victim);
    if (statuses.get(victim) === 'ready') statuses.delete(victim);
    safeRevoke(objUrl);
  }
};

const pump = () => {
  while (activeDownloads < MAX_CONCURRENT_DOWNLOADS && queue.length > 0) {
    const job = queue.shift();
    activeDownloads += 1;
    Promise.resolve()
      .then(job.run)
      .catch(() => {})
      .finally(() => {
        activeDownloads -= 1;
        pump();
      });
  }
};

const enqueue = (job) => {
  if (job.priority === 'high') {
    // Newest high-priority requests go first (active conversation / just sent / just received)
    queue.unshift(job);
  } else {
    queue.push(job);
  }
  // Start on a microtask so a batch enqueued in one tick is fully ordered before downloads begin
  if (!pumpScheduled) {
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      pump();
    });
  }
};

const prioritize = (key) => {
  const idx = queue.findIndex((j) => j.key === key);
  if (idx > 0) {
    const [job] = queue.splice(idx, 1);
    queue.unshift(job);
  }
};

const download = async (key) => {
  const res = await fetch(key, { credentials: 'omit', cache: 'force-cache' });
  if (!res.ok) throw new Error('Voice note download failed with HTTP ' + res.status);
  const buf = await res.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new Error('Voice note download was empty');
  const headerType = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  const type = headerType.startsWith('audio/') ? headerType : 'audio/mpeg';
  return new Blob([buf], { type });
};

/**
 * Download a voice note (deduplicated) and return its local blob: URL.
 * Resolves from memory, then persistent cache, then network.
 */
export const prefetchVoiceNote = (url, { priority = 'normal' } = {}) => {
  const key = normalizeVoiceUrl(url);
  if (!key) return Promise.resolve('');

  if (objectUrls.has(key)) {
    touch(key);
    return Promise.resolve(objectUrls.get(key));
  }
  if (inflight.has(key)) {
    if (priority === 'high') prioritize(key);
    return inflight.get(key);
  }

  const reqEpoch = cacheEpoch;
  setStatus(key, 'downloading');
  const promise = new Promise((resolve, reject) => {
    enqueue({
      key,
      priority,
      run: async () => {
        try {
          if (reqEpoch !== cacheEpoch) {
            resolve('');
            return;
          }
          setStatus(key, 'downloading');
          const persisted = await readPersisted(key);
          if (reqEpoch !== cacheEpoch) {
            resolve('');
            return;
          }
          if (persisted) {
            const objUrl = rememberBlob(key, persisted);
            evictMemory();
            resolve(objUrl);
            return;
          }
          const blob = await download(key);
          if (reqEpoch !== cacheEpoch) {
            resolve('');
            return;
          }
          const objUrl = rememberBlob(key, blob);
          persistBlob(key, blob, reqEpoch);
          evictMemory();
          resolve(objUrl);
        } catch (err) {
          if (reqEpoch === cacheEpoch) {
            setStatus(key, 'error');
          }
          reject(err);
        } finally {
          inflight.delete(key);
        }
      },
    });
  });
  inflight.set(key, promise);
  // Avoid unhandled rejection noise when nobody awaits the prefetch
  promise.catch(() => {});
  return promise;
};

/** Store a local Blob (for example the sender's own recording or the final MP3) under a voice note URL. */
export const seedVoiceNoteCache = async (url, blob) => {
  const key = normalizeVoiceUrl(url);
  if (!key || !blob || !blob.size) return '';
  const reqEpoch = cacheEpoch;
  const objUrl = rememberBlob(key, blob);
  evictMemory();
  await persistBlob(key, blob, reqEpoch);
  return objUrl;
};

/** Wipe cached voice notes (memory + Cache API) on logout or account switch. */
export const clearVoiceCache = () => {
  cacheEpoch += 1;
  queue.length = 0;
  inflight.clear();
  objectUrls.forEach((blobUrl) => safeRevoke(blobUrl));
  objectUrls.clear();
  memoryBlobs.clear();
  statuses.clear();
  lru.length = 0;
  if (cacheStorageAvailable()) {
    caches.delete(VOICE_CACHE_NAME).catch(() => {});
  }
};

/** Synchronous lookup of an already-downloaded blob: URL (empty string if not ready). */
export const getVoiceNoteObjectUrl = (url) => {
  const key = normalizeVoiceUrl(url);
  if (!key) return '';
  const objUrl = objectUrls.get(key) || '';
  if (objUrl) touch(key);
  return objUrl;
};

export const getVoiceNoteState = (url) => {
  const key = normalizeVoiceUrl(url);
  if (!key) return { status: 'idle', objectUrl: '' };
  const objectUrl = objectUrls.get(key) || '';
  return { status: objectUrl ? 'ready' : statuses.get(key) || 'idle', objectUrl };
};

export const subscribeVoiceNote = (url, fn) => {
  const key = normalizeVoiceUrl(url);
  if (!key || typeof fn !== 'function') return () => {};
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => {
    const set = listeners.get(key);
    if (!set) return;
    set.delete(fn);
    if (set.size === 0) listeners.delete(key);
  };
};

/** Mark a blob: URL as in use so it is never revoked while a bubble may be playing it. */
export const retainVoiceObjectUrl = (blobUrl) => {
  if (!blobUrl || !blobUrl.startsWith('blob:')) return;
  retained.set(blobUrl, (retained.get(blobUrl) || 0) + 1);
};

export const releaseVoiceObjectUrl = (blobUrl) => {
  if (!blobUrl || !blobUrl.startsWith('blob:')) return;
  const next = (retained.get(blobUrl) || 0) - 1;
  if (next > 0) {
    retained.set(blobUrl, next);
    return;
  }
  retained.delete(blobUrl);
  if (pendingRevokes.has(blobUrl)) safeRevoke(blobUrl);
};

/** Prefetch every voice note in a message list, newest first. */
export const prefetchVoiceMessages = (messages, { priority = 'normal', limit = 40 } = {}) => {
  if (!Array.isArray(messages)) return;
  const urls = [];
  for (let i = messages.length - 1; i >= 0 && urls.length < limit; i--) {
    const m = messages[i];
    if (m?.messageType === 'voice' && m.voice?.url && !m.deletedForEveryone) urls.push(m.voice.url);
  }
  // Enqueue older notes first so the newest (enqueued last, placed at the front) downloads first
  const top = urls.slice(0, 5).reverse();
  const rest = urls.slice(5).reverse();
  rest.forEach((u) => prefetchVoiceNote(u, { priority: 'normal' }));
  top.forEach((u) => prefetchVoiceNote(u, { priority }));

};

// Test/debug helper
export const __voiceCacheInternals = () => ({
  queued: queue.map((j) => j.key),
  active: activeDownloads,
  memorySize: memoryBlobs.size,
});

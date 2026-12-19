// Offline-first Stale-While-Revalidate (SWR) route caches backed by in-memory LRU + IndexedDB (idb-keyval)
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';

const IDB_PREFIX = 'obuy_swr_v1:';
const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 3; // 3 days offline retention

const persistTimers = new Map();

// ---------- Synchronous localStorage snapshots ----------
// IndexedDB hydration is async, so the first render after a reload used to be empty.
// A small localStorage snapshot of the most recent entries paints immediately instead.
const SNAPSHOT_PREFIX = 'obuy_snap_v1:';
const MAX_SNAPSHOT_CHARS = 250 * 1024;

export function readSnapshot(namespace) {
  try {
    const raw = localStorage.getItem(`${SNAPSHOT_PREFIX}${namespace}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (parsed.savedAt && Date.now() - parsed.savedAt > CACHE_TTL_MS)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSnapshot(namespace, data) {
  try {
    const raw = JSON.stringify({ savedAt: Date.now(), ...data });
    if (raw.length > MAX_SNAPSHOT_CHARS) return false;
    localStorage.setItem(`${SNAPSHOT_PREFIX}${namespace}`, raw);
    return true;
  } catch {
    // Quota exceeded or private mode: drop the snapshot rather than keep a stale one
    try {
      localStorage.removeItem(`${SNAPSHOT_PREFIX}${namespace}`);
    } catch {
      /* ignore */
    }
    return false;
  }
}

export function removeSnapshot(namespace) {
  try {
    localStorage.removeItem(`${SNAPSHOT_PREFIX}${namespace}`);
  } catch {
    /* ignore */
  }
}

const snapshotTimers = new Map();
function scheduleSnapshotWrite(namespace, store, count, trim) {
  if (snapshotTimers.has(namespace)) clearTimeout(snapshotTimers.get(namespace));
  const timer = setTimeout(() => {
    snapshotTimers.delete(namespace);
    let entries = Array.from(store.entries())
      .slice(-count)
      .map(([k, v]) => [k, trim ? trim(v) : v]);
    // Shrink until it fits the size budget (newest entries are kept)
    while (entries.length > 0 && !writeSnapshot(namespace, { entries })) {
      entries = entries.slice(1);
    }
    if (entries.length === 0) removeSnapshot(namespace);
  }, 150);
  snapshotTimers.set(namespace, timer);
}

function scheduleIdbWrite(namespace, store) {
  if (typeof indexedDB === 'undefined') return;
  if (persistTimers.has(namespace)) {
    clearTimeout(persistTimers.get(namespace));
  }
  const timer = setTimeout(() => {
    persistTimers.delete(namespace);
    try {
      const payload = {
        savedAt: Date.now(),
        entries: Array.from(store.entries()),
      };
      idbSet(`${IDB_PREFIX}${namespace}`, payload).catch(() => {});
    } catch {
      // Ignore quota or private-mode IDB errors
    }
  }, 120);
  persistTimers.set(namespace, timer);
}

const createPersistedCache = (namespace, maxEntries = 30, { snapshotEntries = 0, trimSnapshot = null } = {}) => {
  const store = new Map();
  const timestamps = new Map();
  const listeners = new Set();
  let generation = 0;

  // Synchronous first paint from the localStorage snapshot (stale: revalidated in background)
  if (snapshotEntries > 0) {
    const snap = readSnapshot(namespace);
    if (snap && Array.isArray(snap.entries)) {
      for (const [k, v] of snap.entries) {
        store.set(k, v);
        timestamps.set(k, 0);
      }
    }
  }

  const notify = () => {
    listeners.forEach((cb) => {
      try {
        cb();
      } catch {
        // Ignore subscriber error
      }
    });
  };

  // Hydrate asynchronously from IndexedDB once on startup without blocking initial paint
  if (typeof indexedDB !== 'undefined') {
    const initGeneration = generation;
    idbGet(`${IDB_PREFIX}${namespace}`)
      .then((record) => {
        if (generation !== initGeneration) return;
        if (!record || !Array.isArray(record.entries)) return;
        if (record.savedAt && Date.now() - record.savedAt > CACHE_TTL_MS) {
          idbDel(`${IDB_PREFIX}${namespace}`).catch(() => {});
          return;
        }
        let changed = false;
        for (const [k, v] of record.entries) {
          if (!store.has(k)) {
            store.set(k, v);
            // Treat IDB-hydrated data as stale for live revalidation while still rendering instantly
            timestamps.set(k, 0);
            changed = true;
          }
        }
        while (store.size > maxEntries) {
          const oldestKey = store.keys().next().value;
          store.delete(oldestKey);
          timestamps.delete(oldestKey);
        }
        if (changed) notify();
      })
      .catch(() => {});
  }

  return {
    get(key) {
      if (!key || !store.has(key)) return null;
      const value = store.get(key);
      store.delete(key);
      store.set(key, value);
      return value;
    },
    isFresh(key, freshMs = 45000) {
      if (!key || !store.has(key)) return false;
      const ts = timestamps.get(key) || 0;
      return ts > 0 && Date.now() - ts < freshMs;
    },
    set(key, value) {
      if (!key) return;
      if (store.has(key)) store.delete(key);
      store.set(key, value);
      timestamps.set(key, Date.now());
      if (store.size > maxEntries) {
        const oldestKey = store.keys().next().value;
        store.delete(oldestKey);
        timestamps.delete(oldestKey);
      }
      scheduleIdbWrite(namespace, store);
      if (snapshotEntries > 0) scheduleSnapshotWrite(namespace, store, snapshotEntries, trimSnapshot);
    },
    delete(key) {
      if (!key) return;
      timestamps.delete(key);
      if (store.delete(key)) {
        scheduleIdbWrite(namespace, store);
        if (snapshotEntries > 0) scheduleSnapshotWrite(namespace, store, snapshotEntries, trimSnapshot);
      }
    },
    clear() {
      generation += 1;
      store.clear();
      timestamps.clear();
      if (persistTimers.has(namespace)) {
        clearTimeout(persistTimers.get(namespace));
        persistTimers.delete(namespace);
      }
      if (snapshotEntries > 0) {
        clearTimeout(snapshotTimers.get(namespace));
        snapshotTimers.delete(namespace);
        removeSnapshot(namespace);
      }
      if (typeof indexedDB !== 'undefined') {
        idbDel(`${IDB_PREFIX}${namespace}`).catch(() => {});
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export const landingRouteCache = createPersistedCache('landing', 4);
// Market snapshot keeps only the first page worth of cards per feed
const trimMarketEntry = (entry) =>
  entry && Array.isArray(entry.items) && entry.items.length > 24
    ? { ...entry, items: entry.items.slice(0, 24), currentPage: 1, totalPages: Math.max(2, entry.totalPages || 2) }
    : entry;
export const marketListingsCache = createPersistedCache('market', 24, { snapshotEntries: 3, trimSnapshot: trimMarketEntry });
export const profileRouteCache = createPersistedCache('profile', 16, { snapshotEntries: 2 });

// Favorites snapshot (user scoped) for an instant wishlist on reload
const FAVORITES_SNAPSHOT = 'favorites';
export const readFavoritesSnapshot = (userId) => {
  const snap = readSnapshot(FAVORITES_SNAPSHOT);
  return snap && userId && snap.userId === String(userId) && Array.isArray(snap.listings) ? snap.listings : null;
};
export const saveFavoritesSnapshot = (userId, listings) => {
  if (!userId || !Array.isArray(listings)) return;
  writeSnapshot(FAVORITES_SNAPSHOT, { userId: String(userId), listings: listings.slice(0, 60) });
};
export const clearFavoritesSnapshot = () => removeSnapshot(FAVORITES_SNAPSHOT);
export const chatInboxCache = createPersistedCache('chat_inbox', 5);
export const chatMessagesCache = createPersistedCache('chat_msgs', 30);
export const listingDetailCache = createPersistedCache('listing_detail', 30);
export const routeScrollCache = new Map();

export const clearUserRouteCaches = () => {
  profileRouteCache.clear();
  clearFavoritesSnapshot();
  chatInboxCache.clear();
  chatMessagesCache.clear();
  routeScrollCache.clear();
};

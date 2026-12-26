// oBuy Progressive Web App Service Worker (v13: Offline Shell + Audio Range Bypass + Preserved Voice Note Cache
// + Cache-First Immutable Media + type-checked, size-capped hashed asset cache)
const STATIC_CACHE = 'obuy-static-v13';
const RUNTIME_CACHE = 'obuy-runtime-v13';
const ASSET_CACHE = 'obuy-assets-v13';
const SHARE_TARGET_CACHE = 'obuy-share-target-v1';
const VOICE_NOTES_CACHE = 'obuy-voice-notes-v1';
const MAX_RUNTIME_ENTRIES = 120;
const MAX_ASSET_ENTRIES = 160;

// Only real JS/CSS/font/image/wasm responses may be cached under /assets/ or /icons/
const CACHEABLE_ASSET_TYPE = /(javascript|ecmascript|text\/css|font\/|application\/font|image\/|application\/wasm|application\/json|manifest)/i;
const isCacheableAssetResponse = (res) => {
  if (!res || !res.ok || res.status !== 200 || res.type === 'opaque') return false;
  const type = res.headers.get('content-type') || '';
  if (/text\/html/i.test(type)) return false;
  return CACHEABLE_ASSET_TYPE.test(type);
};

// Keep the hashed asset cache bounded across deploys (oldest entries go first)
const pruneAssetCache = async () => {
  try {
    const cache = await caches.open(ASSET_CACHE);
    const keys = await cache.keys();
    if (keys.length > MAX_ASSET_ENTRIES) {
      await Promise.all(keys.slice(0, keys.length - MAX_ASSET_ENTRIES).map((k) => cache.delete(k)));
    }
  } catch {
    // Ignore pruning errors
  }
};

const pruneRuntimeCache = async () => {
  try {
    const cache = await caches.open(RUNTIME_CACHE);
    const keys = await cache.keys();
    if (keys.length > MAX_RUNTIME_ENTRIES) {
      await Promise.all(keys.slice(0, keys.length - MAX_RUNTIME_ENTRIES).map((k) => cache.delete(k)));
    }
  } catch {
    // Ignore pruning errors
  }
};

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/badge-96.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

// Install: Pre-cache core app shell per-asset so one transient error never aborts SW install
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE_ASSETS.map((assetUrl) => cache.add(assetUrl))))
      .then(() => self.skipWaiting())
  );
});

// Activate: Clean up older cache versions (always keeping voice notes & share-target caches) and claim clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((name) => {
            if (
              name !== STATIC_CACHE &&
              name !== RUNTIME_CACHE &&
              name !== ASSET_CACHE &&
              name !== SHARE_TARGET_CACHE &&
              name !== VOICE_NOTES_CACHE
            ) {
              return caches.delete(name);
            }
            return undefined;
          })
        )
      )
      .then(() => self.clients.claim())
      .then(() => pruneAssetCache())
  );
});

// Handle Web Share Target POST (/share-target) -> store photos & metadata in Cache API, redirect to /create?shared=1
async function handleShareTargetPost(request) {
  try {
    const formData = await request.formData();
    const title = String(formData.get('title') || '').trim();
    const text = String(formData.get('text') || '').trim();
    const url = String(formData.get('url') || '').trim();
    const rawFiles = formData.getAll('photos').filter((item) => item && typeof item.arrayBuffer === 'function');

    const cache = await caches.open(SHARE_TARGET_CACHE);
    const existingKeys = await cache.keys();
    await Promise.all(existingKeys.map((k) => cache.delete(k)));

    const savedFileKeys = [];
    for (let i = 0; i < Math.min(rawFiles.length, 6); i += 1) {
      const file = rawFiles[i];
      const fileKey = `/__shared_photo_${i}`;
      await cache.put(
        fileKey,
        new Response(file, {
          headers: {
            'Content-Type': file.type || 'image/jpeg',
            'X-File-Name': encodeURIComponent(file.name || `shared-photo-${i + 1}.jpg`),
          },
        })
      );
      savedFileKeys.push(fileKey);
    }

    await cache.put(
      '/__shared_meta',
      new Response(JSON.stringify({ title, text, url, files: savedFileKeys, sharedAt: Date.now() }), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Redirect cleanly to /create even if share payload was empty
  }

  return Response.redirect('/create?shared=1', 303);
}

// Fetch: High-speed PWA caching strategy + Web Share Target receiver
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Intercept Android/OS Web Share Target POSTs
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    event.respondWith(handleShareTargetPost(request));
    return;
  }

  if (request.method !== 'GET') return;
  // Admin broadcast data must always come from the network.
  if (url.pathname === '/api/admin/broadcasts' || url.pathname.startsWith('/api/admin/broadcasts/')) return;

  // CRITICAL: Never intercept HTTP Range requests or audio/video streams (voice notes require native 206 Range handling on iOS/Chrome)
  if (
    request.headers.has('range') ||
    request.destination === 'audio' ||
    request.destination === 'video' ||
    url.pathname.includes('/voice-') ||
    /\.(mp3|m4a|aac|ogg|wav|webm)$/i.test(url.pathname)
  ) {
    return;
  }

  // Never intercept dynamic API calls, Socket.IO, or browser-extension requests (allow non-audio /api/media/ images to cache)
  if (
    !url.protocol.startsWith('http') ||
    (url.pathname.startsWith('/api') && !url.pathname.startsWith('/api/media/')) ||
    url.pathname.startsWith('/socket.io')
  ) {
    return;
  }

  // SPA Navigation: Network-first so users always get fresh app updates, with offline shell fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const contentType = (res?.headers?.get('content-type') || '').toLowerCase();
          if (
            res &&
            res.status === 200 &&
            url.origin === self.location.origin &&
            contentType.includes('text/html')
          ) {
            const copy = res.clone();
            event.waitUntil(
              caches.open(STATIC_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {})
            );
          }
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match('/')))
    );
    return;
  }

  // Hashed immutable Vite bundles (/assets/*) and local icons: Cache-first for instant native-like speed
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/'))
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          // Never cache the SPA index.html fallback (or any error page) as a hashed chunk
          if (isCacheableAssetResponse(res)) {
            const copy = res.clone();
            event.waitUntil(
              caches
                .open(ASSET_CACHE)
                .then((cache) => cache.put(request, copy))
                .then(() => pruneAssetCache())
                .catch(() => {})
            );
          }
          return res;
        });
      })
    );
    return;
  }

  // Immutable Uploaded Images & Fonts: Cache-first (prevents duplicate background fetches to Render on every scroll/tab switch)
  if (
    url.pathname.startsWith('/api/media/') ||
    url.pathname.startsWith('/uploads/') ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const copy = res.clone();
            event.waitUntil(
              caches
                .open(RUNTIME_CACHE)
                .then((cache) => cache.put(request, copy))
                .then(() => pruneRuntimeCache())
                .catch(() => {})
            );
          }
          return res;
        });
      })
    );
  }
});

// W3C Web Push: Receive closed-app notifications for new messages, offers, and requests
self.addEventListener('push', (event) => {
  let payload = {
    title: 'oBuy',
    body: 'You have a new message on oBuy.',
    url: '/messages',
    tag: 'obuy-notification',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    (async () => {
      // Update home-screen icon badge even when app is closed
      if (typeof payload.unreadCount === 'number' && self.navigator?.setAppBadge) {
        try {
          if (payload.unreadCount > 0) {
            await self.navigator.setAppBadge(payload.unreadCount);
          } else if (self.navigator?.clearAppBadge) {
            await self.navigator.clearAppBadge();
          }
        } catch {
          // Ignore badging errors in background context
        }
      }

      // Avoid showing duplicate OS banner if user already has this exact conversation open & focused
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      const hasVisibleMatchingClient = windowClients.some(
        (client) =>
          client.visibilityState === 'visible' &&
          client.focused &&
          payload.url &&
          client.url.includes(payload.url)
      );
      if (hasVisibleMatchingClient && !payload.broadcast) return;

      await self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon || '/icons/icon-192.png',
        // Android renders the status bar badge as an alpha mask.
        badge: '/icons/badge-96.png',
        tag: payload.tag || 'obuy-notification',
        renotify: true,
        vibrate: [100, 50, 100],
        data: { url: payload.url || '/messages' },
      });
    })()
  );
});

// Tapping a lock-screen or tray notification opens/focuses oBuy directly to the relevant chat thread
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/messages';

  event.waitUntil(
    (async () => {
      const resolvedTarget = new URL(targetUrl, self.location.origin).href;
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of allClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          await client.focus();
          if (client.url === resolvedTarget) return;
          if ('navigate' in client) {
            try {
              const navigated = await client.navigate(resolvedTarget);
              if (navigated) return;
            } catch {
              // Uncontrolled client or browser restriction: open a new window below
            }
          }
          break;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(resolvedTarget);
      }
    })()
  );
});

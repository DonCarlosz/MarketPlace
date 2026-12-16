// oBuy Progressive Web App Service Worker (v12: Offline Shell + Audio Range Bypass + Cache-First Immutable Media
// + type-checked, size-capped hashed asset cache so an HTML fallback is never stored as a JS chunk)
const STATIC_CACHE = 'obuy-static-v12';
const RUNTIME_CACHE = 'obuy-runtime-v12';
const ASSET_CACHE = 'obuy-assets-v12';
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
let assetPruneTimer = null;
const pruneAssetCache = () => {
  if (assetPruneTimer) return;
  assetPruneTimer = setTimeout(async () => {
    assetPruneTimer = null;
    try {
      const cache = await caches.open(ASSET_CACHE);
      const keys = await cache.keys();
      if (keys.length > MAX_ASSET_ENTRIES) {
        await Promise.all(keys.slice(0, keys.length - MAX_ASSET_ENTRIES).map((k) => cache.delete(k)));
      }
    } catch {
      // Ignore pruning errors
    }
  }, 2000);
};
const SHARE_TARGET_CACHE = 'obuy-share-target-v1';

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

// Install: Pre-cache core app shell and activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

// Activate: Clean up older cache versions and claim open clients immediately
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
              name !== SHARE_TARGET_CACHE
            ) {
              return caches.delete(name);
            }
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
          if (res && res.status === 200 && url.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put('/index.html', copy));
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
            caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy)).then(pruneAssetCache);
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
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then(async (cache) => {
              await cache.put(request, copy);
              const keys = await cache.keys();
              if (keys.length > MAX_RUNTIME_ENTRIES) {
                await Promise.all(keys.slice(0, keys.length - MAX_RUNTIME_ENTRIES).map((k) => cache.delete(k)));
              }
            });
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
    badge: '/icons/icon-192.png',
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
      if (hasVisibleMatchingClient) return;

      await self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon || '/icons/icon-192.png',
        badge: payload.badge || '/icons/icon-192.png',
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
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of allClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(targetUrl);
            } catch {
              // Ignore navigate restriction
            }
          }
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});

/*
 * CoopLumen service worker.
 *
 * 1. Offline app shell. On install it precaches a small shell (the offline
 *    page, the manifest and the app icons). While running it caches the
 *    build's content-hashed static assets (`/_next/static/`) and icons
 *    cache-first, so a repeat visit can render without the network. Page
 *    navigations are network-first and fall back to `/offline.html` when the
 *    network is unreachable.
 *
 *    It deliberately does NOT cache: API calls (`/api/`), non-GET requests,
 *    cross-origin requests, or HTML pages. Pages and API responses carry
 *    per-user, session-bound data (balances, loans, members) that must never be
 *    served stale or to a different user on a shared device.
 *
 * 2. Web Push. It shows a notification when a push message arrives and
 *    focuses (or opens) the app when one is clicked.
 *
 * Push payload (JSON): { "title": string, "body": string, "url": string, "tag": string }
 * Every field is optional; missing ones fall back to the defaults below.
 *
 * Bump CACHE_VERSION to drop every cache an older worker created.
 */
const CACHE_VERSION = 'v1';
const SHELL_CACHE = 'cooplumen-shell-' + CACHE_VERSION;
const ASSET_CACHE = 'cooplumen-assets-' + CACHE_VERSION;
const OFFLINE_URL = '/offline.html';
const OPTIONAL_SHELL_URLS = ['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  // The offline page is required; the rest is best effort so one missing file
  // cannot block the worker from installing.
  event.waitUntil(
    (async () => {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(SHELL_CACHE);
        await cache.add(OFFLINE_URL);
        await Promise.all(OPTIONAL_SHELL_URLS.map((url) => cache.add(url).catch(() => undefined)));
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      if (typeof caches !== 'undefined') {
        const keep = [SHELL_CACHE, ASSET_CACHE];
        const names = await caches.keys();
        await Promise.all(
          names
            .filter((name) => name.startsWith('cooplumen-') && !keep.includes(name))
            .map((name) => caches.delete(name))
        );
      }
      await self.clients.claim();
    })()
  );
});

/** Static files that are safe to serve from cache: hashed build output and icons. */
function isCacheableAsset(url) {
  return url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/');
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  // Only complete, same-origin successes; never cache an error page as an asset.
  if (response && response.status === 200 && response.type === 'basic') {
    cache.put(request, response.clone());
  }
  return response;
}

async function navigationWithOfflineFallback(request) {
  try {
    return await fetch(request);
  } catch {
    const cached = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE });
    return (
      cached ||
      new Response('You are offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (typeof caches === 'undefined' || request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigationWithOfflineFallback(request));
    return;
  }

  if (isCacheableAsset(url)) {
    event.respondWith(cacheFirst(request));
  }
});

function parsePayload(event) {
  if (!event.data) return {};
  try {
    const parsed = event.data.json();
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return { body: event.data.text() };
  }
}

/** Only same-origin paths may be opened from a notification. */
function safeUrl(value) {
  if (typeof value !== 'string') return '/';
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : '/';
  } catch {
    return '/';
  }
}

self.addEventListener('push', (event) => {
  const payload = parsePayload(event);
  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'CoopLumen';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof payload.body === 'string' ? payload.body : '',
      tag: typeof payload.tag === 'string' ? payload.tag : undefined,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: safeUrl(payload.url) },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});

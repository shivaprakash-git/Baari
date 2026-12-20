/* Baari 3.0 Service Worker: caches app shell & static assets ONLY.
 * Private API responses are NEVER cached here — use explicit IndexedDB Pocket Pass instead.
 */
const CACHE_NAME = 'baari-shell-v2';
const SHELL_URLS = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache private or live API responses inside Service Worker Cache Storage.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/tokens/') ||
    url.pathname.startsWith('/queues/') ||
    url.pathname.startsWith('/visits/') ||
    url.pathname.startsWith('/hospitals/')
  ) {
    return;
  }

  // Navigation requests fall back to cached shell for instant offline launch
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/index.html', { ignoreVary: true }).then((r) => r || caches.match('/', { ignoreVary: true })))
    );
    return;
  }

  // Stale-while-revalidate for static assets
  if (url.pathname.startsWith('/assets/') || url.pathname.endsWith('.svg')) {
    event.respondWith(
      caches.match(req, { ignoreVary: true }).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined);
            }
            return res;
          })
          .catch(() => Response.error());
      })
    );
  }
});

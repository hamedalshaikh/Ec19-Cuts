// Minimal Service Worker enabling Chrome / Edge PWA Install for Ec19 Cuts.
// Always uses network-first for HTML & API requests so short links and redirects stay live.
const CACHE_NAME = 'ec19-cuts-shell-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'])
    ).catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API calls or dynamic redirect slugs
  if (url.pathname.startsWith('/api/')) return;
  if (
    url.pathname !== '/' &&
    url.pathname !== '/manifest.webmanifest' &&
    !url.pathname.startsWith('/assets/') &&
    !url.pathname.endsWith('.png') &&
    !url.pathname.endsWith('.svg')
  ) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && url.pathname !== '/') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => undefined);
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || Response.error()))
  );
});

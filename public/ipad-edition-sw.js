/* LibreTV iPad Edition: offline navigation fallback only.
 * Never cache API responses, accounts, watch pages, streams or personal data.
 * This worker deliberately does not pretend that video playback works offline.
 */
const CACHE_NAME = 'libretv-ipad-offline-v1';
const CACHE_PREFIX = 'libretv-ipad-offline-v';
const FALLBACK_URL = '/ipad-edition-offline.html';
const inEditionScope = (path) => path === '/ipad-edition' || path.startsWith('/ipad-edition/');

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.add(FALLBACK_URL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !inEditionScope(url.pathname)) return;
  event.respondWith(fetch(request).catch(async () =>
    (await caches.match(FALLBACK_URL, { cacheName: CACHE_NAME })) || Response.error()));
});

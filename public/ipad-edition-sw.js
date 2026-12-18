/* LibreTV iPad Edition: offline navigation fallback + immutable static asset cache (P08).
 * - Caches ONLY the generic offline page and fingerprinted `/_next/static/` assets.
 * - Never caches API responses, accounts, watch pages, streams, video or personal data.
 * - This worker deliberately does not pretend that video playback works offline.
 */
const CACHE_PREFIX = 'libretv-ipad-cache-v';
const CACHE_VERSION = 2;
const OFFLINE_CACHE = `${CACHE_PREFIX}${CACHE_VERSION}-offline`;
const STATIC_CACHE = `${CACHE_PREFIX}${CACHE_VERSION}-static`;
const STATIC_MAX_ENTRIES = 160;
const FALLBACK_URL = '/ipad-edition-offline.html';
const LEGACY_PREFIX = 'libretv-ipad-offline-v';
const inEditionScope = (path) => path === '/ipad-edition' || path.startsWith('/ipad-edition/');
const isImmutableStatic = (path) => path.startsWith('/_next/static/');

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(OFFLINE_CACHE).then((cache) => cache.add(FALLBACK_URL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const keep = new Set([OFFLINE_CACHE, STATIC_CACHE]);
    await Promise.all(names
      .filter((name) => (name.startsWith(CACHE_PREFIX) || name.startsWith(LEGACY_PREFIX)) && !keep.has(name))
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function trimStaticCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= STATIC_MAX_ENTRIES) return;
  // Oldest insertions first (Cache Storage keeps insertion order for Request keys).
  await Promise.all(keys.slice(0, keys.length - STATIC_MAX_ENTRIES).map((key) => cache.delete(key)));
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone());
    void trimStaticCache(cache).catch(() => undefined);
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Fingerprinted Next.js assets: cache-first with a bounded, versioned cache.
  if (isImmutableStatic(url.pathname)) {
    event.respondWith(cacheFirstStatic(request).catch(() => fetch(request)));
    return;
  }

  // Navigations inside the iPad Edition: network-first, generic offline fallback only.
  if (request.mode !== 'navigate' || !inEditionScope(url.pathname)) return;
  event.respondWith(fetch(request).catch(async () =>
    (await caches.match(FALLBACK_URL, { cacheName: OFFLINE_CACHE }))
    || (await caches.match(FALLBACK_URL))
    || Response.error()));
});

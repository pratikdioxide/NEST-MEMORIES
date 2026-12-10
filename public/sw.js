const CACHE_VERSION = 'nest-pwa-v1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const THUMB_CACHE = `${CACHE_VERSION}-thumbs`;
const MAX_THUMBS = 160;

const PRECACHE_URLS = [
  '/favicon.svg',
  '/nest-icon.svg',
  '/bg-pattern.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
  '/fonts/figtree.woff2',
  '/fonts/playfair.woff2',
  '/fonts/playfair-italic.woff2',
  '/fonts/caveat.woff2',
];

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
<title>Nest — Offline</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100svh; display: grid; place-items: center;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #0a0a0a; color: #f4f4f2; padding: 24px;
  }
  @media (prefers-color-scheme: light) {
    body { background: #ffffff; color: #0e0e0e; }
    .card { border-color: rgba(14,14,14,0.12); background: #f8f8f7; }
    .btn { background: #0e0e0e; color: #ffffff; }
    .muted { color: #555; }
  }
  .card {
    max-width: 360px; width: 100%; border-radius: 16px; padding: 28px 24px;
    border: 1px solid rgba(255,255,255,0.12); background: #141414; text-align: center;
  }
  .icon { width: 44px; height: 44px; border-radius: 12px; margin: 0 auto 14px; display: block; }
  h1 { margin: 0 0 8px; font-size: 20px; font-weight: 600; }
  .muted { margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #a1a1a1; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center;
    padding: 10px 18px; border-radius: 10px; border: 0; font-size: 14px;
    font-weight: 600; cursor: pointer; background: #f4f4f2; color: #0a0a0a;
  }
</style>
</head>
<body>
  <div class="card">
    <img class="icon" src="/pwa-192x192.png" alt="Nest" />
    <h1>You’re offline</h1>
    <p class="muted">Nest needs a connection to load fresh photos from your archive. Reconnect and try again.</p>
    <button class="btn" onclick="location.reload()">Try again</button>
  </div>
</body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => !key.startsWith(CACHE_VERSION))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'PURGE_THUMB_CACHE') {
    caches.delete(THUMB_CACHE).catch(() => {});
  }
});

async function trimCache(cacheName, maxItems) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxItems) {
      const excess = keys.length - maxItems;
      await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
    }
  } catch {
    // ignore quota errors
  }
}

function isStaticAsset(url) {
  if (url.pathname.startsWith('/_next/static/')) return true;
  if (url.pathname.startsWith('/fonts/')) return true;
  return /\.(?:svg|png|woff2|ico|webp)$/i.test(url.pathname);
}

function isCacheableThumb(url) {
  return url.pathname.startsWith('/api/media/') && url.searchParams.get('thumb') === '1';
}

function isSensitiveApi(url) {
  if (!url.pathname.startsWith('/api/')) return false;
  return !isCacheableThumb(url);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache or intercept sensitive / private / auth / vault API routes
  if (isSensitiveApi(url)) return;

  // Navigation requests: network-first with clean offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        return new Response(OFFLINE_HTML, {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      })
    );
    return;
  }

  // Non-vault photo thumbnails: network-first with strict no-store / X-Nest-Vault bypass
  if (isCacheableThumb(url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const isVault = response.headers.get('X-Nest-Vault') === '1';
          const cc = (response.headers.get('Cache-Control') || '').toLowerCase();
          if (response.ok && !isVault && !cc.includes('no-store')) {
            const copy = response.clone();
            caches.open(THUMB_CACHE)
              .then((cache) => cache.put(request, copy))
              .then(() => trimCache(THUMB_CACHE, MAX_THUMBS))
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return new Response('', { status: 504 });
        })
    );
    return;
  }

  // Static assets (fonts, icons, Next static bundles): stale-while-revalidate
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response.ok) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
  }
});

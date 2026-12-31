const CACHE = 'fundb-mining-v2-8-3';
const FILES = ['./', './index.html', './manifest.webmanifest', './assets/fundb-logo.png', './guardian-v2.mjs'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isAppPage = request.mode === 'navigate' || url.pathname.endsWith('/index.html');
  const isScript = request.destination === 'script' || /\\.(?:m?js)$/i.test(url.pathname);

  // Always refresh the app shell and executable code from the network first.
  // This prevents an old cached module from surviving a staging deployment.
  if (isAppPage || isScript) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then(response => {
          if (response && response.ok && url.origin === self.location.origin) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then(cached => cached || (isAppPage ? caches.match('./index.html') : Promise.reject(new Error('Script unavailable offline')))))
    );
    return;
  }

  // Cache non-executable static assets for faster repeat visits.
  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response && response.ok && url.origin === self.location.origin) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(request, copy));
      }
      return response;
    }))
  );
});

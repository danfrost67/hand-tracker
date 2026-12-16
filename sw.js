// Offline support: serve from cache immediately, refresh the cache in the
// background. A new deploy shows up the next time the app is opened.
const CACHE = 'ht-v2';
const ASSETS = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/db.js', 'js/poker.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const network = caches.open(CACHE).then(cache =>
    fetch(req).then(res => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    }),
  );
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => cached || network),
  );
  e.waitUntil(network.catch(() => {}));
});

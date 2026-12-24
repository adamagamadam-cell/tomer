// Service worker: האפליקציה עובדת גם בלי אינטרנט.
// כשמעדכנים קבצים באתר, מעלים את המספר כאן כדי שהטלפון ימשוך גרסה חדשה.
const CACHE = 'adam-agam-v14';

const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './js/foods.js',
  './js/vendor/zxing.min.js',
  './manifest.json',
  './data/client.json',
  './data/foods.json',
  './img/club.webp',
  './fonts/karantina-hebrew-700.woff2',
  './fonts/karantina-latin-700.woff2',
  './fonts/assistant-hebrew-400.woff2',
  './fonts/assistant-latin-400.woff2',
  './fonts/assistant-hebrew-700.woff2',
  './fonts/assistant-latin-700.woff2',
  './fonts/assistant-hebrew-800.woff2',
  './fonts/assistant-latin-800.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// stale-while-revalidate: מחזירים מהמטמון מיד (מהיר וגם בלי רשת),
// ובמקביל מנסים להביא גרסה עדכנית לפעם הבאה.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // אינסטגרם, וואטסאפ וכו'

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const res = await network;
      if (res) return res;
      if (req.mode === 'navigate') return cache.match('./index.html');
      return new Response('', { status: 504 });
    })
  );
});

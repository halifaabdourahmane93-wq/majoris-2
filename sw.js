// MAJORIS 2.0 — Offline-First PWA Service Worker (works on Android, iPhone & Desktop).
const CACHE = 'majoris-2-v1';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './web/css/jarvis.css',
  './web/icons/icon.svg',
  './web/js/arcCore.js',
  './web/js/voice.js',
  './web/js/transposer.js',
  './web/js/spatialHud.js',
  './web/js/localBrain.js',
  './web/js/main.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request).catch(() => caches.match('./index.html')))
  );
});

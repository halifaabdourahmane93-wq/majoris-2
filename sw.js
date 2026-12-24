const CACHE = 'majoris-2-v5.0';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './web/css/majoris.css',
  './web/icons/icon.svg',
  './web/icons/apple-touch-icon.png',
  './web/icons/icon-192.png',
  './web/icons/icon-512.png',
  './web/icons/icon-maskable-512.png',
  './web/js/arcCore.js',
  './web/js/neuralEngine.js',
  './web/js/llmWorker.js',
  './web/js/voice.js',
  './web/js/ttsWorker.js',
  './web/js/transposer.js',
  './web/js/spatialHud.js',
  './web/js/qr.js',
  './web/js/localBrain.js',
  './web/js/main.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // Strictly skip APIs, cross-origin CDNs, and large model weights (.onnx / .wasm)
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (/\.(?:onnx|wasm|bin|safetensors)$/i.test(url.pathname)) return;

  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('./index.html', copy));
          }
          return res;
        })
        .catch(async () => (await caches.match('./index.html')) || Response.error())
    );
    return;
  }

  // Stale-while-revalidate for same-origin static assets
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request);
      const networkPromise = fetch(e.request)
        .then((res) => {
          if (res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || networkPromise;
    })
  );
});

const CACHE = 'kompas';
const FILES = [
  './', 'style.css', 'app.js', 'backup.js', 'db.js', 'db-worker.js', 'manifest.webmanifest',
  'shared/base.css', 'shared/format.js',
  'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/sqlite3.mjs', 'vendor/sqlite3.wasm', 'vendor/Sortable.min.js',
];
const TORN_PATH = new URL('torn/', self.registration.scope).pathname;
const NETWORK_TIMEOUT_MS = 2500;

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith(TORN_PATH)) return;
  event.respondWith(networkFirst(event.request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const network = fetch(request, { cache: 'no-cache' }).then(async response => {
    if (response.ok) await cache.put(request, response.clone());
    return response;
  });
  const cached = await cache.match(request, { ignoreSearch: true });
  if (!cached) return network;
  const timeout = new Promise(resolve => setTimeout(resolve, NETWORK_TIMEOUT_MS, cached));
  return Promise.race([network.catch(() => cached), timeout]);
}

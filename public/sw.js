/* Poki2 - Free Browser Games Portal — service worker. Cache static shell, network-first HTML. */
// Stamped at build time from the hash of every cache-first file (scripts/build.js
// stampServiceWorker). Do not edit the token by hand: the value below is a
// placeholder that only survives when this file is served without a build.
const CACHE = 'poki2.online-pwa-DEV';
const SHELL = ['/', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png'];
const STATIC = /\.(css|js|png|webp|ico|svg|woff2?|ttf|eot|otf|gif|jpg|jpeg|json)(\?.*)?$/i;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k !== CACHE).map(k => caches.delete(k))
  )).then(() => clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (!req.url.startsWith(self.location.origin)) return;
  const path = new URL(req.url).pathname;
  if (STATIC.test(path) || path.startsWith('/icons/')) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok && res.status < 300) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req).then(res => {
    if (res.ok && res.status < 300) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); }
    return res;
  }).catch(() => caches.match(req).then(hit => hit || caches.match('/'))));
});

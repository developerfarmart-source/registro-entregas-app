const CACHE_PREFIX = 'entrega-shell-';
const CACHE = CACHE_PREFIX+'v178';
const FILES = [
  './', './index.html', './styles.css?v=88', './app.js?v=93', './google-maps-search-loader.js?v=1',
  './drive-backup.js?v=11', './drive-sync.js?v=6', './manifest.webmanifest?v=29',
  '/escala-5x2-atualizado/assets/farmart-logo.webp',
  './install-icon-transparent-192.png', './install-icon-transparent-512.png',
  './app-favicon.ico'
];




self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(path => new Request(path,{cache:'reload'})));
    await self.skipWaiting();
  })());
});




self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});




self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (request.mode === 'navigate') {

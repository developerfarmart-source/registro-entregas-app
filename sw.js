const CACHE='entrega-shell-v51';
const FILES=['./','./index.html','./styles.css?v=32','./app.js?v=36','./manifest.webmanifest?v=27','/escala-5x2-atualizado/assets/farmart-logo.webp','./install-icon-transparent-192.png','./install-icon-transparent-512.png','./app-favicon.ico'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(url.origin!==location.origin)return;event.respondWith(caches.match(event.request).then(cached=>cached||fetch(event.request).then(res=>{if(event.request.method==='GET'&&res.ok){const clone=res.clone();caches.open(CACHE).then(cache=>cache.put(event.request,clone))}return res}).catch(()=>caches.match('./index.html'))))});
































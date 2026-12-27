// Network first, so updates show up at once; cached copy when offline or the connection is slow.
const CACHE = 'focus-notes-v18';
const FILES = ['/', 'style.css', 'welcome.css', 'start.js', 'app.js', 'logic.js', 'drag.js', 'merge.js', 'store.js', 'sync.js', 'help.html', 'help.css', 'icon.svg', 'icon-192.png', 'app.webmanifest'];
const SLOW_MS = 2500;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // The page itself reads what's in its address, such as something shared from another app; the server needn't see it.
  const request = url.pathname === '/' && url.search ? '/' : e.request;
  const network = fetch(request).then(async r => {
    if (r.ok) await (await caches.open(CACHE)).put(request, r.clone());
    return r;
  });
  e.waitUntil(network.catch(() => {}));
  e.respondWith((async () => {
    const cached = await caches.match(request);
    if (!cached) return network;
    const slow = new Promise(ok => setTimeout(ok, SLOW_MS, cached));
    return Promise.race([network.catch(() => cached), slow]);
  })());
});

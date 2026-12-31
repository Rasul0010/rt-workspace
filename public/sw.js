// RT Workspace service worker: makes the site installable and shows push notifications.
// The page itself always comes from the network, so the newest version opens. Its parts (assets/, a new name with every change)
// are kept on the device: the second start does not download them again.
const PARTS = 'rt-parts', MOST = 150;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !u.href.startsWith(self.registration.scope + 'assets/')) return;
  e.respondWith((async () => {
    const c = await caches.open(PARTS).catch(() => null), had = c && await c.match(u.href).catch(() => null);
    if (had) return had;
    const r = await fetch(e.request);
    if (c && r.ok && r.status === 200) {
      const copy = r.clone();
      e.waitUntil((async () => { await c.put(u.href, copy); const all = await c.keys(); await Promise.all(all.slice(0, Math.max(0, all.length - MOST)).map(k => c.delete(k))); })().catch(() => undefined));
    }
    return r;
  })());
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'RT Workspace', {
    body: d.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: d.tag,
    data: { url: d.url || './' },
  }));
});

// Tap → the app opens on that exact request / «Кто даст» row.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const c = list.find(w => w.url.startsWith(self.registration.scope));
    if (c) { c.postMessage({ type: 'rt-open', url }); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});

// Minimal offline shell (NFR-004, U-8). Caches the app shell only; /api/ is strictly network-only.
const CACHE = 'qurba-shell-v3';
const ASSETS = 'qurba-assets-v3';
const PRECACHE = ['/','/launch.js','/icons/qurba-192.png','/icons/qurba-favicon.svg'];
const ASSETS_MAX = 80;
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(PRECACHE.map(path => new Request(path, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => /^qurba-(shell|assets)-/.test(k) && k !== CACHE && k !== ASSETS).map(k => caches.delete(k))))
    .then(() => caches.open(ASSETS))
    .then(() => self.clients.claim()));
});
const trim = c => c.keys().then(keys => Promise.all(keys.slice(0, Math.max(0, keys.length - ASSETS_MAX)).map(k => c.delete(k))));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // always the network: the server decides what each person may see
  if (url.pathname === '/manifest.webmanifest') {
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const preloaded = await caches.match(e.request, { cacheName: CACHE });
      if (preloaded) return preloaded;
      if (!await caches.has(ASSETS)) return fetch(e.request);
      const cache = await caches.open(ASSETS);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const response = await fetch(e.request);
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      // Never cache an HTML SPA fallback or error response under a hashed asset key.
      if (response.ok && !contentType.includes('text/html')) {
        await cache.put(e.request, response.clone()).then(() => trim(cache)).catch(() => undefined);
      }
      return response;
    })());
    return;
  }
  // Only the installed shell belongs to this version. An old in-flight fetch cannot recreate its cache.
  e.respondWith(fetch(e.request).catch(async () => {
    const hit = await caches.match(e.request, { cacheName: CACHE });
    if (hit) return hit;
    if (e.request.mode === 'navigate') return (await caches.match('/', { cacheName: CACHE })) ?? Response.error();
    return Response.error();
  }));
});

// Web Push (FR-036, D-055): the payload is always content-free; the inbox shows the details after a permission check.
self.addEventListener('push', e => {
  let data = { title: 'قُربى', body: 'لديك إشعار جديد', url: '/inbox' };
  try { data = { ...data, ...(e.data ? e.data.json() : {}) }; } catch { /* keep the default text */ }
  // D-131: a dot on the installed app's icon until the inbox is opened (no number: the payload carries none).
  const icon = typeof data.icon === 'string' && /^\/api\/family-apps\/[a-f0-9-]{36}\/icon\/192\.png(\?v=[0-9a-f]{10})?$/i.test(data.icon)
    ? data.icon : '/icons/qurba-192.png';
  const target = ['/inbox', '/inbox#messages', '/notifications'].includes(data.url) ? data.url : '/inbox';
  const badge = self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge().catch(() => undefined) : Promise.resolve();
  e.waitUntil(Promise.all([badge, self.registration.showNotification(data.title, { body: data.body, lang: 'ar', dir: 'rtl', icon, badge: data.icon === icon ? icon : '/icons/qurba-notification-badge.png', tag: 'qurba-inbox', renotify: true, data: { url: target } })]));
});
// D-131: the browser renewed or dropped the subscription; register the new one so the member does not go silent.
self.addEventListener('pushsubscriptionchange', e => {
  const b64 = s => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
  e.waitUntil(fetch('/api/push/config').then(r => r.json()).then(async cfg => {
    if (!cfg?.publicKey) return;
    const sub = e.newSubscription ?? await self.registration.pushManager.subscribe({
      userVisibleOnly: true, applicationServerKey: b64(cfg.publicKey),
    });
    await fetch('/api/push/subscribe', {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...sub.toJSON(), oldEndpoint: e.oldSubscription?.endpoint }),
    });
  }).catch(() => undefined));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = ['/inbox', '/inbox#messages', '/notifications'].includes(e.notification.data?.url) ? e.notification.data.url : '/inbox';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async list => {
    const current = list.find(client => new URL(client.url).origin === self.location.origin);
    if (current) {
      const navigated = await current.navigate(url);
      if (navigated) return navigated.focus();
    }
    return self.clients.openWindow(url);
  }));
});

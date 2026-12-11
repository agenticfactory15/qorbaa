// Minimal offline shell (NFR-004, U-8). Caches the app shell only; /api/ is strictly network-only.
const CACHE = 'qurba-shell-v3';
const ASSETS = 'qurba-assets-v2';
const ASSETS_MAX = 80;
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/launch.js', '/icons/qurba-192.png', '/icons/qurba-favicon.svg'])));
  self.skipWaiting();
});
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== ASSETS).map(k => caches.delete(k)))));
  self.clients.claim();
});
const trim = c => c.keys().then(keys => Promise.all(keys.slice(0, Math.max(0, keys.length - ASSETS_MAX)).map(k => c.delete(k))));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // always the network: the server decides what each person may see
  if (url.pathname === '/manifest.webmanifest') {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(ASSETS).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      // Never cache an HTML SPA fallback or error response under hashed /assets/ keys (U-8 recovery).
      if (r.ok && !ct.includes('text/html')) c.put(e.request, r.clone()).then(() => trim(c));
      return r;
    }))));
    return;
  }
  // Pages: the network first; without it, the saved page (or the app's start page for a page never opened).
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && e.request.mode === 'navigate' && url.pathname === '/') { const copy = r.clone(); caches.open(CACHE).then(c => c.put('/', copy)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('/') : Response.error()))));
});

// Web Push (FR-036, D-055): the payload is always content-free; the inbox shows the details after a permission check.
self.addEventListener('push', e => {
  let data = { title: 'قُربى', body: 'لديك إشعار جديد', url: '/inbox' };
  try { data = { ...data, ...(e.data ? e.data.json() : {}) }; } catch { /* keep the default text */ }
  // D-131: a dot on the installed app's icon until the inbox is opened (no number: the payload carries none).
  const badge = self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge().catch(() => undefined) : Promise.resolve();
  e.waitUntil(Promise.all([badge, self.registration.showNotification(data.title, { body: data.body, lang: 'ar', dir: 'rtl', icon: '/icons/qurba-192.png', badge: '/icons/qurba-notification-badge.png', tag: 'qurba-inbox', renotify: true, data: { url: data.url } })]));
});
// D-131: the browser renewed or dropped the subscription; register the new one so the member does not go silent.
self.addEventListener('pushsubscriptionchange', e => {
  const b64 = s => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
  e.waitUntil(fetch('/api/push/config').then(r => r.json()).then(cfg => cfg && cfg.publicKey
    ? self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.publicKey) })
      .then(sub => fetch('/api/push/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sub.toJSON()) }))
    : undefined).catch(() => undefined));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/inbox';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => { for (const c of list) if ('focus' in c) { c.navigate(url); return c.focus(); } return self.clients.openWindow(url); }));
});

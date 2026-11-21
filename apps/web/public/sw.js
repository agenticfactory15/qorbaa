// Minimal offline shell (NFR-004). Caches the app shell only; data caching comes with the API.
const CACHE = 'qurba-shell-v1';
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', '/manifest.webmanifest']))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request).then(r => r || caches.match('/'))));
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

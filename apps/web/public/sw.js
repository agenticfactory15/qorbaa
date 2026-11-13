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
  e.waitUntil(self.registration.showNotification(data.title, { body: data.body, lang: 'ar', dir: 'rtl', icon: '/icons/qurba-app-icon.svg', data: { url: data.url } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/inbox';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => { for (const c of list) if ('focus' in c) { c.navigate(url); return c.focus(); } return self.clients.openWindow(url); }));
});

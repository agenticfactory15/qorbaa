import { isInAppBrowser } from '../auth/api';

// D-131: bringing members to turn on notifications on their device, without nagging. Everything the screens need about
// push on this device lives here: where the device stands, turning it on (only ever from the member's own tap, never on
// page load), keeping a lost subscription alive, and the rules for when to ask again.

export type PushState =
  | 'loading'
  | 'server_off'      // Qurba has no push keys yet
  | 'unsupported'     // this browser has no Web Push
  | 'in_app'          // opened inside WhatsApp or another app's browser
  | 'ios_install'     // iPhone: works only from Qurba added to the home screen
  | 'denied'          // the member (or the browser) blocked it: only the settings can undo it
  | 'off'             // can be turned on with one tap
  | 'on';

export interface PushConfig { enabled: boolean; publicKey: string | null }

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '');
export const isIos = () => /iPhone|iPad|iPod/.test(ua());
export const isAndroid = () => /Android/.test(ua());
/** D-302 (owner report 2026-12-17, Edge): Android with a browser other than Google Chrome (Edge, Samsung Internet, Firefox,
 *  Opera…). Notifications are tested with Chrome there, so these screens suggest installing the app from Chrome. */
export const isAndroidOtherBrowser = () => isAndroid() && (!/Chrome\//.test(ua()) || /EdgA|OPR|SamsungBrowser|YaBrowser|MiuiBrowser|HuaweiBrowser|UCBrowser|Firefox|; wv\)/.test(ua()));
/** D-302 (owner report 2026-12-17, Samsung Internet and Edge): which Android browser this is, for its own install steps
 *  and for analytics (fixed words only). Null off Android. */
export type AndroidBrowser = 'chrome' | 'samsung' | 'edge' | 'other';
export const androidBrowser = (): AndroidBrowser | null =>
  !isAndroid() ? null : /SamsungBrowser/.test(ua()) ? 'samsung' : /EdgA/.test(ua()) ? 'edge' : isAndroidOtherBrowser() ? 'other' : 'chrome';
/** An Android link that opens the same https address in Google Chrome; without Chrome the browser stays on the address. */
export const chromeIntentUrl = (href: string) => {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(u.href)};end`;
};
export const isStandalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToBytes = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };

let cfgCache: Promise<PushConfig> | null = null;
export const pushConfig = () => (cfgCache ??= fetch('/api/push/config').then(r => (r.ok ? r.json() : { enabled: false, publicKey: null }), () => ({ enabled: false, publicKey: null })));
/** Tests only. */
export const resetPushConfig = () => { cfgCache = null; };

async function currentSub(): Promise<PushSubscription | null> {
  try { const reg = await navigator.serviceWorker.getRegistration(); return (await reg?.pushManager.getSubscription()) ?? null; } catch { return null; }
}

/** Where push stands on this device. Never asks the browser for permission. */
export async function pushState(cfg?: PushConfig): Promise<PushState> {
  const c = cfg ?? (await pushConfig());
  if (!c.enabled || !c.publicKey) return 'server_off';
  if (isInAppBrowser(ua())) return 'in_app';
  if (isIos() && !isStandalone()) return 'ios_install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted' && (await currentSub())) return 'on';
  return 'off';
}

const post = (sub: PushSubscription, appId?: string) => fetch('/api/push/subscribe', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ ...sub.toJSON(), standalone: isStandalone(), ...(appId ? { appId } : {}) }),
});

const PENDING_BIND_KEY = 'qurba.push.pending_bind';

/** D-262 / WP7: obtains local OS permission and PushSubscription before registration without network binding. */
export async function enableDeviceLocalPush(): Promise<'on' | 'denied' | 'dismissed' | 'error'> {
  try {
    const c = await pushConfig();
    if (!c.enabled || !c.publicKey || !supported()) return 'error';
    // Already allowed (e.g. in the phone's settings after a refusal): no second system question.
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'dismissed';
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(c.publicKey) }));
    try { localStorage.setItem(PENDING_BIND_KEY, sub.toJSON().endpoint ?? '1'); } catch { /* ignore */ }
    return 'on';
  } catch { return 'error'; }
}

/** WP7: binds pending pre-auth device-local PushSubscription once session is authenticated and eligible. */
export async function bindPendingPush(appId?: string): Promise<boolean> {
  let pending: string | null = null;
  try { pending = localStorage.getItem(PENDING_BIND_KEY); } catch { pending = null; }
  if (!pending) return false;
  try {
    if (!supported()) return false;
    const sub = await currentSub();
    if (!sub) return false;
    const r = await post(sub, appId);
    if (!r.ok) {
      if (r.status === 400 || r.status === 403) {
        try { localStorage.removeItem(PENDING_BIND_KEY); } catch { /* ignore */ }
      }
      return false;
    }
    try { localStorage.removeItem(PENDING_BIND_KEY); } catch { /* ignore */ }
    markAsked('on');
    try { window.dispatchEvent(new Event('qurba:push')); } catch { /* ignore */ }
    return true;
  } catch { return false; }
}

/**
 * Owner report 2026-12-13: a member who never saw the journey's welcome (the founder, a signed-in member) kept his
 * subscription on the device only, so the test notification and his relatives' messages never reached him. Once per
 * session on a family app, a signed-in member's existing subscription is registered for this app; the server still
 * decides eligibility (403 leaves nothing behind). Never asks the browser anything.
 */
// Owner report 2026-12-14: after signing out and in, the device stayed bound to the ended session, so nothing arrived and
// the test said «تعذّر الإرسال». The binding is renewed for the general site too, after every sign-in, and before a test.
export const PUSH_SYNCED_KEY = 'qurba.push.synced';
export async function syncPushRegistration(appId: string | null, force = false): Promise<boolean> {
  const KEY = PUSH_SYNCED_KEY;
  try { if (!force && sessionStorage.getItem(KEY) === (appId ?? 'general')) return false; } catch { /* no session storage: try once per page */ }
  try {
    if (!supported() || Notification.permission !== 'granted') return false;
    const sub = await currentSub();
    if (!sub) return false;
    const r = await post(sub, appId ?? undefined);
    try { sessionStorage.setItem(KEY, appId ?? 'general'); } catch { /* ignore */ }
    if (!r.ok) { if (r.status === 400 || r.status === 403) dropPendingBind(); return false; }
    dropPendingBind();
    try { window.dispatchEvent(new Event('qurba:push')); } catch { /* ignore */ }
    return true;
  } catch { return false; }
}

const PENDING_EXCEPTION_KEY = 'qurba.push.pending_exception';
/** Whether this device still holds a local subscription that waits for eligibility (SA1). */
export const hasPendingBind = () => { try { return !!localStorage.getItem(PENDING_BIND_KEY); } catch { return false; } };
/** #265 P1: a non-eligible outcome cancels the local subscription for this app, so nothing binds it later. */
export const dropPendingBind = () => { try { localStorage.removeItem(PENDING_BIND_KEY); } catch { /* ignore */ } };

/**
 * #265 P1: records the exception now; before the member has a session the server cannot accept it, so it is kept on this
 * device and sent again once he is verified (flushPushException). It never grants anything by itself.
 */
export async function recordPushException(appId: string, reason: 'unsupported' | 'provider_error' | 'accessibility_barrier'): Promise<void> {
  if (await reportPushException(appId, reason)) return;
  try { localStorage.setItem(PENDING_EXCEPTION_KEY, JSON.stringify({ appId, reason })); } catch { /* ignore */ }
}
export async function flushPushException(): Promise<void> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(PENDING_EXCEPTION_KEY); } catch { raw = null; }
  let v: { appId?: unknown; reason?: unknown } | null;
  try { v = JSON.parse(raw ?? 'null') as { appId?: unknown; reason?: unknown } | null; } catch { v = null; }
  if (!v || typeof v.appId !== 'string' || (v.reason !== 'unsupported' && v.reason !== 'provider_error' && v.reason !== 'accessibility_barrier')) return;
  if (await reportPushException(v.appId, v.reason)) { try { localStorage.removeItem(PENDING_EXCEPTION_KEY); } catch { /* ignore */ } }
}

/** SA8 / WP7: records an auditable technical onboarding push exception after bounded failure or unsupported OS. */
export async function reportPushException(
  appId: string,
  reason: 'unsupported' | 'provider_error' | 'accessibility_barrier',
  userAgentFamily?: string,
): Promise<boolean> {
  try {
    const r = await fetch('/api/push/onboarding-exception', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appId, reason, ...(userAgentFamily ? { userAgentFamily } : {}) }),
    });
    return r.ok;
  } catch { return false; }
}

/** Turns push on. Call only from the member's tap: the browser shows its own question once, and a refusal is final. */
export async function enablePush(appId?: string): Promise<'on' | 'denied' | 'error'> {
  try {
    const c = await pushConfig();
    if (!c.enabled || !c.publicKey || !supported()) return 'error';
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'error';
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(c.publicKey) }));
    const r = await post(sub, appId);
    if (!r.ok) return 'error';
    markAsked('on');
    try { window.dispatchEvent(new Event('qurba:push')); } catch { /* ignore */ }
    return 'on';
  } catch { return 'error'; }
}

/**
 * On each app start: if this device already allowed notifications, make sure the server still has its subscription
 * (a new phone, a reinstalled browser or a renewed subscription would otherwise go silent). Never asks anything.
 */
export async function syncPush(appId?: string): Promise<void> {
  try {
    if (!supported() || Notification.permission !== 'granted') return;
    const c = await pushConfig(); if (!c.enabled || !c.publicKey) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(c.publicKey) }));
    await post(sub, appId);
  } catch { /* quiet: the inbox still receives everything */ }
}

/** Sends one test notification to this member's devices. */
export const testPush = () => fetch('/api/push/test', { method: 'POST', credentials: 'same-origin' }).then(r => (r.ok ? r.json() as Promise<{ sent: number }> : { sent: 0 }), () => ({ sent: 0 }));

// ── When to ask (D-131): never on page load, never twice in a day, and less often after each «لاحقًا» ──
const KEY = 'qurba.push.ask';
interface Asked { at: number; later: number; done?: boolean }
const SNOOZE_DAYS = [1, 3, 7, 14, 30];
function read(): Asked { try { return { at: 0, later: 0, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Asked>) }; } catch { return { at: 0, later: 0 }; } }
function write(a: Asked) { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* private mode: this page only */ } }
/** «لاحقًا» pushes the next ask further away: a day, three days, a week, two weeks, then a month. */
export function markAsked(how: 'later' | 'on' | 'shown') {
  const a = read();
  if (how === 'on') write({ ...a, done: true });
  else if (how === 'later') write({ at: Date.now(), later: a.later + 1 });
  else write({ ...a, at: Date.now() });
}
/** #265 P1: notifications were turned on from this device before (so a refusal now means they were revoked later). */
export const pushWasEnabled = () => !!read().done;
export function mayAsk(now = Date.now()): boolean {
  const a = read();
  if (a.done) return false;
  const wait = a.later ? SNOOZE_DAYS[Math.min(a.later, SNOOZE_DAYS.length) - 1]! : 1;
  return now - a.at >= wait * 864e5;
}

/**
 * A screen calls this right after something the member will want to hear back about (a post, an invitation, a
 * challenge, a request): the frame then offers notifications with that reason, if the device can and the rules allow.
 */
export function askPush(reason: string) {
  // Kept for the next page too, for an action that moves on (a new gathering opens its own page).
  try { sessionStorage.setItem(PENDING, reason); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('qurba:ask-push', { detail: reason })); } catch { /* ignore */ }
}
const PENDING = 'qurba.push.pending';
/** The reason left by the previous page, taken once. */
export function takePending(): string | null {
  try { const r = sessionStorage.getItem(PENDING); sessionStorage.removeItem(PENDING); return r; } catch { return null; }
}

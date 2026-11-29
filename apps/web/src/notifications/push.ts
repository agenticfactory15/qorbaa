import { isInAppBrowser } from '../auth/api';
import { isStoreBuild } from '../platform/buildTarget';
import { androidPush, hasAndroidPushBridge } from '../platform/androidPush';

// D-131: bringing members to turn on notifications on their device, without nagging. Everything the screens need about
// push on this device lives here: where the device stands, turning it on (only ever from the member's own tap, never on
// page load), keeping a lost subscription alive, and the rules for when to ask again.

export type PushState =
  | 'loading'
  | 'server_off'      // Qurba has no push keys yet
  | 'native_unavailable' // this store build has no system push transport
  | 'unsupported'     // this browser has no Web Push
  | 'in_app'          // opened inside WhatsApp or another app's browser
  | 'ios_install'     // iPhone: works only from Qurba added to the home screen
  | 'denied'          // the member (or the browser) blocked it: only the settings can undo it
  | 'off'             // can be turned on with one tap
  | 'on';

export interface PushConfig { enabled: boolean; publicKey: string | null; androidEnabled?: boolean }

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '');
export const isIos = () => /iPhone|iPad|iPod/.test(ua());
export const isAndroid = () => /Android/.test(ua());
export const isStandalone = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToBytes = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };

let cfgCache: Promise<PushConfig> | null = null;
export const pushConfig = () => (cfgCache ??= fetch('/api/push/config').then(r => (r.ok ? r.json() : { enabled: false, publicKey: null }), () => ({ enabled: false, publicKey: null })));
/** Tests only. */
export const resetPushConfig = () => { cfgCache = null; };

/** Android 13+: request permission on the first eligible open, without registering a device before sign-in. */
export async function requestAndroidPushOnFirstOpen(): Promise<boolean> {
  try {
    if (!hasAndroidPushBridge() || !(await pushConfig()).androidEnabled) return false;
    const { granted } = await androidPush.requestOnFirstOpen();
    if (granted) window.dispatchEvent(new Event('qurba:push'));
    return granted;
  } catch { return false; }
}

async function currentSub(): Promise<PushSubscription | null> {
  try { const reg = await navigator.serviceWorker.getRegistration(); return (await reg?.pushManager.getSubscription()) ?? null; } catch { return null; }
}

/** Where push stands on this device. Never asks the browser for permission. */
export async function pushState(cfg?: PushConfig): Promise<PushState> {
  if (isStoreBuild) return androidState(cfg);
  const c = cfg ?? (await pushConfig());
  if (!c.enabled || !c.publicKey) return 'server_off';
  if (isInAppBrowser(ua())) return 'in_app';
  if (isIos() && !isStandalone()) return 'ios_install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted' && (await currentSub())) return 'on';
  return 'off';
}

async function androidRegistration(): Promise<string | null> {
  const r = await fetch('/api/push/android', { credentials: 'same-origin' });
  if (!r.ok) return null;
  return (await r.json() as { binding: string | null }).binding;
}

async function androidState(cfg?: PushConfig): Promise<PushState> {
  try {
    if (!hasAndroidPushBridge() || !(cfg ?? await pushConfig()).androidEnabled) return 'native_unavailable';
    const status = await androidPush.status();
    if (!status.configured) return 'native_unavailable';
    if (status.permission === 'denied') return 'denied';
    if (status.permission === 'granted' && status.binding && await androidRegistration() === status.binding) return 'on';
    return 'off';
  } catch { return 'native_unavailable'; }
}

const registerAndroid = (token: string, binding: string) => fetch('/api/push/android', {
  method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, binding }),
});

function enabledOnDevice(): 'on' {
  markAsked('on');
  try { window.dispatchEvent(new Event('qurba:push')); } catch { /* ignore */ }
  return 'on';
}

const post = (sub: PushSubscription) => fetch('/api/push/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...sub.toJSON(), standalone: isStandalone() }) });

/** Turns push on from the member's tap. */
export async function enablePush(): Promise<'on' | 'denied' | 'error'> {
  try {
    const c = await pushConfig();
    if (isStoreBuild) {
      if (!hasAndroidPushBridge() || !c.androidEnabled) return 'error';
      const result = await androidPush.enable();
      if (result.permission !== 'granted') return 'denied';
      if (!(await registerAndroid(result.token, result.binding)).ok) return 'error';
      await androidPush.activate({ binding: result.binding });
      return enabledOnDevice();
    }
    if (!c.publicKey || !supported()) return 'error';
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'error';
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(c.publicKey) }));
    const r = await post(sub);
    if (!r.ok) return 'error';
    return enabledOnDevice();
  } catch { return 'error'; }
}

let androidSync: Promise<void> | null = null;

async function syncAndroidPush(): Promise<void> {
  if (!hasAndroidPushBridge() || !(await pushConfig()).androidEnabled) return;
  const status = await androidPush.status();
  if (!status.configured || status.permission !== 'granted') return;
  if (!status.pendingBinding && (!status.binding || await androidRegistration() !== status.binding)) return;
  const device = await androidPush.refresh();
  if (device.permission !== 'granted' || !(await registerAndroid(device.token, device.binding)).ok) return;
  if (status.pendingBinding) {
    await androidPush.activate({ binding: device.binding });
    enabledOnDevice();
  }
}

/**
 * On each app start: if this device already allowed notifications, make sure the server still has its subscription
 * (a new phone, a reinstalled browser or a renewed subscription would otherwise go silent). Never asks anything.
 */
export async function syncPush(): Promise<void> {
  try {
    if (isStoreBuild) {
      await (androidSync ??= syncAndroidPush().finally(() => { androidSync = null; }));
      return;
    }
    if (!supported() || Notification.permission !== 'granted') return;
    const c = await pushConfig(); if (!c.enabled || !c.publicKey) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(c.publicKey) }));
    await post(sub);
  } catch { /* quiet: the inbox still receives everything */ }
}

/** Sends one test notification to this member's devices. */
export const testPush = () => fetch(isStoreBuild ? '/api/push/android/test' : '/api/push/test', { method: 'POST', credentials: 'same-origin' }).then(r => (r.ok ? r.json() as Promise<{ sent: number }> : { sent: 0 }), () => ({ sent: 0 }));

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

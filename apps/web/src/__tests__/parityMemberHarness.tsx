// Shared harness of the ParityMember*.test.tsx acceptance tests (P1, the relative's journey in a family app, D-273).
// Written by the test author BEFORE implementation; the implementer must not edit it. It is not a test file itself.
//
// Nothing here knows the implementation: the journey is driven through the existing public entry <Root path=…/> with the
// host's branding applied (as main.tsx does after GET /api/family-apps/by-host), a mocked `fetch` that speaks the REAL
// endpoint shapes (join/*, invites/*, push/*, family-apps/*, auth/me), and the browser capabilities the journey depends on
// (display-mode standalone, user agent, Notification, PushManager, service worker, beforeinstallprompt).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { Root } from '../Root';
import { applyHostBranding, resetHostBranding, type HostBrandingInput } from '../family-apps/branding';
import { resetPushConfig } from '../notifications/push';
import { resetSignedIn } from '../frame/AppFrame';

export const APP_ID = '22222222-2222-4222-8222-222222222222';
export const OTHER_APP_ID = '44444444-4444-4444-8444-444444444444';
export const CENTRAL = 'https://qorbaa.com';
export const SLUG = 'almhmd';
export const FAMILY_NAME = 'المحمد';
export const APP_NAME = 'تطبيق عائلة المحمد';
export const NOTIF_NAME = 'عائلة المحمد';
export const WELCOME = 'مجتمع عائلة المحمد في جوالاتنا';
export const PERSONAL_TOKEN = 'inv-faisal';
export const FAMILY_PATH = `/f/${SLUG}`;
export const PERSONAL_PATH = `/i/${PERSONAL_TOKEN}`;
/** The 3 wrong answers allowed by the prototype's safe question. */
export const QUESTION = 'ما اسم جدتك لأبيك؟';
export const SLOW = { timeout: 4000 };

export type Device = 'android' | 'iphone' | 'iphone_old' | 'desktop' | 'whatsapp_android' | 'whatsapp_iphone';
const UA: Record<Device, string> = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  iphone_old: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.8 Mobile/15E148 Safari/604.1',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  whatsapp_android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36',
  whatsapp_iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/24.8.80',
};

export interface Call { method: string; path: string; body: any; seq: number }
type Handler = (c: Call) => unknown;

export interface Opts {
  device?: Device;
  /** The family's active invite code the host reports (owner report 2026-12-13). */
  inviteSlug?: string | null;
  /** The app is opened from its home-screen icon (display-mode: standalone). */
  installed?: boolean;
  /** FamilyAppPublic.mandatoryPush. */
  mandatory?: boolean;
  coBranded?: boolean;
  hiddenModules?: string[];
  /** join/link overview.stats.total: how big the family's tree is. */
  treeSize?: number;
  /** Notification.permission at the start. */
  permission?: NotificationPermission;
  /** What the OS permission dialog answers when the member taps «فعّل الإشعارات». */
  permissionAnswer?: 'granted' | 'denied';
  /** Number of PushManager.subscribe() calls that fail (the provider is down) before it starts to work. */
  subscribeFailures?: number;
  /** The member already allowed notifications on this device earlier (a local subscription exists, SA1: not bound yet). */
  pushDone?: boolean;
  signedIn?: boolean;
}

export interface World {
  opts: Opts;
  app: HostBrandingInput;
  calls: Call[];
  signedIn: boolean;
  on: (key: string, h: Handler) => void;
  find: (method: string, path: string | RegExp) => Call[];
  /** Index (seq) of the first call matching, or -1. */
  seqOf: (method: string, path: string | RegExp) => number;
  render: (path: string, search?: string) => void;
  push: { requestPermission: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn>; notification: { permission: NotificationPermission } };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function familyApp(o: Opts = {}): HostBrandingInput {
  return {
    centralOrigin: CENTRAL,
    id: APP_ID,
    subdomainLabel: SLUG,
    coBranded: o.coBranded ?? false,
    mandatoryPush: o.mandatory ?? false,
    hiddenModules: o.hiddenModules ?? [],
    ...(o.inviteSlug !== undefined ? { inviteSlug: o.inviteSlug } : {}),
    branding: {
      name: APP_NAME, shortName: FAMILY_NAME, description: 'تطبيق عائلة المحمد', themeColor: '#1f6f5c', backgroundColor: '#f7f3ea',
      theme: 1, logoMode: 'name', welcome: WELCOME, notifName: NOTIF_NAME, cover: 0,
    },
  };
}

const fakeSub = { toJSON: () => ({ endpoint: 'https://push.example.test/send/member-1', keys: { p256dh: 'p256dh-test', auth: 'auth-test' } }) };

/** Installs the whole fake world (browser capabilities + API) and returns its handle. Call once per test, before rendering. */
export function boot(o: Opts = {}): World {
  const opts: Opts = { device: 'android', ...o };
  const device = opts.device!;
  const calls: Call[] = [];
  const routes = new Map<string, Handler>();
  let seq = 0;
  const app = familyApp(opts);

  // ── the device ──
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => UA[device] });
  const standalone = !!opts.installed;
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: standalone && /iphone/.test(device) ? true : undefined });
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: standalone && /display-mode:\s*standalone/.test(q), media: q, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });

  // ── push in the browser ──
  const notification = { permission: opts.permission ?? 'default' as NotificationPermission };
  const requestPermission = vi.fn(async () => { notification.permission = opts.permissionAnswer ?? 'granted'; return notification.permission; });
  // Lead fix #265: Object.assign copies a getter's value once; define it so a later grant is seen.
  const NotificationStub = Object.assign(function Notification() { /* present */ }, { requestPermission });
  Object.defineProperty(NotificationStub, 'permission', { get: () => notification.permission, configurable: true });
  vi.stubGlobal('Notification', NotificationStub);
  vi.stubGlobal('PushManager', function PushManager() { /* present */ });
  let failures = opts.subscribeFailures ?? 0;
  let sub: typeof fakeSub | null = opts.pushDone ? fakeSub : null;
  const pm = {
    getSubscription: vi.fn(async () => sub),
    subscribe: vi.fn(async () => { if (failures > 0) { failures -= 1; throw new Error('push service unavailable'); } sub = fakeSub; return fakeSub; }),
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager: pm }), getRegistration: async () => ({ pushManager: pm }) } });
  if (opts.pushDone) {
    notification.permission = 'granted';
    // push.ts keeps «a local subscription that is not bound to an account yet» under this key.
    localStorage.setItem('qurba.push.pending_bind', fakeSub.toJSON().endpoint);
  }

  // ── the API (real shapes) ──
  const world: World = {
    opts, app, calls, signedIn: !!opts.signedIn,
    on: (key, h) => { routes.set(key, h); },
    find: (method, path) => calls.filter(c => c.method === method && (typeof path === 'string' ? c.path === path : path.test(c.path))),
    seqOf: (method, path) => world.find(method, path)[0]?.seq ?? -1,
    render: (path, search = '') => { render(<Root path={path} search={search} />); },
    push: { requestPermission, subscribe: pm.subscribe, notification },
  };
  const total = opts.treeSize ?? 248;
  const defaults: Record<string, Handler> = {
    'GET /api/auth/me': () => (world.signedIn ? { signedIn: true, password: null, google: false } : json({ error: 'unauthenticated' }, 401)),
    'GET /api/family-apps/by-host': () => app,
    'GET /api/push/config': () => ({ enabled: true, publicKey: 'BAAA' }),
    'POST /api/push/subscribe': () => ({ ok: true }),
    'POST /api/push/onboarding-exception': () => ({ ok: true }),
    'GET /api/public/stats': () => ({ people: 10 }),
    [`GET /api/join/link/family:${SLUG}`]: () => ({ family: FAMILY_NAME, count: total, overview: { tribe: null, about: null, stats: { total, men: Math.floor(total / 2), women: Math.ceil(total / 2), alive: total, deceased: 0, registered: 17 } } }),
    'GET /api/join/status': () => (world.signedIn ? { state: 'none', name: null, yes: 0, required: 0, asked: false, canRetry: false, hasPerson: false } : json({ error: 'unauthenticated' }, 401)),
    'GET /api/join/eligibility': () => (world.signedIn ? { apps: [], eligibleApps: [], primaryAppId: null, hierarchyCorrupt: false } : json({ error: 'unauthenticated' }, 401)),
    'POST /api/join/match': () => ({ match: 'one' }),
    'POST /api/join/claim': () => ({ state: 'question', token: 'claim-token-1', attempt: 1, question: 1, total: 3, prompt: QUESTION }),
    'POST /api/join/answer': () => { world.signedIn = true; return { state: 'verified' }; },
    'POST /api/family-apps/:id/signal': () => ({ firstInstallAt: null, firstExposedAt: null }),
    'PUT /api/account/selected-app': () => ({ selectedAppId: APP_ID }),
  };
  for (const [k, v] of Object.entries(defaults)) routes.set(k, v);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://almhmd.qorbaa.com');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = decodeURIComponent(url.pathname);
    let body: any;
    try { body = init?.body ? JSON.parse(String(init.body)) : undefined; } catch { body = undefined; }
    const call: Call = { method, path, body, seq: seq++ };
    calls.push(call);
    const key = routes.has(`${method} ${path}`) ? `${method} ${path}` : /^\/api\/family-apps\/[^/]+\/signal$/.test(path) && method === 'POST' ? 'POST /api/family-apps/:id/signal' : '';
    const h = key ? routes.get(key) : undefined;
    if (!h) return json({ error: 'not_found' }, 404);
    const r = await h(call);
    return r instanceof Response ? r : json(r);
  }));

  applyHostBranding(app);
  return world;
}

/** The standard tear-down: call from afterEach. */
export function tearDown() {
  cleanup();
  resetHostBranding();
  resetPushConfig();
  resetSignedIn();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  delete (globalThis as { __frameFetch?: boolean }).__frameFetch;
}

/** A `beforeinstallprompt` event as Chrome on Android fires it. */
export function installPromptEvent(outcome: 'accepted' | 'dismissed') {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  const prompt = vi.fn(async () => undefined);
  e.prompt = prompt;
  e.userChoice = Promise.resolve({ outcome });
  return { event: e, prompt };
}

export const heading = (name: string | RegExp) => screen.findByRole('heading', { name }, SLOW);
export const noHeading = (name: string | RegExp) => screen.queryByRole('heading', { name });
export const btn = (name: string | RegExp) => screen.findByRole('button', { name });
export const link = (name: string | RegExp) => screen.findByRole('link', { name });
/** Something the member can tap: a button or a link with that name. */
export async function tappable(name: string | RegExp): Promise<HTMLElement> {
  const el = await screen.findByText((_, node) => !!node && /^(BUTTON|A)$/.test(node.tagName) && (typeof name === 'string' ? (node.textContent ?? '').replace(/\s+/g, ' ').trim() === name : name.test(node.textContent ?? '')), undefined, SLOW);
  return el;
}
export async function tap(name: string | RegExp) { fireEvent.click(await tappable(name)); }
export async function fill(label: string | RegExp, value: string) { fireEvent.change(await screen.findByLabelText(label, undefined, SLOW), { target: { value } }); }
export const text = (re: RegExp | string) => screen.findByText(re, undefined, SLOW);
export const hasTappable = (name: string | RegExp) => screen.queryByText((_, node) => !!node && /^(BUTTON|A)$/.test(node.tagName) && (typeof name === 'string' ? (node.textContent ?? '').replace(/\s+/g, ' ').trim() === name : name.test(node.textContent ?? ''))) !== null;

// ── the journey, as one helper per stage (every stage waits for the prototype's own title) ──
/** The member opens the family link from the installed app, notifications already done: lands on «لنتعرف عليك». */
export async function toVerify(extra: Opts = {}) {
  const w = boot({ installed: true, pushDone: true, ...extra });
  w.render(FAMILY_PATH);
  await heading('لنتعرف عليك');
  return w;
}
export async function searchMyPlace(first = 'فيصل', father = 'عبدالرحمن') {
  await fill('اسمك الأول', first);
  await fill('اسم والدك', father);
  await tap('ابحث عن مكاني');
}
export async function toChallenge(extra: Opts = {}) {
  const w = await toVerify(extra);
  await searchMyPlace();
  await heading('وجدنا مكانًا مطابقًا لاسمك');
  return w;
}
export async function answerQuestion(answer: string) {
  await fill(QUESTION, answer);
  await tap('تأكيد');
}
export async function toSaveAccount(extra: Opts = {}) {
  const w = await toChallenge(extra);
  await answerQuestion('منيرة');
  await heading('احفظ حسابك');
  return w;
}
/** Verified, account step skipped: lands on «نتأكد من مكانك…» and then on the outcome. */
export async function toOutcome(configure: (w: World) => void, extra: Opts = {}) {
  const w = await toSaveAccount(extra);
  configure(w);
  await tap('لاحقًا');
  return w;
}
export const eligibleFor = (...ids: string[]) => (w: World) => {
  const apps = ids.map(id => ({ id, subdomainLabel: id === APP_ID ? SLUG : 'alwadi', coBranded: false, mandatoryPush: false, branding: { name: id === APP_ID ? APP_NAME : id === OTHER_APP_ID ? 'تطبيق عائلة الوادي' : 'تطبيق عائلة الراشد', shortName: id === APP_ID ? FAMILY_NAME : 'الوادي', description: '', themeColor: '#1f6f5c', backgroundColor: '#fff', theme: 1, logoMode: 'name' } }));
  w.on('GET /api/join/eligibility', () => ({ apps, eligibleApps: apps, primaryAppId: null, hierarchyCorrupt: false }));
  w.on('GET /api/join/status', () => ({ state: 'verified', name: 'فيصل بن عبدالرحمن', yes: 0, required: 0, asked: false, canRetry: false, hasPerson: true }));
};
export const pendingConfirm = (w: World) => {
  w.on('GET /api/join/status', () => ({ state: 'pending_confirm', name: 'فيصل بن عبدالرحمن', yes: 0, required: 3, asked: true, canRetry: false, hasPerson: true, wave: 1 }));
};
export const nonLineage = (w: World) => {
  w.on('GET /api/join/status', () => ({ state: 'verified', name: 'تركي بن سالم', yes: 0, required: 0, asked: false, canRetry: false, hasPerson: true }));
};

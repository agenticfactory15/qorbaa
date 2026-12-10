import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askPush, enablePush, markAsked, mayAsk, pushState, resetPushConfig, syncPush, testPush } from '../notifications/push';
import { PushAskSheet } from '../notifications/PushPrompts';
import { NotificationsPage } from '../notifications/Notifications';
import { androidPush } from '../platform/androidPush';
import { invalidateAndroidPushSession } from '../platform/androidPushSession';

const target = vi.hoisted(() => ({ isStoreBuild: false, hasAndroid: false }));
vi.mock('../platform/buildTarget', async importOriginal => ({
  ...await importOriginal<typeof import('../platform/buildTarget')>(),
  get isStoreBuild() { return target.isStoreBuild; },
}));
vi.mock('../platform/androidPush', () => ({
  hasAndroidPushBridge: () => target.hasAndroid,
  androidPush: { status: vi.fn(), enable: vi.fn(), activate: vi.fn(), refresh: vi.fn() },
}));

// D-131: inviting members to turn on notifications, without nagging. Browser push is stubbed (jsdom has none).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const sub = { toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'k', auth: 'a' } }) };
let current: typeof sub | null = null;
function device(permission: NotificationPermission, ua = 'Mozilla/5.0 (Linux; Android 14) Chrome/120') {
  vi.stubGlobal('Notification', { permission, requestPermission: vi.fn(async () => 'granted') });
  vi.stubGlobal('PushManager', function PushManager() { /* present */ });
  const pm = { getSubscription: async () => current, subscribe: async () => (current = sub) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager: pm }), getRegistration: async () => ({ pushManager: pm }) } });
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => ua });
}
const fenceA = 'a'.repeat(64);
const fenceB = 'b'.repeat(64);
beforeEach(() => { vi.resetAllMocks(); invalidateAndroidPushSession(); resetPushConfig(); target.isStoreBuild = false; target.hasAndroid = false; current = null; localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('D-131: where push stands on this device', () => {
  it('server off, iPhone in Safari, denied, off, on', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ enabled: false, publicKey: null })));
    expect(await pushState()).toBe('server_off');
    resetPushConfig(); vi.stubGlobal('fetch', vi.fn(() => reply({ enabled: true, publicKey: 'BAAA' })));
    device('default', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    expect(await pushState()).toBe('ios_install');
    device('default', 'Mozilla/5.0 (iPhone) WhatsApp/2.24');
    expect(await pushState()).toBe('in_app');
    device('denied'); expect(await pushState()).toBe('denied');
    device('default'); expect(await pushState()).toBe('off');
    device('granted'); expect(await pushState()).toBe('off'); // allowed, but this device has no subscription yet
    current = sub; expect(await pushState()).toBe('on');
  });

  it('asks again less often after each «لاحقًا», and never once on', () => {
    const day = 864e5, t0 = Date.now();
    expect(mayAsk(t0)).toBe(true);
    markAsked('later'); expect(mayAsk(t0 + 0.5 * day)).toBe(false); expect(mayAsk(t0 + 1.1 * day)).toBe(true);
    markAsked('later'); expect(mayAsk(t0 + 2 * day)).toBe(false); expect(mayAsk(t0 + 3.1 * day)).toBe(true);
    markAsked('on'); expect(mayAsk(t0 + 400 * day)).toBe(false);
  });
});

describe('D-131: the ask after an action', () => {
  it('shows the action\'s own reason; one tap turns push on and registers this device', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('/api/push/config') ? reply({ enabled: true, publicKey: 'BAAA' }) : reply({ ok: true }));
    vi.stubGlobal('fetch', fetch); device('default');
    render(<PushAskSheet />);
    act(() => askPush('نُخبرك حين يعلّق أقاربك على ما نشرت'));
    expect(await screen.findByRole('dialog', { name: 'نُخبرك حين يعلّق أقاربك على ما نشرت' })).toBeTruthy();
    expect(screen.getByText(/دون أسماء أو تفاصيل/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'فعّل التنبيهات' }));
    expect(await screen.findByText('فُعّلت التنبيهات على هذا الجهاز.')).toBeTruthy();
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/api/push/subscribe'))).toBe(true);
    expect(mayAsk(Date.now() + 1e12)).toBe(false);
  });

  it('«لاحقًا» closes it, and it is not shown again the same day', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ enabled: true, publicKey: 'BAAA' }))); device('default');
    render(<PushAskSheet />);
    act(() => askPush('سبب'));
    fireEvent.click(await screen.findByRole('button', { name: 'لاحقًا' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => askPush('سبب آخر'));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('nothing is shown when Qurba has no push yet, and the iPhone gets the home-screen steps instead of a button', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ enabled: false, publicKey: null }))); device('default');
    const { unmount } = render(<PushAskSheet />);
    act(() => askPush('سبب'));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
    unmount(); resetPushConfig(); localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(() => reply({ enabled: true, publicKey: 'BAAA' })));
    device('default', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    render(<PushAskSheet />);
    act(() => askPush('سبب'));
    expect(await screen.findByText(/«إضافة إلى الشاشة الرئيسية»/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull();
  });

  it('a reason left by the previous page is shown on the next', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ enabled: true, publicKey: 'BAAA' }))); device('default');
    sessionStorage.setItem('qurba.push.pending', 'نُخبرك حين يردّ أقاربك على دعوتك');
    render(<PushAskSheet />);
    expect(await screen.findByRole('dialog', { name: 'نُخبرك حين يردّ أقاربك على دعوتك' })).toBeTruthy();
  });
});

describe('D-131: «التنبيهات»', () => {
  it('does not ask permission, fetch a device token, or register on first sync', async () => {
    target.isStoreBuild = true;
    target.hasAndroid = true;
    vi.mocked(androidPush.status).mockResolvedValue({ configured: true, permission: 'prompt', binding: '' });
    const fetch = vi.fn(() => reply({ enabled: false, publicKey: null, androidEnabled: true }));
    vi.stubGlobal('fetch', fetch);

    await syncPush();

    expect(androidPush.enable).not.toHaveBeenCalled();
    expect(androidPush.refresh).not.toHaveBeenCalled();
    expect(fetch.mock.calls).toEqual([['/api/push/config']]);
  });

  it('asks for Android permission only after a tap and registers the phone without Web Push', async () => {
    target.isStoreBuild = true;
    target.hasAndroid = true;
    vi.mocked(androidPush.status).mockResolvedValue({ configured: true, permission: 'prompt', binding: '' });
    vi.mocked(androidPush.activate).mockImplementation(async ({ binding }) => {
      vi.mocked(androidPush.status).mockResolvedValue({ configured: true, permission: 'granted', binding });
    });
    vi.mocked(androidPush.enable).mockResolvedValue({
      permission: 'granted', token: 'synthetic-android-token', binding: 'synthetic-binding',
    });
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/api/push/config')
      ? reply({ enabled: false, publicKey: null, androidEnabled: true })
      : url.endsWith('/test') ? reply({ sent: 1 }) : reply({ ok: true, binding: 'synthetic-binding', sessionFence: fenceA }));
    vi.stubGlobal('fetch', fetch);
    render(<NotificationsPage />);
    const enable = await screen.findByRole('button', { name: 'فعّل التنبيهات' });
    expect(androidPush.enable).not.toHaveBeenCalled();
    fireEvent.click(enable);
    const test = await screen.findByRole('button', { name: 'أرسل تنبيهًا تجريبيًا' });
    expect(fetch).toHaveBeenCalledWith('/api/push/android', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ token: 'synthetic-android-token', binding: 'synthetic-binding', sessionFence: fenceA }),
    }));
    expect(androidPush.activate).toHaveBeenCalledWith({ binding: 'synthetic-binding' });
    fireEvent.click(test);
    expect(await screen.findByText(/أُرسل تنبيه تجريبي/)).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith('/api/push/android/test', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ sessionFence: fenceA }),
    }));
  });

  it('explains the inbox in the store app even when browser push is enabled', async () => {
    target.isStoreBuild = true;
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/push/config') ? reply({ enabled: true, publicKey: 'BAAA' }) : reply(null, 401)));
    device('default');
    render(<NotificationsPage />);
    expect(await screen.findByText(/تنبيهات النظام غير متاحة في هذه النسخة/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull();
    expect(Notification.requestPermission).not.toHaveBeenCalled();
  });

  it('when on: says so and sends a test notification', async () => {
    current = sub;
    const fetch = vi.fn((url: string) => url.endsWith('/api/push/config') ? reply({ enabled: true, publicKey: 'BAAA' }) : url.endsWith('/api/push/test') ? reply({ sent: 1 }) : reply({ joins: true, news: true, comments: true, corrections: true, aid: true, games: true }));
    vi.stubGlobal('fetch', fetch); device('granted');
    render(<NotificationsPage />);
    expect(await screen.findByText('التنبيهات مفعّلة على هذا الجهاز')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أرسل تنبيهًا تجريبيًا' }));
    expect(await screen.findByText(/أُرسل تنبيه تجريبي/)).toBeTruthy();
  });
  it('when blocked: the way to allow it on this phone', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/push/config') ? reply({ enabled: true, publicKey: 'BAAA' }) : reply(null, 401)));
    device('denied');
    render(<NotificationsPage />);
    expect(await screen.findByText('التنبيهات غير مفعّلة على هذا الجهاز')).toBeTruthy();
    expect(screen.getByText(/«الإشعارات» أو «الأذونات»/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'فعّل التنبيهات' })).toBeNull());
  });
});

describe('D-131: «يحتاجك»', () => {
  it('lists «فعّل التنبيهات» until push is on', async () => {
    const { loadNeeds } = await import('../home/needs');
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/push/config') ? reply({ enabled: true, publicKey: 'BAAA' }) : url.endsWith('/api/me') ? reply({ password: true }) : reply([])));
    device('default');
    expect((await loadNeeds()).find(n => n.id === 'push')).toMatchObject({ act: 'فعّلها', href: '/notifications' });
    current = sub; device('granted');
    expect((await loadNeeds()).find(n => n.id === 'push')).toBeUndefined();
  });
});

describe('Android registration uses one session-scoped lane; no real Firebase', () => {
  const registration = (binding: string) => ({ permission: 'granted' as const, token: 'synthetic-device-token', binding });
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
  };
  function setup() {
    target.isStoreBuild = true;
    target.hasAndroid = true;
    vi.mocked(androidPush.status).mockResolvedValue({ configured: true, permission: 'granted', binding: 'previous' });
    vi.mocked(androidPush.activate).mockResolvedValue(undefined);
    let identity = fenceA;
    const posts: Array<{ token: string; binding: string; sessionFence: string }> = [];
    const postBarrier = deferred<Response>();
    let delayFirstPost = false;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/config')) return reply({ enabled: false, publicKey: null, androidEnabled: true });
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return delayFirstPost && posts.length === 1 ? postBarrier.promise : reply({ ok: true });
      }
      return reply({ binding: identity === fenceA ? 'previous' : null, sessionFence: identity });
    });
    vi.stubGlobal('fetch', fetch);
    return {
      posts, fetch, postBarrier,
      delayFirstPost() { delayFirstPost = true; },
      switchToB() { invalidateAndroidPushSession(); identity = fenceB; },
      invalidateFence() { identity = 'invalid'; },
    };
  }

  it('stale A token after B local auth change never posts or activates', async () => {
    const s = setup();
    const token = deferred<ReturnType<typeof registration>>();
    vi.mocked(androidPush.enable).mockReturnValueOnce(token.promise).mockResolvedValueOnce(registration('new'));
    const old = enablePush();
    await waitFor(() => expect(androidPush.enable).toHaveBeenCalledTimes(1));
    s.switchToB();
    expect(await enablePush()).toBe('on');
    token.resolve(registration('old'));
    expect(await old).toBe('error');
    expect(s.posts).toEqual([{ token: 'synthetic-device-token', binding: 'new', sessionFence: fenceB }]);
    expect(androidPush.activate).toHaveBeenCalledTimes(1);
    expect(androidPush.activate).toHaveBeenCalledWith({ binding: 'new' });
  });

  it('stale A response after B opt-in never activates or emits success', async () => {
    const s = setup();
    const event = vi.fn();
    window.addEventListener('qurba:push', event);
    try {
      s.delayFirstPost();
      vi.mocked(androidPush.enable).mockResolvedValueOnce(registration('old')).mockResolvedValueOnce(registration('new'));
      const old = enablePush();
      await waitFor(() => expect(s.posts).toHaveLength(1));
      s.switchToB();
      expect(await enablePush()).toBe('on');
      s.postBarrier.resolve(new Response('{}'));
      expect(await old).toBe('error');
      expect(s.posts.map(p => [p.binding, p.sessionFence])).toEqual([['old', fenceA], ['new', fenceB]]);
      expect(androidPush.activate).toHaveBeenCalledTimes(1);
    expect(androidPush.activate).toHaveBeenCalledWith({ binding: 'new' });
      expect(event).toHaveBeenCalledTimes(1);
    } finally { window.removeEventListener('qurba:push', event); }
  });

  it('uses only native previous-binding proofs after a conflict on explicit opt-in', async () => {
    setup();
    const register = vi.fn()
      .mockImplementationOnce(() => reply({ error: 'android_binding_conflict' }, 409))
      .mockImplementationOnce(() => reply({ error: 'android_binding_conflict' }, 409))
      .mockImplementation(() => reply({ ok: true }));
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/config')) return reply({ androidEnabled: true });
      if (init?.method === 'POST') return register(JSON.parse(String(init.body)));
      return reply({ binding: null, sessionFence: fenceB });
    }));
    vi.mocked(androidPush.enable).mockResolvedValue({
      ...registration('fresh'), previousBindings: ['retired-active', 'retired-pending'],
    });

    await syncPush();
    expect(register).not.toHaveBeenCalled();
    expect(androidPush.enable).not.toHaveBeenCalled();
    expect(await enablePush()).toBe('on');
    expect(register.mock.calls.map(([request]) => [request.sessionFence, request.binding, request.expectedPreviousBinding]))
      .toEqual([[fenceB, 'fresh', undefined], [fenceB, 'fresh', 'retired-active'], [fenceB, 'fresh', 'retired-pending']]);
    expect(androidPush.activate).toHaveBeenCalledExactlyOnceWith({ binding: 'fresh' });
  });

  it('does not offer a previous binding after an opt-in is superseded', async () => {
    setup();
    const pending = deferred<Response>();
    const register = vi.fn(() => pending.promise);
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/config')) return reply({ androidEnabled: true });
      if (init?.method === 'POST') return register();
      return reply({ binding: null, sessionFence: fenceA });
    }));
    vi.mocked(androidPush.enable).mockResolvedValue({ ...registration('old'), previousBindings: ['retired'] });
    const old = enablePush();
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    invalidateAndroidPushSession();
    pending.resolve(new Response('{}', { status: 409 }));
    expect(await old).toBe('error');
    expect(register).toHaveBeenCalledTimes(1);
    expect(androidPush.activate).not.toHaveBeenCalled();
  });

  it('serializes refresh and opt-in and coalesces duplicate taps', async () => {
    const s = setup();
    const refresh = deferred<ReturnType<typeof registration>>();
    vi.mocked(androidPush.refresh).mockReturnValue(refresh.promise);
    vi.mocked(androidPush.enable).mockResolvedValue(registration('fresh'));
    const sync = syncPush();
    await waitFor(() => expect(androidPush.refresh).toHaveBeenCalledTimes(1));
    const first = enablePush();
    const duplicate = enablePush();
    expect(androidPush.enable).not.toHaveBeenCalled();
    refresh.resolve(registration('previous'));
    expect(await Promise.all([sync, first, duplicate])).toEqual([undefined, 'on', 'on']);
    expect(androidPush.enable).toHaveBeenCalledTimes(1);
    expect(s.posts.map(p => [p.binding, p.sessionFence])).toEqual([['previous', fenceA], ['fresh', fenceA]]);
    expect(androidPush.activate).toHaveBeenCalledTimes(1);
    expect(androidPush.activate).toHaveBeenCalledWith({ binding: 'fresh' });
  });

  it('does not request permission, refresh, or POST on a missing or invalid fence', async () => {
    const s = setup();
    s.invalidateFence();
    expect(await enablePush()).toBe('error');
    await syncPush();
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/config')
      ? reply({ enabled: false, publicKey: null, androidEnabled: true }) : reply({ binding: 'previous' })));
    expect(await enablePush()).toBe('error');
    await syncPush();
    expect(androidPush.enable).not.toHaveBeenCalled();
    expect(androidPush.refresh).not.toHaveBeenCalled();
    expect(s.posts).toEqual([]);
  });

  it('does not auto-authorize a granted device with a different session binding', async () => {
    const s = setup();
    s.switchToB();
    await syncPush();
    expect(androidPush.enable).not.toHaveBeenCalled();
    expect(androidPush.refresh).not.toHaveBeenCalled();
    expect(s.posts).toEqual([]);
  });
});

describe('Android test notifications are session-fenced', () => {
  const local = (binding: string) => ({ configured: true, permission: 'granted' as const, binding });
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
  };
  function onAndroid() {
    target.isStoreBuild = true;
    target.hasAndroid = true;
    vi.mocked(androidPush.status).mockResolvedValue(local('binding-a'));
  }

  it('obtains a fresh no-store proof and sends only the fence once', async () => {
    onAndroid();
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/test')
      ? reply({ sent: 1 }) : reply({ binding: 'binding-a', sessionFence: fenceA }));
    vi.stubGlobal('fetch', fetch);
    expect(await testPush()).toEqual({ sent: 1 });
    expect(fetch.mock.calls).toEqual([
      ['/api/push/android', expect.objectContaining({ cache: 'no-store', credentials: 'same-origin' })],
      ['/api/push/android/test', expect.objectContaining({
        method: 'POST', headers: { 'content-type': 'application/json' },
        credentials: 'same-origin', body: JSON.stringify({ sessionFence: fenceA }),
      })],
    ]);
  });

  it.each([
    { binding: 'binding-a' },
    { binding: 'binding-a', sessionFence: 'invalid' },
    { binding: 'binding-b', sessionFence: fenceB },
    { binding: null, sessionFence: fenceA },
  ])('does not POST when the proof or binding is missing, invalid, or mismatched: %j', async server => {
    onAndroid();
    const fetch = vi.fn((_url: string, _init?: RequestInit) => reply(server));
    vi.stubGlobal('fetch', fetch);
    expect(await testPush()).toEqual({ sent: 0 });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/push/android']);
  });

  it('does not POST for a device without explicit local activation', async () => {
    onAndroid();
    vi.mocked(androidPush.status).mockResolvedValue(local(''));
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await testPush()).toEqual({ sent: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('discards a pending status response from account A after switching to B', async () => {
    onAndroid();
    const a = deferred<Response>();
    let gets = 0;
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/test') ? reply({ sent: 1 })
      : ++gets === 1 ? a.promise : reply({ binding: 'binding-b', sessionFence: fenceB }));
    vi.stubGlobal('fetch', fetch);
    const pending = testPush();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    invalidateAndroidPushSession();
    vi.mocked(androidPush.status).mockResolvedValue(local('binding-b'));
    expect(await testPush()).toEqual({ sent: 1 });
    a.resolve(await reply({ binding: 'binding-a', sessionFence: fenceA }));
    expect(await pending).toEqual({ sent: 0 });
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/test')).map(([, options]) => options?.body))
      .toEqual([JSON.stringify({ sessionFence: fenceB })]);
  });

  it('hides the stale A result after logout and never retries its already-submitted send', async () => {
    onAndroid();
    const responseA = deferred<Response>();
    let gets = 0;
    const fetch = vi.fn((url: string, options?: RequestInit) => url.endsWith('/test')
      ? options?.body === JSON.stringify({ sessionFence: fenceA }) ? responseA.promise : reply({ sent: 1 })
      : reply(++gets === 1 ? { binding: 'binding-a', sessionFence: fenceA }
        : { binding: 'binding-b', sessionFence: fenceB }));
    vi.stubGlobal('fetch', fetch);
    const a = testPush();
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith('/test'))).toHaveLength(1));
    invalidateAndroidPushSession();
    vi.mocked(androidPush.status).mockResolvedValue(local('binding-b'));
    expect(await testPush()).toEqual({ sent: 1 });
    responseA.resolve(await reply({ sent: 1 }));
    expect(await a).toEqual({ sent: 0 });
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/test')).map(([, options]) => options?.body))
      .toEqual([JSON.stringify({ sessionFence: fenceA }), JSON.stringify({ sessionFence: fenceB })]);
  });

  it('does not send when the local binding changes while checking the proof', async () => {
    onAndroid();
    vi.mocked(androidPush.status).mockResolvedValueOnce(local('binding-a')).mockResolvedValueOnce(local('binding-b'));
    const fetch = vi.fn((_: string) => reply({ binding: 'binding-a', sessionFence: fenceA }));
    vi.stubGlobal('fetch', fetch);
    expect(await testPush()).toEqual({ sent: 0 });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/push/android']);
  });

  it('does not retry an Android test rejected by the server', async () => {
    onAndroid();
    const fetch = vi.fn((url: string) => url.endsWith('/test') ? reply({ error: 'signed_out' }, 401)
      : reply({ binding: 'binding-a', sessionFence: fenceA }));
    vi.stubGlobal('fetch', fetch);
    expect(await testPush()).toEqual({ sent: 0 });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/push/android', '/api/push/android/test']);
  });

  it('keeps B success visible in a mounted page after the stale A request completes', async () => {
    onAndroid();
    const responseA = deferred<Response>();
    let identity = fenceA;
    const fetch = vi.fn((url: string, options?: RequestInit) => {
      if (url.endsWith('/config')) return reply({ enabled: false, publicKey: null, androidEnabled: true });
      if (url.endsWith('/test')) return options?.body === JSON.stringify({ sessionFence: fenceA })
        ? responseA.promise : reply({ sent: 1 });
      if (url.endsWith('/api/push/android')) return reply({
        binding: identity === fenceA ? 'binding-a' : 'binding-b', sessionFence: identity,
      });
      return reply(null, 401);
    });
    vi.stubGlobal('fetch', fetch);
    render(<NotificationsPage />);
    const send = await screen.findByRole('button', { name: 'أرسل تنبيهًا تجريبيًا' });
    fireEvent.click(send);
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith('/test'))).toHaveLength(1));
    invalidateAndroidPushSession();
    identity = fenceB;
    vi.mocked(androidPush.status).mockResolvedValue(local('binding-b'));
    fireEvent.click(send);
    expect(await screen.findByText(/أُرسل تنبيه تجريبي/)).toBeTruthy();
    await act(async () => { responseA.resolve(await reply({ sent: 1 })); });
    expect(screen.queryByText(/تعذّر الإرسال الآن/)).toBeNull();
    expect(screen.getByText(/أُرسل تنبيه تجريبي/)).toBeTruthy();
  });

  it('still reports a genuine Android test failure in the current session', async () => {
    onAndroid();
    const fetch = vi.fn((url: string) => {
      if (url.endsWith('/config')) return reply({ enabled: false, publicKey: null, androidEnabled: true });
      if (url.endsWith('/test')) return reply({ sent: 0 });
      if (url.endsWith('/api/push/android')) return reply({ binding: 'binding-a', sessionFence: fenceA });
      return reply(null, 401);
    });
    vi.stubGlobal('fetch', fetch);
    render(<NotificationsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'أرسل تنبيهًا تجريبيًا' }));
    expect(await screen.findByText(/تعذّر الإرسال الآن/)).toBeTruthy();
  });

  it('leaves the browser test endpoint and body unchanged', async () => {
    const fetch = vi.fn(() => reply({ sent: 2 }));
    vi.stubGlobal('fetch', fetch);
    expect(await testPush()).toEqual({ sent: 2 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/api/push/test', { method: 'POST', credentials: 'same-origin' });
    expect(androidPush.status).not.toHaveBeenCalled();
  });
});

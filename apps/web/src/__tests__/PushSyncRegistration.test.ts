// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncPushRegistration } from '../notifications/push';

// Owner report 2026-12-13: the founder's test notification said «تعذّر الإرسال الآن» and his son's messages never notified
// him: his subscription was kept on the device only (bound at the journey's welcome, which a founder never sees).
const APP = '22222222-2222-4222-8222-222222222222';
const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } }) };

function device(permission: NotificationPermission, hasSub = true) {
  Object.defineProperty(window, 'Notification', { configurable: true, value: { permission } });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: function PushManager() {} });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => (hasSub ? sub : null) } }) } });
}

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('a signed-in member\'s existing subscription is registered for the family app', () => {
  it('posts the subscription with the app once per session and clears the pending bind', async () => {
    device('granted');
    localStorage.setItem('qurba.push.pending_bind', sub.endpoint);
    const fetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    expect(await syncPushRegistration(APP)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/push/subscribe');
    expect(JSON.parse(String(init.body))).toMatchObject({ endpoint: sub.endpoint, appId: APP });
    expect(localStorage.getItem('qurba.push.pending_bind')).toBeNull();
    expect(await syncPushRegistration(APP)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('never asks or posts without permission or without a subscription', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    device('default');
    expect(await syncPushRegistration(APP)).toBe(false);
    device('granted', false);
    expect(await syncPushRegistration(APP)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('a refusal by the server (not eligible) leaves nothing pending', async () => {
    device('granted');
    localStorage.setItem('qurba.push.pending_bind', sub.endpoint);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"ineligible_app"}', { status: 403 })));
    expect(await syncPushRegistration(APP)).toBe(false);
    expect(localStorage.getItem('qurba.push.pending_bind')).toBeNull();
  });
});

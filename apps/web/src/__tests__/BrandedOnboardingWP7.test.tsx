// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InviteFlow } from '../invite/InviteFlow';
import { JoinFlow } from '../join/JoinFlow';
import { NotificationsPage } from '../notifications/Notifications';
import { AppConsole } from '../family-apps/AppConsole';
import { applyHostBranding, resetHostBranding } from '../family-apps/branding';
import {
  bindPendingPush,
  enableDeviceLocalPush,
  reportPushException,
  resetPushConfig,
} from '../notifications/push';

// WP7 Independent Acceptance Tests (D-273):
// - push.ts pre-auth device-local push, post-auth bind, and SA8 exception reporting (D-262)
// - Branded InviteFlow / JoinFlow identity via applyHostBranding
// - NotificationsPage denied-permission recovery guidance + intact membership assurance
// - AppConsole «الإعلانات» tab compose -> «عاين الإعلان» -> «تأكيد الإرسال»

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const APP_ID = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'a'.repeat(43);

const reply = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

const fakeSub = {
  toJSON: () => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/wp7-local',
    keys: { p256dh: 'p256dh-test-key', auth: 'auth-test-key' },
  }),
};

let currentSub: typeof fakeSub | null = null;

function setupBrowserPush(
  permission: NotificationPermission = 'default',
  ua = 'Mozilla/5.0 (Linux; Android 14) Chrome/120',
) {
  const requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
  vi.stubGlobal('Notification', { permission, requestPermission });
  vi.stubGlobal('PushManager', function PushManager() {
    /* present */
  });
  const pm = {
    getSubscription: vi.fn(async () => currentSub),
    subscribe: vi.fn(async () => (currentSub = fakeSub)),
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      ready: Promise.resolve({ pushManager: pm }),
      getRegistration: async () => ({ pushManager: pm }),
    },
  });
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => ua });
  return { requestPermission, pm };
}

beforeEach(() => {
  resetPushConfig();
  resetHostBranding();
  currentSub = null;
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  resetHostBranding();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WP7 (1): push.ts pre-auth device-local push, post-auth bind & SA8 exceptions (D-262)', () => {
  it('enableDeviceLocalPush() requests permission and creates a local PushSubscription without calling /api/push/subscribe, storing pending state in localStorage', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => {
      if (String(url).endsWith('/api/push/config')) {
        return reply({ enabled: true, publicKey: 'BAAA' });
      }
      return reply({ ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { requestPermission, pm } = setupBrowserPush('default');

    const res = await enableDeviceLocalPush();
    expect(res).toBe('on');
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(pm.subscribe).toHaveBeenCalledTimes(1);

    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/api/push/subscribe')),
    ).toBe(false);

    const storedValues = Array.from({ length: localStorage.length }, (_, i) => {
      const k = localStorage.key(i)!;
      return localStorage.getItem(k) ?? '';
    }).join('\n');
    expect(storedValues).toContain('https://fcm.googleapis.com/fcm/send/wp7-local');
  });

  it('bindPendingPush(appId) sends POST /api/push/subscribe with { ...sub, appId } after auth and clears the pending flag', async () => {
    const fetchMock = vi.fn((url: string, _init?: RequestInit) => {
      if (String(url).endsWith('/api/push/config')) {
        return reply({ enabled: true, publicKey: 'BAAA' });
      }
      return reply({ ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
    setupBrowserPush('default');

    await enableDeviceLocalPush();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/api/push/subscribe')),
    ).toBe(false);

    await bindPendingPush(APP_ID);

    const subCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/push/subscribe') &&
        (init?.method ?? 'GET').toUpperCase() === 'POST',
    );
    expect(subCall).toBeDefined();
    const payload = JSON.parse(String(subCall![1]?.body)) as Record<string, unknown>;
    expect(payload).toMatchObject({
      endpoint: 'https://fcm.googleapis.com/fcm/send/wp7-local',
      keys: { p256dh: 'p256dh-test-key', auth: 'auth-test-key' },
      appId: APP_ID,
    });

    // Pending flag cleared: a second bindPendingPush call does not re-post
    const callsAfterFirstBind = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/api/push/subscribe'),
    ).length;
    await bindPendingPush(APP_ID);
    const callsAfterSecondBind = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/api/push/subscribe'),
    ).length;
    expect(callsAfterSecondBind).toBe(callsAfterFirstBind);
  });

  it('reportPushException(appId, reason) calls POST /api/push/onboarding-exception', async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => reply({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await reportPushException(APP_ID, 'unsupported');

    const excCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/api/push/onboarding-exception') &&
        (init?.method ?? 'GET').toUpperCase() === 'POST',
    );
    expect(excCall).toBeDefined();
    expect(JSON.parse(String(excCall![1]?.body))).toMatchObject({
      appId: APP_ID,
      reason: 'unsupported',
    });
  });
});

describe('WP7 (2): Branded onboarding, revoked permission recovery & announcement composer', () => {
  it('InviteFlow and JoinFlow display the family app identity when applyHostBranding sets a published family app', async () => {
    applyHostBranding({
      id: APP_ID,
      subdomainLabel: 'alqahtani',
      coBranded: true,
      mandatoryPush: true,
      branding: {
        name: 'تطبيق آل قحطان',
        shortName: 'آل قحطان',
        description: 'مجتمع آل قحطان الخاص على قُربى',
        themeColor: '#1C5953',
        backgroundColor: '#FAF7F0',
        theme: 0,
        logoMode: 'name',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).endsWith('/api/public/stats')) return reply({});
        if (String(url).includes('/api/invites/')) {
          return reply({
            state: 'open',
            inviteeName: 'فهد',
            inviterName: 'خالد',
            givenName: 'فهد',
            familyName: 'آل قحطان',
            attemptsLeft: 3,
          });
        }
        if (String(url).includes('/api/join/link/')) {
          return reply({ family: 'آل قحطان', count: 7 });
        }
        return reply({});
      }),
    );

    const inviteView = render(<InviteFlow token={TOKEN} />);
    expect(await screen.findByText(/تطبيق آل قحطان/)).toBeTruthy();
    inviteView.unmount();

    render(<JoinFlow token="family:alqahtani" />);
    expect(await screen.findByText(/تطبيق آل قحطان/)).toBeTruthy();
  });

  it('NotificationsPage shows OS permission recovery guidance (PushSteps) and confirms membership remains intact when permission is denied', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).endsWith('/api/push/config')) {
          return reply({ enabled: true, publicKey: 'BAAA' });
        }
        if (String(url).endsWith('/api/notifications/prefs')) {
          return reply({
            joins: true,
            news: true,
            comments: true,
            corrections: true,
            aid: true,
            games: true,
            messages: true,
          });
        }
        return reply({});
      }),
    );
    setupBrowserPush('denied');

    render(<NotificationsPage />);

    expect(await screen.findByText('التنبيهات غير مفعّلة على هذا الجهاز')).toBeTruthy();
    expect(screen.getByText(/«الإشعارات» أو «الأذونات»/)).toBeTruthy();
    expect(screen.getByText(/عضويتك وحسابك محفوظان/)).toBeTruthy();
  });

  it('AppConsole «الإعلانات» tab previews generic lock-screen payload and timing note on «عاين الإعلان» before posting on «تأكيد الإرسال»', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    const announcements: Array<{ id: string; body: string; recipientCount: number; createdAt: string }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, url, body });

      if (url.endsWith(`/api/family-apps/${GROUP_ID}/draft`)) {
        return reply({
          id: APP_ID,
          kinGroupId: GROUP_ID,
          subdomainLabel: 'alqahtani',
          addressLocked: true,
          status: 'published',
          coBranded: true,
          mandatoryPush: true,
          branding: {
            name: 'تطبيق آل قحطان',
            shortName: 'آل قحطان',
            description: 'مجتمع آل قحطان الخاص على قُربى',
            themeColor: '#1C5953',
            backgroundColor: '#FAF7F0',
            theme: 0,
            logoMode: 'name',
          },
          hiddenModules: [],
          entitlementState: 'active',
          publishedRevisionId: 'rev-1',
          hasUnpublishedDraft: false,
        });
      }
      if (url.endsWith(`/api/family-apps/${GROUP_ID}/revisions`)) {
        return reply([]);
      }
      if (url.endsWith(`/api/family-apps/${GROUP_ID}/announcements`)) {
        if (method === 'GET') return reply(announcements);
        if (method === 'POST') {
          const item = {
            id: 'ann-1',
            body: String(body?.body ?? ''),
            recipientCount: 15,
            createdAt: '2026-12-11T10:00:00Z',
          };
          announcements.unshift(item);
          return reply(item, 201);
        }
      }
      return reply({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppConsole groupId={GROUP_ID} />);
    const announcementsTab = await screen.findByRole('tab', { name: /الإعلانات/ });
    fireEvent.click(announcementsTab);

    const textbox = await screen.findByRole('textbox');
    const announcementText = 'لقاء العائلة الشهري مساء الجمعة في الاستراحة';
    fireEvent.change(textbox, { target: { value: announcementText } });

    const previewBtn = screen.getByRole('button', { name: /عاين الإعلان/ });
    fireEvent.click(previewBtn);

    expect(
      calls.some(c => c.method === 'POST' && c.url.endsWith(`/api/family-apps/${GROUP_ID}/announcements`)),
    ).toBe(false);

    expect(await screen.findByText(/لديك إشعار جديد/)).toBeTruthy();
    expect(screen.getByText(/توقيت|المركزية/)).toBeTruthy();

    const confirmBtn = screen.getByRole('button', { name: /تأكيد الإرسال/ });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const postCall = calls.find(
        c => c.method === 'POST' && c.url.endsWith(`/api/family-apps/${GROUP_ID}/announcements`),
      );
      expect(postCall).toBeDefined();
      expect(postCall!.body).toMatchObject({ body: announcementText });
    });
  });
});

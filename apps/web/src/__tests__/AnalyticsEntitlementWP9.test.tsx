// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppConsole } from '../family-apps/AppConsole';

// WP9 Independent Acceptance Tests (D-273):
// - 30-day aggregate analytics in AppConsole «نظرة عامة» tab with < 5 small-cell suppression («أقل من ٥»)
// - Arabic numeral rendering via toArabicDigits and zero individual user names
// - Entitlement status & general Qorbaa continuity notice («قُربى العام») when suspended or expired
// - Zero billing/payment/pricing/invoice strings

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const APP_ID = '22222222-2222-4222-8222-222222222222';

const FORBIDDEN_BILLING_RE =
  /(\bSAR\b|ر\.س|ريال|فاتورة|فواتير|بطاقة ائتمان|بطاقة دفع|تسعير|سداد|مدفوع|بوابة الدفع|رسوم مالية|\bprice\b|\bpricing\b|\bbilling\b|\bpayment\b|\binvoice\b|\bcredit card\b)/i;

const reply = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );

interface DraftDto {
  id: string;
  kinGroupId: string;
  subdomainLabel: string;
  addressLocked: boolean;
  status: 'draft' | 'published' | 'suspended' | 'retired';
  coBranded: boolean;
  mandatoryPush: boolean;
  branding: {
    name: string;
    shortName: string;
    description: string;
    themeColor: string;
    backgroundColor: string;
    theme: number | string;
    logoMode: 'name' | 'symbol' | 'upload';
  };
  hiddenModules: string[];
  entitlementState: 'trial' | 'active' | 'grace' | 'expired';
  publishedRevisionId: string | null;
  hasUnpublishedDraft: boolean;
}

interface AnalyticsDto {
  windowDays: number;
  inviteOpens: { suppressed: boolean; value: number | null };
  installs: { suppressed: boolean; value: number | null };
  onboardingComplete: { suppressed: boolean; value: number | null };
}

function makeDraft(overrides: Partial<DraftDto> = {}): DraftDto {
  return {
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
    ...overrides,
  };
}

function mockConsoleFetch(options: { draft?: DraftDto; analytics?: AnalyticsDto }) {
  const draft = options.draft ?? makeDraft();
  const analytics: AnalyticsDto = options.analytics ?? {
    windowDays: 30,
    inviteOpens: { suppressed: false, value: 12 },
    installs: { suppressed: true, value: null },
    onboardingComplete: { suppressed: false, value: 0 },
  };
  const calls: string[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/draft`)) return reply(draft);
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/revisions`)) return reply([]);
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/announcements`)) return reply([]);
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/analytics`)) return reply(analytics);
    return reply({ error: 'not_found' }, 404);
  });

  return { fetchMock, calls };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('WP9: AppConsole 30-day privacy-preserving analytics & entitlement continuity', () => {
  it('displays 30-day aggregate metrics with Arabic numerals, suppresses < 5 as «أقل من ٥», and shows zero individual names', async () => {
    const { fetchMock, calls } = mockConsoleFetch({
      analytics: {
        windowDays: 30,
        inviteOpens: { suppressed: false, value: 12 },
        installs: { suppressed: true, value: null },
        onboardingComplete: { suppressed: false, value: 0 },
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppConsole groupId={GROUP_ID} />);
    await screen.findByRole('tab', { name: /نظرة عامة/ });

    await waitFor(() => {
      expect(calls.some(u => u.endsWith(`/api/family-apps/${GROUP_ID}/analytics`))).toBe(true);
    });

    const panel = await screen.findByRole('tabpanel');
    expect(panel.textContent).toContain('فتح الدعوات');
    expect(panel.textContent).toContain('التثبيتات');
    expect(panel.textContent).toContain('إكمال الانضمام');

    expect(panel.textContent).toContain('١٢');
    expect(panel.textContent).toContain('أقل من ٥');
    expect(panel.textContent).toContain('٠');

    // Never leaks raw small counts 1..4 in place of suppression
    expect(panel.textContent).not.toMatch(/(?:^|\s)[1-4](?:\s|$)/);
    expect(panel.textContent).not.toMatch(/فهد|نورة|سلمان|أحمد/);
  });

  it('shows entitlement status and general Qorbaa continuity notice («قُربى العام») when suspended, with zero billing copy', async () => {
    const { fetchMock } = mockConsoleFetch({
      draft: makeDraft({ status: 'suspended', entitlementState: 'active' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppConsole groupId={GROUP_ID} />);
    await screen.findByRole('tab', { name: /نظرة عامة/ });

    const overviewPanel = await screen.findByRole('tabpanel');
    expect(overviewPanel.textContent).toContain('قُربى العام');
    expect(overviewPanel.textContent).toMatch(/موقوف/);

    for (const tabLabel of ['نظرة عامة', 'الإعلانات', 'الهوية', 'الأقسام والإشعارات', 'الإعدادات']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(tabLabel) }));
      expect(document.body.textContent ?? '').not.toMatch(FORBIDDEN_BILLING_RE);
    }
  });

  it('shows entitlement status and general Qorbaa continuity notice («قُربى العام») when expired, with zero billing copy', async () => {
    const { fetchMock } = mockConsoleFetch({
      draft: makeDraft({ status: 'published', entitlementState: 'expired' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppConsole groupId={GROUP_ID} />);
    await screen.findByRole('tab', { name: /نظرة عامة/ });

    const overviewPanel = await screen.findByRole('tabpanel');
    expect(overviewPanel.textContent).toContain('قُربى العام');
    expect(overviewPanel.textContent).toMatch(/انتهت الصلاحية|منتهية/);

    for (const tabLabel of ['نظرة عامة', 'الإعلانات', 'الهوية', 'الأقسام والإشعارات', 'الإعدادات']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(tabLabel) }));
      expect(document.body.textContent ?? '').not.toMatch(FORBIDDEN_BILLING_RE);
    }
  });
});

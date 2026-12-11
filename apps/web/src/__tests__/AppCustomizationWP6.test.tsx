// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { resetSignedIn } from '../frame/AppFrame';
import { FamilySettingsPage } from '../governance/Governance';
import { AppWizard } from '../family-apps/AppWizard';
import { AppConsole } from '../family-apps/AppConsole';
import { applyHostBranding, resetHostBranding } from '../family-apps/branding';

// WP6 Independent Acceptance Tests (D-273): F2-01..F2-07, D-274, C5/C7.

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const APP_ID = '22222222-2222-4222-8222-222222222222';

const PREVIEW_TABS = [
  'على شاشة الجوال',
  'عند فتحه',
  'شاشة الدخول',
  'داخل التطبيق',
  'رابط واتساب',
  'الإشعار',
] as const;

const THEME_NAMES = [
  'الأخضر الأصيل',
  'الأزرق الملكي',
  'التراثي',
  'الرمادي الهادئ',
  'العنابي',
  'الفيروزي',
  'الصحراوي',
  'الليلي',
] as const;

const CONSOLE_TABS = [
  'نظرة عامة',
  'الإعلانات',
  'الهوية',
  'الأقسام والإشعارات',
  'الإعدادات',
] as const;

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
  entitlementState: string;
  publishedRevisionId: string | null;
  hasUnpublishedDraft: boolean;
}

function makeDraft(overrides: Partial<DraftDto> = {}): DraftDto {
  return {
    id: APP_ID,
    kinGroupId: GROUP_ID,
    subdomainLabel: 'alqahtani',
    addressLocked: false,
    status: 'draft',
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
    entitlementState: 'trial',
    publishedRevisionId: null,
    hasUnpublishedDraft: false,
    ...overrides,
  };
}

function makeRevisions() {
  return [
    {
      id: 'rev-2',
      version: 2,
      snapshot: {
        branding: {
          name: 'تطبيق آل قحطان',
          shortName: 'آل قحطان',
          description: 'مجتمع آل قحطان الخاص على قُربى',
          themeColor: '#25406B',
          backgroundColor: '#F3F5FA',
          theme: 1,
          logoMode: 'symbol',
        },
        coBranded: true,
        mandatoryPush: true,
        hiddenModules: ['games'],
      },
      createdAt: '2026-12-10T12:00:00Z',
    },
    {
      id: 'rev-1',
      version: 1,
      snapshot: {
        branding: {
          name: 'تطبيق آل قحطان',
          shortName: 'آل قحطان',
          description: 'مجتمع آل قحطان الخاص على قُربى',
          themeColor: '#1C5953',
          backgroundColor: '#FAF7F0',
          theme: 0,
          logoMode: 'name',
        },
        coBranded: true,
        mandatoryPush: true,
        hiddenModules: [],
      },
      createdAt: '2026-12-09T10:00:00Z',
    },
  ];
}

function createApiMock(options: {
  initialDraft?: DraftDto | null;
  revisions?: ReturnType<typeof makeRevisions>;
} = {}) {
  let currentDraft: DraftDto | null =
    options.initialDraft === undefined ? makeDraft() : options.initialDraft;
  const revisions = options.revisions ?? makeRevisions();
  const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ method, url, body });

    if (url.endsWith('/api/auth/me')) {
      return reply({
        signedIn: true,
        password: { email: 'mod@example.test', emailVerified: true },
        google: false,
      });
    }
    if (url.endsWith('/api/inbox')) return reply({ items: [], unread: 0 });
    if (url.endsWith('/api/threads/unread')) return reply({ unread: 0 });
    if (url.endsWith('/api/profile')) {
      return reply({ completion: { percent: 100, done: [], missing: [], relatives: { joined: 1, total: 1 } } });
    }
    if (url.includes('/api/feed/scopes')) return reply(['all']);
    if (url.includes('/api/feed')) return reply([]);
    if (url.endsWith(`/api/groups/${GROUP_ID}`)) {
      return reply({ id: GROUP_ID, kind: 'family', name: 'آل قحطان' });
    }
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/draft`)) {
      if (method === 'GET') return reply(currentDraft);
      if (method === 'PUT') {
        const base = currentDraft ?? makeDraft();
        currentDraft = {
          ...base,
          subdomainLabel:
            typeof body?.subdomainLabel === 'string' ? body.subdomainLabel : base.subdomainLabel,
          coBranded: typeof body?.coBranded === 'boolean' ? body.coBranded : base.coBranded,
          mandatoryPush:
            typeof body?.mandatoryPush === 'boolean' ? body.mandatoryPush : base.mandatoryPush,
          hiddenModules: Array.isArray(body?.hiddenModules)
            ? (body.hiddenModules as string[])
            : base.hiddenModules,
          branding: body?.branding
            ? { ...base.branding, ...(body.branding as Partial<DraftDto['branding']>) }
            : base.branding,
          hasUnpublishedDraft: true,
        };
        return reply(currentDraft);
      }
    }
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/publish`) && method === 'POST') {
      if (currentDraft) {
        currentDraft = {
          ...currentDraft,
          status: 'published',
          hasUnpublishedDraft: false,
          publishedRevisionId: 'rev-3',
        };
      }
      return reply({ appId: APP_ID, version: 3, revisionId: 'rev-3' });
    }
    if (url.endsWith(`/api/family-apps/${GROUP_ID}/revisions`) && method === 'GET') {
      return reply(revisions);
    }
    if (url.includes(`/api/family-apps/${GROUP_ID}/rollback/`) && method === 'POST') {
      const ver = Number(url.split('/').pop());
      const target = revisions.find(r => r.version === ver) ?? revisions[revisions.length - 1]!;
      const base = currentDraft ?? makeDraft({ status: 'published', addressLocked: true });
      currentDraft = {
        ...base,
        subdomainLabel: base.subdomainLabel,
        coBranded: target.snapshot.coBranded,
        mandatoryPush: target.snapshot.mandatoryPush,
        hiddenModules: target.snapshot.hiddenModules,
        branding: target.snapshot.branding as DraftDto['branding'],
        publishedRevisionId: target.id,
        hasUnpublishedDraft: false,
      };
      return reply(currentDraft);
    }
    if (url.includes(`/api/family-apps/${GROUP_ID}/adoption`)) {
      return reply({ inviteOpens: 12, installs: 5, activePush: 4, onboardingComplete: 4 });
    }
    if (url.includes(`/api/governance/families/${GROUP_ID}`)) {
      const r = (scope: string, approval: string) => ({ scope, approval });
      const flexible = {
        family_name: r('MODERATOR', 'DIRECT'),
        add_paternal: r('ALL', 'DIRECT'),
        add_completion: r('ALL', 'DIRECT'),
        name_paternal: r('ALL', 'DIRECT'),
        name_completion: r('ALL', 'DIRECT'),
        facts: r('ALL', 'DIRECT'),
        status_first: r('ALL', 'DIRECT'),
        status_sensitive: r('CLOSE', 'TWO_RELATIVES'),
        relation_change: r('ALL', 'TWO_RELATIVES'),
        remove: r('ALL', 'TWO_RELATIVES'),
        merge: r('ALL', 'TWO_RELATIVES'),
        import: r('MODERATOR', 'DIRECT'),
        content: r('ALL', 'DIRECT'),
        direct_help: r('ALL', 'DIRECT'),
      };
      return reply({
        family: GROUP_ID,
        name: 'آل قحطان',
        mode: 'flexible',
        modeLabel: 'مرنة',
        version: 1,
        rules: flexible,
        canEdit: true,
        templates: { flexible, balanced: flexible, conservative: flexible },
      });
    }
    return reply({ error: 'not_found' }, 404);
  });

  return { fetchMock, calls, getDraft: () => currentDraft };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (globalThis as { __frameFetch?: boolean }).__frameFetch;
  resetSignedIn();
  resetHostBranding();
  localStorage.clear();
});

describe('WP6 (1): Routing & FamilySettings entry', () => {
  it('routes /family-app/wizard and /family-app/console with groupId to AppWizard and AppConsole', async () => {
    const { fetchMock } = createApiMock();
    vi.stubGlobal('fetch', fetchMock);

    const w = render(<Root path="/family-app/wizard" search={`?groupId=${GROUP_ID}`} />);
    expect(
      await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ }),
    ).toBeTruthy();
    w.unmount();

    render(<Root path="/family-app/console" search={`?groupId=${GROUP_ID}`} />);
    for (const tab of CONSOLE_TABS) {
      expect(await screen.findByRole('tab', { name: new RegExp(tab) })).toBeTruthy();
    }
  });

  it('FamilySettingsPage renders a link «إدارة تطبيق العائلة» pointing to /family-app/console?groupId=...', async () => {
    const { fetchMock } = createApiMock();
    vi.stubGlobal('fetch', fetchMock);

    render(<FamilySettingsPage search={`?family=${GROUP_ID}`} />);
    const link = await screen.findByRole('link', { name: /إدارة تطبيق العائلة/ });
    expect(link.getAttribute('href')).toBe(`/family-app/console?groupId=${GROUP_ID}`);
  });
});

describe('WP6 (2): AppWizard 6-tab live preview, 8 themes, contrast refusal, logo modes & AI prompt', () => {
  it('renders heading, 6 preview tabs switching live preview content, and 8 named theme radios', async () => {
    const { fetchMock } = createApiMock({ initialDraft: makeDraft({ status: 'draft' }) });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppWizard groupId={GROUP_ID} />);
    expect(
      await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ }),
    ).toBeTruthy();

    // 6 live preview tabs with aria-selected switching content
    const panelSnapshots: string[] = [];
    for (const label of PREVIEW_TABS) {
      const tab = screen.getByRole('tab', { name: new RegExp(label) });
      fireEvent.click(tab);
      expect(tab.getAttribute('aria-selected')).toBe('true');
      const panel = screen.getByRole('tabpanel');
      panelSnapshots.push(panel.textContent ?? '');
    }
    // Switching across the 6 tabs produces distinct preview screens
    expect(new Set(panelSnapshots).size).toBeGreaterThanOrEqual(4);

    // 8 named theme options as radio controls
    for (const name of THEME_NAMES) {
      expect(screen.getByRole('radio', { name: new RegExp(name) })).toBeTruthy();
    }

    // Selecting a theme updates preview/draft without manual color entry
    const royalBlue = screen.getByRole('radio', { name: /الأزرق الملكي/ });
    fireEvent.click(royalBlue);
    expect(
      royalBlue.getAttribute('aria-checked') === 'true' || (royalBlue as HTMLInputElement).checked === true,
    ).toBe(true);

    // Preview reflects theme #1 primary color (#25406B) without needing manual color inputs
    const styledPreview = document.querySelector('[style*="--primary"], [style*="#25406B"], [style*="25406b"]');
    expect(styledPreview).toBeTruthy();
  });

  it('refuses low-contrast custom primary color with role="alert" and disables publishing', async () => {
    const { fetchMock } = createApiMock({ initialDraft: makeDraft({ status: 'draft' }) });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppWizard groupId={GROUP_ID} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ });

    // Expand custom colors section if collapsed
    const expander = screen.queryByText(/ألوان مخصصة|تخصيص الألوان/);
    if (expander) fireEvent.click(expander);

    const primaryInput =
      (screen.queryByLabelText(/اللون الأساسي|لون التطبيق/) as HTMLInputElement | null) ??
      (document.querySelector('input[type="color"]') as HTMLInputElement | null);
    expect(primaryInput).toBeTruthy();

    fireEvent.change(primaryInput!, { target: { value: '#FFFFAA' } });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/تباين|4\.5|٤٫٥|وضوح|أغمق/);

    const publishBtn = screen.getByRole('button', {
      name: /انشر التطبيق|انشر التعديلات/,
    }) as HTMLButtonElement;
    expect(publishBtn.disabled || publishBtn.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('switches between the 3 logo modes and opens the copyable AI logo prompt containing short app name', async () => {
    const { fetchMock } = createApiMock({ initialDraft: makeDraft({ status: 'draft' }) });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppWizard groupId={GROUP_ID} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ });

    for (const modeLabel of ['اسم العائلة فقط', 'الاسم مع رمز', 'شعار العائلة الخاص']) {
      const control =
        screen.queryByRole('radio', { name: new RegExp(modeLabel) }) ??
        screen.getByRole('button', { name: new RegExp(modeLabel) });
      fireEvent.click(control);
    }

    const aiTrigger = screen.getByRole('button', { name: /ساعدني في تصميم شعار/ });
    fireEvent.click(aiTrigger);

    // Prompt contains the family short name («آل قحطان») and is copyable (textarea/pre/code or copy button)
    await waitFor(() => {
      const hasCopyBtn = !!screen.queryByRole('button', { name: /نسخ/ });
      const promptMatches = screen.getAllByText(/آل قحطان/);
      expect(hasCopyBtn).toBe(true);
      expect(promptMatches.length).toBeGreaterThan(0);
    });
  });
});

describe('WP6 (3): D-274 immutable slug lock, confirmed publish, and zero billing copy', () => {
  it('locks subdomain input as readOnly with «العنوان ثابت» explanation when addressLocked is true', async () => {
    const { fetchMock } = createApiMock({
      initialDraft: makeDraft({ addressLocked: true, status: 'published', subdomainLabel: 'alqahtani' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppWizard groupId={GROUP_ID} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ });

    const slugInput = screen.getByDisplayValue('alqahtani') as HTMLInputElement;
    expect(slugInput.readOnly).toBe(true);
    expect(slugInput.getAttribute('aria-readonly')).toBe('true');
    expect(screen.getByText(/العنوان ثابت/)).toBeTruthy();
  });

  it('opens confirmation dialog on publish and calls PUT draft then POST publish on confirmation', async () => {
    const { fetchMock, calls } = createApiMock({ initialDraft: makeDraft({ status: 'draft' }) });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppWizard groupId={GROUP_ID} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ });

    const publishBtn = screen.getByRole('button', { name: /انشر التطبيق|انشر التعديلات/ });
    fireEvent.click(publishBtn);

    const dialog = await screen.findByRole('dialog');
    expect(calls.some(c => c.method === 'POST' && c.url.includes('/publish'))).toBe(false);

    const confirmBtn = within(dialog).getByRole('button', { name: /تأكيد|انشر|نعم/ });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const putIdx = calls.findIndex(
        c => c.method === 'PUT' && c.url.endsWith(`/api/family-apps/${GROUP_ID}/draft`),
      );
      const pubIdx = calls.findIndex(
        c => c.method === 'POST' && c.url.endsWith(`/api/family-apps/${GROUP_ID}/publish`),
      );
      expect(putIdx).toBeGreaterThanOrEqual(0);
      expect(pubIdx).toBeGreaterThan(putIdx);
    });
  });

  it('contains zero billing, payment, pricing, SAR, or card copy in wizard and console', async () => {
    const { fetchMock } = createApiMock({ initialDraft: makeDraft({ status: 'published' }) });
    vi.stubGlobal('fetch', fetchMock);

    const w = render(<AppWizard groupId={GROUP_ID} />);
    await screen.findByRole('heading', { name: /تطبيق عائلتكم أصبح جاهزًا للمعاينة|تعديل هوية التطبيق/ });
    expect(document.body.textContent ?? '').not.toMatch(FORBIDDEN_BILLING_RE);
    w.unmount();

    render(<AppConsole groupId={GROUP_ID} />);
    await screen.findByRole('tab', { name: /نظرة عامة/ });
    for (const tab of CONSOLE_TABS) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(tab) }));
      expect(document.body.textContent ?? '').not.toMatch(FORBIDDEN_BILLING_RE);
    }
  });
});

describe('WP6 (4): AppConsole modules, notification policy, revisions & confirmed rollback', () => {
  it('toggles optional module in «الأقسام والإشعارات» with UI-only visibility explanation and persists change', async () => {
    const { fetchMock, calls } = createApiMock({
      initialDraft: makeDraft({ status: 'published', hiddenModules: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppConsole groupId={GROUP_ID} />);
    const modulesTab = await screen.findByRole('tab', { name: /الأقسام والإشعارات/ });
    fireEvent.click(modulesTab);

    // Explanation that hiding only removes menu visibility without changing permissions
    expect(
      screen.getByText(/لا يغيّر الصلاحيات|الصلاحيات كما هي|إخفاء القسم من القائمة فقط/),
    ).toBeTruthy();

    // All 4 optional modules + notification policy are surfaced
    expect(screen.getByText(/الألعاب/)).toBeTruthy();
    expect(screen.getByText(/الإحسان/)).toBeTruthy();
    expect(screen.getByText(/الأخبار|المنشورات/)).toBeTruthy();
    expect(screen.getByText(/اللقاءات|المناسبات/)).toBeTruthy();
    expect(screen.getByText(/إلزامية|سياسة الإشعارات/)).toBeTruthy();

    // Toggle games visibility
    const gamesToggle =
      screen.queryByRole('checkbox', { name: /الألعاب/ }) ??
      screen.getByRole('switch', { name: /الألعاب/ });
    fireEvent.click(gamesToggle);

    // If an explicit save/publish button exists in the panel, trigger it
    const saveBtn = screen.queryByRole('button', { name: /حفظ|انشر|تطبيق/ });
    if (saveBtn) {
      fireEvent.click(saveBtn);
      const dialog = screen.queryByRole('dialog');
      if (dialog) {
        fireEvent.click(within(dialog).getByRole('button', { name: /تأكيد|نعم|انشر/ }));
      }
    }

    await waitFor(() => {
      const putCall = calls.find(
        c => c.method === 'PUT' && c.url.endsWith(`/api/family-apps/${GROUP_ID}/draft`),
      );
      expect(putCall).toBeTruthy();
      expect(putCall!.body?.hiddenModules).toContain('games');
    });
  });

  it('lists revision history in «الإعدادات» and performs confirmed rollback while keeping subdomainLabel unchanged', async () => {
    const { fetchMock, calls, getDraft } = createApiMock({
      initialDraft: makeDraft({
        status: 'published',
        addressLocked: true,
        subdomainLabel: 'alqahtani',
        branding: {
          name: 'تطبيق آل قحطان',
          shortName: 'آل قحطان',
          description: 'مجتمع آل قحطان الخاص على قُربى',
          themeColor: '#25406B',
          backgroundColor: '#F3F5FA',
          theme: 1,
          logoMode: 'symbol',
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AppConsole groupId={GROUP_ID} />);
    const settingsTab = await screen.findByRole('tab', { name: /الإعدادات/ });
    fireEvent.click(settingsTab);

    await waitFor(() => {
      expect(calls.some(c => c.url.endsWith(`/api/family-apps/${GROUP_ID}/revisions`))).toBe(true);
    });

    const rollbackButtons = await screen.findAllByRole('button', { name: /ارجع إليها/ });
    expect(rollbackButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(rollbackButtons[rollbackButtons.length - 1]!);

    const dialog = await screen.findByRole('dialog');
    expect(calls.some(c => c.url.includes('/rollback/'))).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: /تأكيد|ارجع|نعم/ }));

    await waitFor(() => {
      expect(
        calls.some(
          c => c.method === 'POST' && c.url.endsWith(`/api/family-apps/${GROUP_ID}/rollback/1`),
        ),
      ).toBe(true);
    });
    expect(getDraft()?.subdomainLabel).toBe('alqahtani');
  });
});

describe('WP6 (5): Host branding & optional-module nav filtering', () => {
  it('applyHostBranding sets --primary on documentElement and BottomNav omits /games while keeping /tree and /ihsan', async () => {
    (globalThis as { __frameFetch?: boolean }).__frameFetch = true;
    const { fetchMock } = createApiMock();
    vi.stubGlobal('fetch', fetchMock);

    applyHostBranding({
      branding: { theme: 1, themeColor: '#25406B', backgroundColor: '#F3F5FA' },
      hiddenModules: ['games'],
    });

    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#25406B');

    render(<Root path="/" search="" />);
    const nav = await screen.findByRole('navigation', { name: 'التنقل الرئيسي' });
    const hrefs = [...nav.querySelectorAll('a')].map(a => a.getAttribute('href'));

    expect(hrefs).toContain('/tree');
    expect(hrefs).toContain('/ihsan');
    expect(hrefs).not.toContain('/games');
  });
});

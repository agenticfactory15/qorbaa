/**
 * ASSUME: Independent WP3 UI acceptance tests (D-273).
 * Minor Arabic wording assumptions (core contract phrases come from JOIN-VERIFICATION.md):
 * - Confirm-via-relatives action on InviteFlow fallback screen is a button other than «هذه الدعوة ليست لي».
 * - Wave/expiry notices render wave number (1/١/الأولى or 2/٢/الثانية) and expiry wording or date.
 * - Probable match (`tier: 'possible'`) renders wording noting the match is probable/partial (محتمل/احتمال/تقريبي/جزئي) vs exact.
 * - Incorrect/object vote button on Confirmations uses «المعلومات غير صحيحة» or «ليس هو» and posts `not_him` or `info_incorrect`.
 * - Moderator queues on ApprovalsPage accept ClaimAsk-shaped items with `state`, `name`/`nasab`, `relation`, `father`, `targetId`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InviteFlow } from '../invite/InviteFlow';
import { JoinFlow, JoinStatusView } from '../join/JoinFlow';
import { Confirmations } from '../imports/ImportScreen';
import { ApprovalsPage } from '../governance/Governance';

type MockRoute = (url: string, init?: RequestInit) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

function installFetchMock(handler: MockRoute) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body ?? null;
    calls.push({ url, method, body: parsedBody });
    const res = await handler(url, init);
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, fetchMock };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WP3 UI Acceptance (D-273)', () => {
  it('F4-04: InviteFlow safe-question fallback skips name check, calls relatives-confirm, and shows pending status + ChooseSignIn + not-me', async () => {
    const { calls } = installFetchMock((url, init) => {
      if (url === '/api/invites/tok-f404' && (!init?.method || init.method === 'GET')) {
        return {
          body: {
            kind: 'personal',
            state: 'open',
            inviteeName: 'سعد',
            inviterName: 'خالد',
            givenName: 'سعد',
            familyName: 'التميمي',
            attemptsLeft: 3,
            fallback: 'relatives_confirm',
          },
        };
      }
      if (url === '/api/invites/tok-f404/relatives-confirm' && init?.method === 'POST') {
        return {
          body: {
            ok: true,
            kind: 'personal',
            state: 'pending_confirm',
            inviteeName: 'سعد',
            inviterName: 'خالد',
            givenName: 'سعد',
            familyName: 'التميمي',
            attemptsLeft: 3,
          },
        };
      }
      if (url.startsWith('/api/auth/')) {
        return { body: { google: true, password: true } };
      }
      return { body: {} };
    });

    render(<InviteFlow token="tok-f404" />);

    await waitFor(() => {
      expect(screen.getByText(/خالد/)).toBeTruthy();
    });

    // Does NOT render a verification name input (`checkWith` prompt) or spend an attempt
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(/للتحقق/)).toBeNull();

    // Keeps «هذه الدعوة ليست لي» and offers confirm-via-relatives action
    const notMeBtn = screen.getByRole('button', { name: /هذه الدعوة ليست لي/ });
    expect(notMeBtn).toBeTruthy();
    const confirmBtn = screen
      .getAllByRole('button')
      .find((b) => !/هذه الدعوة ليست لي/.test(b.textContent ?? ''));
    expect(confirmBtn).toBeTruthy();

    fireEvent.click(confirmBtn!);

    await waitFor(() => {
      expect(calls.some((c) => c.url === '/api/invites/tok-f404/relatives-confirm' && c.method === 'POST')).toBe(true);
    });
    expect(calls.some((c) => c.url.includes('/verify'))).toBe(false);

    await waitFor(() => {
      expect(screen.getByText(/علاقتك بالعائلة تحت التأكيد/)).toBeTruthy();
      expect(screen.getByText(/احفظ دخولك/)).toBeTruthy();
      expect(screen.getByRole('button', { name: /هذه الدعوة ليست لي/ })).toBeTruthy();
    });
  });

  it('F4-01 / F4-02 / F4-05: JoinStatusView shows wave/expiry, safe invite context, pending_scope, and /tree + /join?ownFamily=1 links', () => {
    const { rerender } = render(
      <JoinStatusView
        s={{
          state: 'pending_confirm',
          name: 'سعد بن فهد التميمي',
          yes: 0,
          required: 2,
          asked: true,
          canRetry: false,
          hasPerson: true,
          wave: 2,
          waveExpiresAt: '2026-12-20T00:00:00Z',
          inviteContext: { via: 'personal_invite', inviterRelation: 'عمك' },
        }}
      />
    );

    const textA = document.body.textContent ?? '';
    expect(textA).toContain('علاقتك بالعائلة تحت التأكيد');
    expect(textA).toMatch(/(الجولة|الموجة|المرحلة).*(٢|2|الثانية)/);
    expect(textA).toMatch(/(ينتهي|تنتهي|انتهاء|مهلة|يوم|أيام|٢٠٢٦|2026|20)/);
    expect(textA).toContain('عمك');
    expect(textA).toContain('زوجتك أو زوجك وأبناءك فقط');

    const linksA = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(linksA).toContain('/tree');
    expect(linksA).toContain('/join?ownFamily=1');

    rerender(
      <JoinStatusView
        s={{
          state: 'pending_confirm',
          name: 'سعد بن فهد التميمي',
          yes: 1,
          required: 2,
          asked: true,
          canRetry: false,
          hasPerson: true,
          wave: 1,
          waveExpiresAt: '2026-12-18T00:00:00Z',
          inviteContext: { via: 'family_link', inviterRelation: null },
        }}
      />
    );

    const textB = document.body.textContent ?? '';
    expect(textB).toContain('عبر رابط العائلة');
    expect(textB).toMatch(/(الجولة|الموجة|المرحلة).*(١|1|الأولى)/);
    expect(textB).toContain('زوجتك أو زوجك وأبناءك فقط');
    expect(textB).not.toContain('null');
  });

  it('D-276: JoinFlow handles 409 same_name_family_exists by showing candidates and allowing familyRef match OR differentFamily: true', async () => {
    const { calls } = installFetchMock((url, init) => {
      if (url.startsWith('/api/join/tribes')) return { body: ['تميم'] };
      if (url.startsWith('/api/join/families')) return { body: [] };
      if (url === '/api/join/start' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}'));
        if (body.differentFamily) {
          return { body: { ok: true } };
        }
        return {
          status: 409,
          body: {
            error: 'same_name_family_exists',
            families: [
              {
                ref: 'f1',
                name: 'التميمي',
                tribe: 'تميم',
                trees: 2,
                card: { about: 'نبذة قصيرة', stats: { total: 40 } },
              },
            ],
          },
        };
      }
      if (url === '/api/join/match' && init?.method === 'POST') {
        return { body: { match: 'none', tier: 'none', ask: null } };
      }
      return { body: {} };
    });

    // Flow A: select existing family candidate (familyRef: 'f1') to search/match against it
    const { unmount } = render(<JoinFlow ownFamily />);

    // Step 1a: Family name
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'التميمي' } });
    fireEvent.click(screen.getByRole('button', { name: /التالي/ }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /إنشاء عائلة جديدة/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /إنشاء عائلة جديدة/ }));

    // Step 1b: Tribe -> submit
    await waitFor(() => {
      expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0);
    });
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: 'تميم' } });
    const tribeSubmit = screen.getAllByRole('button').find((b) => (b as HTMLButtonElement).type === 'submit')!;
    fireEvent.click(tribeSubmit);

    // Step 2: Name (given, father) -> submit
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /تابع إنشاء العائلة/ })).toBeTruthy();
    });
    const nameInputs = screen.getAllByRole('textbox');
    fireEvent.change(nameInputs[0]!, { target: { value: 'سعد' } });
    fireEvent.change(nameInputs[1]!, { target: { value: 'فهد' } });
    fireEvent.click(screen.getByRole('button', { name: /تابع إنشاء العائلة/ }));

    // Step 3 (or 4): gender / start tree
    await waitFor(() => {
      const startBtn = screen.getAllByRole('button').find((b) => /أنثى|ذكر|ابدأ|أنشئ|التالي/.test(b.textContent ?? ''));
      expect(startBtn).toBeTruthy();
    });
    const maleChoice = screen.queryByRole('radio', { name: /ذكر/ }) ?? screen.queryByRole('button', { name: /^ذكر$/ });
    if (maleChoice) fireEvent.click(maleChoice);
    const submitStart = screen.getAllByRole('button').find((b) => (b as HTMLButtonElement).type === 'submit');
    if (submitStart) fireEvent.click(submitStart);

    await waitFor(() => {
      expect(calls.some((c) => c.url === '/api/join/start')).toBe(true);
    });

    await waitFor(() => {
      const bodyText = document.body.textContent ?? '';
      expect(bodyText).toContain('التميمي');
      expect(bodyText).toContain('تميم');
      expect(bodyText).toContain('نبذة قصيرة');
    });

    const selectFamilyBtn = screen.getByRole('button', { name: /ابحث|اختر|التميمي/ });
    fireEvent.click(selectFamilyBtn);

    await waitFor(() => {
      const matchCall = calls.find((c) => c.url === '/api/join/match');
      expect(matchCall).toBeTruthy();
      expect((matchCall?.body as { familyRef?: string }).familyRef).toBe('f1');
    });

    unmount();

    // Flow B: explicitly choose creating an independent family -> re-submits POST /api/join/start with differentFamily: true
    render(<JoinFlow ownFamily />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'التميمي' } });
    fireEvent.click(screen.getByRole('button', { name: /التالي/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /إنشاء عائلة جديدة/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /إنشاء عائلة جديدة/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0);
    });
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: 'تميم' } });
    fireEvent.click(screen.getAllByRole('button').find((b) => (b as HTMLButtonElement).type === 'submit')!);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /تابع إنشاء العائلة/ })).toBeTruthy();
    });
    const nameInputsB = screen.getAllByRole('textbox');
    fireEvent.change(nameInputsB[0]!, { target: { value: 'سعد' } });
    fireEvent.change(nameInputsB[1]!, { target: { value: 'فهد' } });
    fireEvent.click(screen.getByRole('button', { name: /تابع إنشاء العائلة/ }));
    await waitFor(() => {
      const startBtn = screen.getAllByRole('button').find((b) => /أنثى|ذكر|ابدأ|أنشئ|التالي/.test(b.textContent ?? ''));
      expect(startBtn).toBeTruthy();
    });
    const maleChoiceB = screen.queryByRole('radio', { name: /ذكر/ }) ?? screen.queryByRole('button', { name: /^ذكر$/ });
    if (maleChoiceB) fireEvent.click(maleChoiceB);
    const submitStartB = screen.getAllByRole('button').find((b) => (b as HTMLButtonElement).type === 'submit');
    if (submitStartB) fireEvent.click(submitStartB);

    await waitFor(() => {
      expect(document.body.textContent ?? '').toContain('نبذة قصيرة');
    });

    const createIndependentBtn = screen.getByRole('button', { name: /عائلة مستقلة|أنشئ عائلة|مستقلة|مختلفة/ });
    fireEvent.click(createIndependentBtn);

    await waitFor(() => {
      const startWithDiff = calls.find(
        (c) => c.url === '/api/join/start' && (c.body as { differentFamily?: boolean })?.differentFamily === true
      );
      expect(startWithDiff).toBeTruthy();
    });
  });

  it('JoinFlow shows probable-match guidance for tier: possible distinct from tier: exact without exposing tree internals', async () => {
    let currentTier: 'possible' | 'exact' = 'possible';
    installFetchMock((url, init) => {
      if (url === '/api/join/link/fam-tok') {
        return { body: { family: 'التميمي', count: 12 } };
      }
      if (url === '/api/join/match' && init?.method === 'POST') {
        return { body: { match: 'one', tier: currentTier, ask: 1 } };
      }
      return { body: {} };
    });

    const { unmount } = render(<JoinFlow token="fam-tok" />);
    await waitFor(() => {
      expect(document.body.textContent ?? '').toContain('التميمي');
    });

    const inputs = screen.getAllByRole('textbox');
    if (inputs[0]) fireEvent.change(inputs[0], { target: { value: 'سعد' } });
    if (inputs[1]) fireEvent.change(inputs[1], { target: { value: 'فهد' } });
    const submitBtn = screen.getAllByRole('button').find((b) => (b as HTMLButtonElement).type === 'submit') ?? screen.getAllByRole('button')[0]!;
    fireEvent.click(submitBtn);

    await waitFor(() => {
      const text = document.body.textContent ?? '';
      expect(text).toMatch(/(محتمل|احتمال|تقريبي|قد يكون|تطابق غير مؤكد|جزئي)/);
      expect(text).not.toMatch(/treeId|p-\d+|internal/i);
    });

    unmount();
    currentTier = 'exact';
    render(<JoinFlow token="fam-tok" />);
    await waitFor(() => {
      expect(document.body.textContent ?? '').toContain('التميمي');
    });

    const inputsExact = screen.getAllByRole('textbox');
    if (inputsExact[0]) fireEvent.change(inputsExact[0], { target: { value: 'سعد' } });
    if (inputsExact[1]) fireEvent.change(inputsExact[1], { target: { value: 'فهد' } });
    const submitExact = screen.getAllByRole('button').find((b) => (b as HTMLButtonElement).type === 'submit') ?? screen.getAllByRole('button')[0]!;
    fireEvent.click(submitExact);

    await waitFor(() => {
      expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
    });
    expect(document.body.textContent ?? '').not.toMatch(/(محتمل|احتمال|تقريبي)/);
  });

  it('Confirmations displays wave, expiry, safe inviteContext (without leaking null relation) and info_incorrect / not_him action', async () => {
    const { calls } = installFetchMock((url, init) => {
      if (url === '/api/claims/pending') {
        return {
          body: [
            {
              id: 'c1',
              nasab: 'خالد بن سعد التميمي',
              father: 'سعد',
              given: 'خالد',
              askedAt: '2026-12-01T00:00:00Z',
              targetId: 'p1',
              asChild: true,
              gender: 'm',
              wave: 1,
              expiresAt: '2026-12-08T00:00:00Z',
              inviteContext: { via: 'personal_invite', inviterRelation: 'عمك' },
            },
            {
              id: 'c2',
              nasab: 'نورة بنت سعد التميمي',
              father: 'سعد',
              given: 'نورة',
              askedAt: '2026-12-01T00:00:00Z',
              targetId: 'p1',
              asChild: true,
              gender: 'f',
              wave: 1,
              expiresAt: '2026-12-08T00:00:00Z',
              inviteContext: { via: 'personal_invite', inviterRelation: null },
            },
          ],
        };
      }
      if (url === '/api/claims/c1/vote' && init?.method === 'POST') {
        return { body: { state: 'disputed' } };
      }
      if (url.includes('pending')) return { body: [] };
      return { body: [] };
    });

    render(<Confirmations />);

    await waitFor(() => {
      expect(document.body.textContent ?? '').toContain('خالد بن سعد التميمي');
    });

    const text = document.body.textContent ?? '';
    expect(text).toMatch(/(الجولة|الموجة|المرحلة).*(١|1|الأولى)/);
    expect(text).toMatch(/(ينتهي|تنتهي|انتهاء|مهلة|يوم|أيام|٢٠٢٦|2026|8)/);
    expect(text).toContain('عمك');
    expect(text).not.toContain('null');
    expect(text).not.toContain('undefined');

    expect(screen.getAllByRole('button', { name: /نعم/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /لا أعرفه/ }).length).toBeGreaterThan(0);
    const incorrectBtns = screen.getAllByRole('button', { name: /المعلومات غير صحيحة|ليس هو/ });
    expect(incorrectBtns.length).toBeGreaterThan(0);

    fireEvent.click(incorrectBtns[0]!);
    await waitFor(() => {
      const voteCall = calls.find((c) => c.url === '/api/claims/c1/vote' && c.method === 'POST');
      expect(voteCall).toBeTruthy();
      expect(['not_him', 'info_incorrect']).toContain((voteCall?.body as { answer?: string }).answer);
    });
  });

  it('ApprovalsPage renders disputed & unlinked moderator queues (including veiled كريمة + /tree/:targetId) and ignores 403 not_moderator', async () => {
    installFetchMock((url) => {
      if (url === '/api/claims/disputes') {
        return {
          body: [
            {
              id: 'd1',
              state: 'disputed',
              name: 'كريمة',
              nasab: 'كريمة',
              father: 'فهد التميمي',
              relation: 'ابنة فهد التميمي',
              gender: 'f',
              targetId: 't-fahd',
              askedAt: '2026-12-01T00:00:00Z',
              disputedAt: '2026-12-03T00:00:00Z',
            },
          ],
        };
      }
      if (url === '/api/claims/unlinked') {
        return {
          body: [
            {
              id: 'u1',
              state: 'expired_unlinked',
              name: 'زيد بن ناصر التميمي',
              nasab: 'زيد بن ناصر التميمي',
              father: 'ناصر التميمي',
              relation: 'ابن ناصر التميمي',
              targetId: 't-nasser',
              askedAt: '2026-11-15T00:00:00Z',
              expiredAt: '2026-11-29T00:00:00Z',
            },
          ],
        };
      }
      return { body: [] };
    });

    const { unmount } = render(<ApprovalsPage />);

    await waitFor(() => {
      const text = document.body.textContent ?? '';
      expect(text).toContain('كريمة');
      expect(text).toContain('ابنة فهد التميمي');
      expect(text).toContain('زيد بن ناصر التميمي');
    });

    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/tree/t-fahd');
    expect(hrefs).toContain('/tree/t-nasser');

    unmount();

    // Non-moderator receives 403 not_moderator silently without crashing or showing error alert
    installFetchMock((url) => {
      if (url === '/api/claims/disputes' || url === '/api/claims/unlinked') {
        return { status: 403, body: { error: 'not_moderator' } };
      }
      return { body: [] };
    });

    render(<ApprovalsPage />);

    await waitFor(() => {
      expect(screen.getByText(/لا شيء ينتظر موافقتك/)).toBeTruthy();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

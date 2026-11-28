import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { queueRound } from '../games/api';
import { RUN, makeApi, rng, type Ctl } from '../games/engines';

// Qurba Games R1 (D-113 to D-117): seeded rounds, the hub, challenges, privacy and the guest round from WhatsApp.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

const GAMES = ['matrix', 'seq', 'eagle', 'color', 'pattern', 'rotate'] as const;
const settings = { resultsAudience: 'verified', championsOptIn: null, acceptChallenges: true };
const summary = {
  games: GAMES.map(g => ({ game: g, rounds: g === 'matrix' ? 2 : 0, index: null, best: g === 'matrix' ? 2400 : null, history: [] })),
  abilities: [{ ability: 'memory', index: null, rounds: 2, roundsNeeded: 1 }, { ability: 'attention', index: null, rounds: 0, roundsNeeded: 3 }, { ability: 'reasoning', index: null, rounds: 0, roundsNeeded: 3 }],
  overall: null, firstVisit: false,
  workout: [{ game: 'matrix', done: true }, { game: 'eagle', done: false }, { game: 'pattern', done: false }],
  challenges: [
    { id: 'c1', game: 'color', dir: 'in', other: { personId: 'p2', name: 'سعد', title: 'عمك' }, myScore: null, theirScore: 1800, state: 'waiting_me', viaWhatsApp: false, createdAt: new Date(Date.now() - 5 * 60_000).toISOString() },
    { id: 'c2', game: 'color', dir: 'out', other: { personId: 'p3', name: 'فهد', title: 'أخوك' }, myScore: 1600, theirScore: null, state: 'waiting_them', viaWhatsApp: false, createdAt: new Date(Date.now() - 25 * 60 * 60_000).toISOString() },
  ],
  settings,
};
const champions = { month: { start: '', end: '' }, optIn: null, family: { rounds: 4, players: 2 }, perGame: GAMES.map(g => ({ game: g, name: g, top: g === 'matrix' ? { hidden: true } : null, improved: null })), branches: null, bands: [] };

describe('games', () => {
  it('the same seed gives the same round to both relatives', async () => {
    const a = rng(42), b = rng(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    const first = async (seed: number) => {
      const arena = document.createElement('div'); const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
      const hud = { progress: () => undefined, timer: () => undefined, feedback: () => undefined, announce: () => undefined };
      void RUN.pattern(makeApi(arena, hud, ctl, false, seed, true), ctl).catch(() => undefined);
      await Promise.resolve();
      const html = arena.innerHTML; ctl.aborted = true; ctl.cleanups.forEach(f => f()); return html;
    };
    expect(await first(7)).toBe(await first(7));
    expect(await first(7)).toContain('gm-opts');
  });

  it('hub: a waiting challenge, today\'s workout without streaks, and a hidden champion stays hidden', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/games') ? reply(summary) : url.endsWith('/api/games/champions') ? reply(champions) : reply({ error: 'not_found' }, 404)));
    render(<Root path="/games" search="" />);
    // D-126: «العب · التحديات · الأبطال · قدراتي»; a count on the challenges waiting for me.
    const chTab = await screen.findByRole('tab', { name: 'التحديات، ١ جديد' });
    expect(screen.getAllByText(/بلا عدّاد أيام/).length).toBeGreaterThan(0);
    expect(screen.getByText(/تقرّبك من أقاربك/)).toBeTruthy(); // note 10: the purpose
    expect(screen.getByRole('link', { name: 'تابع التمرين' }).getAttribute('href')).toBe('/games/eagle');
    expect(screen.getByText('أفضل نتيجة: ٢٤٠٠')).toBeTruthy();
    expect(await screen.findByText(/لا بطل بعد هذا الشهر/)).toBeTruthy();
    expect(screen.queryByText(/يوم متتالي|سلسلة/)).toBeNull();
    await act(async () => { fireEvent.click(chTab); });
    // D-121: the challenger is named by his kinship and opens in the tree.
    const who = screen.getAllByRole('link', { name: 'عمك سعد' });
    expect(who[0]!.getAttribute('href')).toBe('/tree/p2');
    expect(who[0]!.closest('b')!.textContent).toBe('عمك سعد تحدّاك في «تحدي الألوان»');
    expect(screen.getByRole('link', { name: 'العب' }).getAttribute('href')).toBe('/games/challenge/c1');
    expect(screen.getByText('قبل ٥ دقائق').closest('li')?.querySelector('a[href="/games/challenge/c1"]')).toBeTruthy();
    expect(screen.getByText('أمس').closest('li')?.querySelector('a[href="/games/challenge/c2"]')).toBeTruthy();
    history.replaceState(null, '', '/');
  });

  it('opens playable games while the member summary is waiting', async () => {
    const pending = new Promise<Response>(() => {});
    vi.stubGlobal('fetch', vi.fn(() => pending));
    render(<Root path="/games" search="" />);

    expect(screen.getByRole('link', { name: 'ذاكرة المواقع' }).getAttribute('href')).toBe('/games/matrix');
    expect(screen.getByRole('status').textContent).toContain('جارٍ تحميل');
  });

  it('keeps the workout and game links available when an older API returns weekly champions', async () => {
    const weeklyChampions = {
      week: champions.month,
      perAbility: [{ ability: 'all', week: { top: null, improved: null }, overall: { top: null }, me: { week: null, overall: null } }],
    };
    const fetch = vi.fn((url: string) => url.endsWith('/api/games') ? reply(summary) : reply(weeklyChampions));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/games" search="" />);

    const status = await screen.findByText('تعذّر عرض ترتيب الأبطال الآن.');
    expect(status.getAttribute('role')).toBe('status');
    expect(screen.getByRole('link', { name: 'تابع التمرين' }).getAttribute('href')).toBe('/games/eagle');
    expect(screen.getByRole('link', { name: /ذاكرة المواقع.*أفضل نتيجة/ }).getAttribute('href')).toBe('/games/matrix');
    fireEvent.click(screen.getByRole('tab', { name: 'الأبطال' }));
    expect(screen.getByText('تعذّر عرض ترتيب الأبطال الآن.')).toBeTruthy();
    history.replaceState(null, '', '/');
  });

  it('loads and displays the games hub while queued round uploads and champions are waiting', async () => {
    localStorage.setItem('qurba.games.pending', JSON.stringify([
      { game: 'matrix', score: 2400, seed: 42, detail: {}, clientId: 'synthetic-round' },
    ]));
    const pending = new Promise<Response>(() => {});
    let finishRound: (response: Response) => void = () => {};
    const upload = new Promise<Response>(done => { finishRound = done; });
    const fetch = vi.fn((url: string) => url.endsWith('/api/games') ? reply(summary) : url.endsWith('/rounds') ? upload : pending);
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/games" search="" />);

    expect(await screen.findByRole('link', { name: 'تابع التمرين' })).toBeTruthy();
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/games');
    const recent = { game: 'seq' as const, score: 300, seed: 2, detail: {}, clientId: 'more-recent-round' };
    queueRound(recent);
    await act(async () => {
      finishRound(await reply({ ok: true }));
    });
    expect(JSON.parse(localStorage.getItem('qurba.games.pending') ?? '[]')).toEqual([recent]);
  });

  it('selects a relative found by first and father name outside the initial list', async () => {
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/games/relatives/search')
      ? reply([{ personId: 'p2', name: 'فهد', title: 'ابن عمك', joined: true, generation: 0 }])
      : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/games/challenge" search="" />);
    await screen.findByText('لا يوجد قريب بهذا الاسم.');
    const input = screen.getByRole('searchbox', { name: 'ابحث عن قريب' });
    fireEvent.change(input, { target: { value: 'فهد عبدالله' } });
    const choose = await screen.findByRole('button', { name: 'اختر ابن عمك فهد' });
    expect(fetch).toHaveBeenCalledWith('/api/games/relatives/search', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ query: 'فهد عبدالله' }),
    }));
    fireEvent.change(input, { target: { value: 'فهد عبدالله ' } });
    fireEvent.click(choose);
    expect(await screen.findByRole('heading', { name: /تحدَّ ابن عمك فهد/ })).toBeTruthy();
  });

  it('sends an in-app challenge first and only opens the WhatsApp preview on request', async () => {
    const text = 'يا سعد، العب الجولة من https://qorbaa.test/games/challenge/c1';
    const fetch = vi.fn((url: string, _init?: RequestInit) => url.endsWith('/games/relatives')
      ? reply([{ personId: 'p2', name: 'سعد', title: 'عمك', joined: true, generation: 1 }])
      : reply({ id: 'c1', joined: true, link: 'https://qorbaa.test/games/challenge/c1', text }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/games/challenge" search="?round=r1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أرسل التحدي إلى عمك سعد' }));
    expect(await screen.findByRole('heading', { name: 'أُرسل التحدي في قُربى' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'العودة إلى التحديات' }).getAttribute('href')).toBe('/games#challenges');
    expect(screen.queryByRole('link', { name: 'أرسل عبر واتساب' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'مشاركة إضافية عبر واتساب' }));
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'أرسل عبر واتساب' }).getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(text)}`);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/games/challenges'))).toHaveLength(1);
  });

  it('keeps WhatsApp as the primary delivery route for a relative without an account', async () => {
    const text = 'تحدٍّ من قريبك https://qorbaa.test/g/guest';
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/games/relatives')
      ? reply([{ personId: 'p2', name: 'سعد', title: 'عمك', joined: false, generation: 1 }])
      : reply({ id: 'c1', joined: false, link: 'https://qorbaa.test/g/guest', text })));
    render(<Root path="/games/challenge" search="?round=r1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'اختر عمك سعد' }));
    expect(await screen.findByRole('heading', { name: 'أرسل التحدي عبر واتساب' })).toBeTruthy();
    const share = screen.getByRole('link', { name: 'أرسل عبر واتساب' });
    expect(share.classList.contains('primary')).toBe(true);
    expect(share.getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(text)}`);
    expect(screen.queryByText(/أرسلنا لقريبك إشعارًا/)).toBeNull();
  });

  it('privacy: a man is not offered «المحارم والنساء»; a change is saved', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'PUT' ? reply({ ...settings, resultsAudience: 'close' }) : reply(summary));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/games/privacy" search="" />);
    expect(await screen.findByRole('radio', { name: 'أقاربي الموثقون' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'المحارم والنساء' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'أقاربي المقرّبون' }));
    await waitFor(() => expect(fetch.mock.calls.some(c => (c[1] as RequestInit | undefined)?.method === 'PUT')).toBe(true));
    const put = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'PUT')! as unknown[];
    expect(JSON.parse(String((put[1] as RequestInit).body))).toEqual({ resultsAudience: 'close' });
  });

  it('guest from WhatsApp: sees only the first name and score, then compares and is offered the personal invitation', async () => {
    const view = { game: 'pattern', ability: 'reasoning', abilityName: 'الاستدلال', seed: 9, fromName: 'خالد', toName: 'فهد', fromScore: 900, guestScore: 1100, expired: false, joined: false, standing: { betterThan: 72, players: 40 }, family: { name: 'أسرة سعد', rank: 3, of: 12 } };
    const fetch = vi.fn((url: string) => url.endsWith('/invite') ? reply({ link: '/i/abc' }) : reply(view));
    vi.stubGlobal('fetch', fetch);
    const assign = vi.fn(); vi.stubGlobal('location', { ...window.location, assign });
    render(<Root path="/g/tok_123" search="" />);
    expect(await screen.findByText('تغلّبت على خالد!')).toBeTruthy();
    // Owner's note 4: where he stands, his family's rank, other games need joining.
    expect(screen.getByText('نتيجتك أفضل من ٧٢٪ من لاعبي قُربى في «اكتشف النمط»')).toBeTruthy();
    expect(screen.getByText(/هذا ترتيب في قوة الاستدلال/)).toBeTruthy();
    expect(screen.getByText('أسرة سعد في المرتبة ٣ من ١٢ أسر هذا الشهر')).toBeTruthy(); // note 5: the «أسرة»
    expect(screen.getAllByRole('button', { name: 'سجّل لتلعبها' })).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'قبول الدعوة والتسجيل' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/i/abc'));
  });

  it('a challenge already played shows both scores and the ways to reconnect', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ id: 'c1', game: 'rotate', dir: 'out', other: { personId: '11111111-1111-1111-1111-111111111111', name: 'سعد', title: 'عمك' }, myScore: 600, theirScore: 900, state: 'done', viaWhatsApp: false, seed: 3, canCall: true })));
    render(<Root path="/games/challenge/22222222-2222-2222-2222-222222222222" search="" />);
    expect(await screen.findByText('تفوّق سعد في هذه الجولة.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'عمك سعد' }).getAttribute('href')).toBe('/tree/11111111-1111-1111-1111-111111111111'); // D-121
    expect(screen.getByRole('button', { name: 'هنّئه' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'اتصل به' }).getAttribute('href')).toBe('/tree/11111111-1111-1111-1111-111111111111');
  });

  it('guest from WhatsApp may practise first (owner\'s note 2); practice is not sent', async () => {
    const view = { game: 'pattern', seed: 9, fromName: 'خالد', toName: 'فهد', fromScore: 900, guestScore: null, expired: false, joined: false };
    const fetch = vi.fn(() => reply(view));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/g/tok_123" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'تدرّب أولًا (لا تُحسب)' }));
    expect(await screen.findByText(/تدريب/)).toBeTruthy();
    expect(fetch.mock.calls.every(c => !(c as unknown[])[1] || ((c as unknown[])[1] as RequestInit).method !== 'POST')).toBe(true);
  });
});

describe('D-126/D-127: champions first, the best beside me', () => {
  it('«العب» opens with the champions strip; «الأبطال» sets the best beside me and the best أسرة beside mine', async () => {
    const pa = (ability: string, name: string, top: object | null, me: number | null, ranking: object) => ({ ability, name, month: { top, improved: null }, overall: { top }, me: { month: me, overall: me }, ranking });
    const fahd = { personId: 'f', name: 'فهد', title: 'ابن عمك', value: 912 };
    const champs = { ...champions, month: { start: 'm1', end: '' }, optIn: true,
      perAbility: [
        pa('all', 'الدرجة الكاملة', fahd, 744, { of: 23, mine: 4, top: [fahd, { personId: 'h', name: 'هيلة', title: 'عمتك', value: 860 }, { hidden: true, value: 801 }, { personId: 'me', name: 'خالد', title: 'أنت', value: 744, me: true }] }),
        pa('memory', 'الذاكرة', { ...fahd, value: 948 }, 690, { of: 21, mine: 6, top: [{ ...fahd, value: 948 }] }),
        pa('attention', 'التركيز', null, null, { of: 0, mine: null, top: [] }),
        pa('reasoning', 'الاستدلال', null, null, { of: 0, mine: null, top: [] }),
      ],
      branches: { family: 'الاصطناعي', formula: '', list: [], levels: [{ key: 'g2', name: 'الأسر الكبرى', about: '', generation: 2, list: [
        { personId: 'a', name: 'أسرة عبدالله', players: 9, joined: 12, score: 78 }, { personId: 's', name: 'أسرة سعد', mine: true, players: 7, joined: 10, score: 66 }] }] } };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/games') ? reply(summary) : url.endsWith('/api/games/champions') ? reply(champs) : reply({ error: 'not_found' }, 404)));
    render(<Root path="/games" search="" />);
    expect(await screen.findByText('أنت في المرتبة ٤ من ٢٣ في الدرجة الكاملة. أسرة سعد في المرتبة ٢ من ٢ في الأسر الكبرى.')).toBeTruthy();
    expect(screen.getAllByText('ابن عمك فهد')).toHaveLength(2); // champion of the full score and of memory
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'المزيد' })); });
    expect(screen.getByRole('tab', { name: 'الأبطال' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('ترتيب هذا الشهر الهجري')).toBeTruthy();
    expect(screen.getByText('أنت · المرتبة ٤ من ٢٣')).toBeTruthy();
    expect(screen.getByText('يفصلك عن البطل ١٦٨ نقطة.')).toBeTruthy();
    expect(screen.getByText('🔒 قريب أخفى اسمه')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'الذاكرة' }));
    expect(screen.getByText('أنت · المرتبة ٦ من ٢١')).toBeTruthy();
    expect(screen.getAllByText('أنت').length).toBeGreaterThan(1); // my row added after the first five
    expect(screen.getByText('أسرتك · المرتبة ٢ من ٢')).toBeTruthy();
    expect(screen.getByText(/تفصلكم ١٢ نقطة/)).toBeTruthy();
    history.replaceState(null, '', '/');
  });
});

describe('owner\'s reports of 2026-11-24', () => {
  it('an empty families result explains that three of my أسرة must play, and invites them', async () => {
    const pa = (ability: string, name: string, me: number | null, extra: object = {}) => ({ ability, name, month: { top: null, improved: null }, overall: { top: null }, me: { month: me, overall: me }, ranking: { of: 0, mine: null, top: [] }, ...extra });
    const champs = { ...champions, month: { start: 'm2', end: '' }, optIn: true,
      perAbility: [pa('all', 'الدرجة الكاملة', null, { eligibility: { needed: ['reasoning'], note: '' } }), pa('memory', 'الذاكرة', 610), pa('attention', 'التركيز', 580), pa('reasoning', 'الاستدلال', null)],
      branches: { family: 'الاصطناعي', formula: 'f', list: [], levels: [{ key: 'g2', name: 'الأسر', about: 'أسر أبناء الجد إبراهيم', generation: 2, list: [
        { personId: 'a', name: 'أسرة عبدالله', mine: true, players: 2, joined: 3, score: null }, { personId: 's', name: 'أسرة سعد', players: 1, joined: 2, score: null }] }] } };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/games') ? reply(summary) : url.endsWith('/api/games/champions') ? reply(champs) : reply({ error: 'not_found' }, 404)));
    render(<Root path="/games" search="" />);
    expect(await screen.findByText(/لتظهر درجتك الكاملة العب جولة في الاستدلال\./)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'المزيد' })); });
    expect(screen.getByText('بقي الاستدلال')).toBeTruthy(); // not «لم تلعب هذا الشهر»: he did play
    expect(screen.getByText(/لا تظهر نتيجة الأسر حتى يلعب ثلاثة من أسرتك على الأقل هذا الشهر.*أكمل ذلك منها ٢ من ٣\. ادعُهم\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'تحدَّ أحدًا من أسرتك' }).getAttribute('href')).toBe('/games/challenge');
    expect(screen.getByRole('link', { name: 'ادعُ أقاربك إلى قُربى' }).getAttribute('href')).toBe('/invite');
    expect(screen.queryByText('أسر أبناء الجد إبراهيم')).toBeNull();
    history.replaceState(null, '', '/');
  });

  it('the champions page says the same on «الأسر» when no أسرة has a result', async () => {
    const champs = { ...champions, branches: { family: 'الاصطناعي', formula: 'f', list: [], levels: [{ key: 'g2', name: 'الأسر', about: '', generation: 2, list: [{ personId: 'a', name: 'أسرة عبدالله', mine: true, players: 0, joined: 3, score: null }] }] } };
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/games/champions') ? reply(champs) : reply({ error: 'not_found' }, 404)));
    render(<Root path="/games/champions" search="" />);
    fireEvent.click(await screen.findByRole('tab', { name: 'الأسر' }));
    expect(screen.getByText('لا تظهر نتيجة الأسر حتى يلعب ثلاثة من أسرتك على الأقل هذا الشهر، كلٌّ منهم جولة في الذاكرة والتركيز والاستدلال. ادعُهم.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ادعُ أقاربك إلى قُربى' })).toBeTruthy();
  });
});

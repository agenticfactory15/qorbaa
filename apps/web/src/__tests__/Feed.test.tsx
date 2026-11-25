import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ago } from '../frame/RelativeTime';

// Home = news feed (FR-030–035, FR-097). The server filters what is shown; the client never decides visibility.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const P1 = '11111111-1111-1111-1111-111111111111';
const post = (over = {}) => ({ id: P1, kind: 'occasion', subtype: null, body: 'عشاء العائلة', author: { personId: 'f', name: 'فهد', title: 'أخوك' }, about: null,
  occurs: { calendar: 'hijri_umq', y: 1448, m: 7, d: 3 }, place: 'الرياض', audience: 'verified', state: 'published', createdAt: '2026-11-12T10:00:00Z',
  likes: 2, liked: false, saved: false, comments: 1, mine: false, ...over });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('home feed', () => {
  it('signed out: the welcome screen', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'signed_out' }, 401)));
    render(<Root path="/" search="" />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
  });

  it('shows posts with relation titles and the occasion date in Hijri; like is keyed by post', async () => {
    const fetch = vi.fn((url: string) => url.includes('/api/feed') ? reply([post()]) : url.endsWith('/like') ? reply({ on: true }) : reply({ items: [], unread: 2 }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/" search="" />);
    expect(await screen.findByText('عشاء العائلة')).toBeTruthy();
    expect(screen.getByText('أخوك')).toBeTruthy();
    expect(screen.getByText('الموعد: ٣ رجب ١٤٤٨هـ')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'واتساب' })).toBeNull(); // only the author shares
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أعجبني · ٢' })); });
    expect(fetch.mock.calls.some(c => c[0] === `/api/posts/${P1}/like`)).toBe(true);
    expect(screen.getByRole('button', { name: 'أعجبك · ٣' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the author shares the text and the post’s link through WhatsApp', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/api/feed') ? reply([post({ mine: true })]) : reply({ items: [], unread: 0 })));
    render(<Root path="/" search="" />);
    const wa = await screen.findByRole('link', { name: 'شارك في واتساب' });
    const id = wa.closest('article')!.querySelector('a[href^="/post/"]')!.getAttribute('href');
    expect(wa.getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(`عشاء العائلة\nالموعد: ٣ رجب ١٤٤٨هـ\nالمكان: الرياض\n${location.origin}${id}`)}`);
  });
});

describe('posts have no save option', () => {
  it('the feed and the post page show like, comment and share only; no «احفظ» and no save call', async () => {
    const fetch = vi.fn((url: string) => url.includes('/api/feed') ? reply([post({ mine: true, saved: true })]) : url.includes(`/api/posts/${P1}`) ? reply({ ...post({ mine: true }), commentList: [] }) : reply({ items: [], unread: 0 }));
    vi.stubGlobal('fetch', fetch);
    const { unmount } = render(<Root path="/" search="" />);
    expect(await screen.findByText('عشاء العائلة')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /احفظ|محفوظ/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'أعجبني · ٢' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'شارك في واتساب' })).toBeTruthy();
    unmount();
    render(<Root path={`/post/${P1}`} search="" />);
    expect(await screen.findByText('عشاء العائلة')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /احفظ|محفوظ/ })).toBeNull();
    expect(fetch.mock.calls.some(c => String(c[0]).includes('/save'))).toBe(false);
  });
});

describe('publish', () => {
  it('news about a relative needs a subtype and a person; the button explains itself; reach per audience', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('posts/reach') ? reply({ verified: 12, close: 5, mahrams_women: 0, self: 0 })
      : url.includes('focus/me') ? reply({ me: 'f', person: { gender: 'm' } })
      : url.endsWith('/api/posts') ? reply(post({ kind: 'news', subtype: 'graduation', state: 'pending_subject_consent', mine: true })) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/publish" search="" />);
    expect(await screen.findByText(/يصل إلى ١٢/)).toBeTruthy();
    expect(screen.queryByLabelText(/المحارم والنساء فقط/)).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'خبر عن قريب' }));
    fireEvent.change(screen.getByLabelText('نص الخبر'), { target: { value: 'تخرجت من الجامعة' } });
    expect(screen.getByRole('button', { name: 'أكمل الخبر أولًا' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('تخرّج'));
    fireEvent.click(screen.getByLabelText('عني'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انشر' })); });
    const sent = fetch.mock.calls.find(c => c[0] === '/api/posts')! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ kind: 'news', body: 'تخرجت من الجامعة', audience: 'verified', subtype: 'graduation', aboutPersonId: 'f' });
    expect(await screen.findByRole('heading', { name: 'ينتظر الموافقة' })).toBeTruthy();
  });
});

describe('post page and comments', () => {
  it('quick replies and a guarded send button', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => init?.method === 'POST' ? reply({ id: 'c' }) : reply({ ...post({ kind: 'news', subtype: 'birth', occurs: null, place: null }), commentList: [{ id: 'c0', author: 'نورة', authorTitle: 'أختك', body: 'مبارك', mine: false, createdAt: '' }] }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/post/${P1}`} search="" />);
    expect(await screen.findByText('مبارك')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اكتب أولًا' }).hasAttribute('disabled')).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'جعله الله من مواليد السعادة' })); });
    const sent = fetch.mock.calls.find(c => (c[1] as RequestInit | undefined)?.method === 'POST')! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ body: 'جعله الله من مواليد السعادة' });
  });

  it('#68-15 and #68-10: the post says when it was shared, and a failed like says so instead of doing nothing', async () => {
    const now = Date.parse('2026-11-17T12:00:00Z');
    expect(ago('2026-11-17T11:59:40Z', now)).toBe('الآن');
    expect(ago('2026-11-17T11:55:00Z', now)).toBe('قبل ٥ دقائق');
    expect(ago('2026-11-17T09:00:00Z', now)).toBe('قبل ٣ ساعات');
    expect(ago('2026-11-16T10:00:00Z', now)).toBe('أمس');
    expect(ago('2026-11-14T10:00:00Z', now)).toBe('قبل ٣ أيام');
    const fetch = vi.fn((url: string) => url.includes('/api/feed') ? reply([post()]) : url.endsWith('/like') ? reply({ error: 'x' }, 500) : reply({ items: [], unread: 0 }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/" search="" />);
    const card = (await screen.findByText('عشاء العائلة')).closest('article')!;
    expect(card.querySelector('time')!.getAttribute('dateTime')).toBe('2026-11-12T10:00:00Z');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أعجبني · ٢' })); });
    expect((await screen.findByRole('alert')).textContent).toMatch(/تعذّر تسجيل الإعجاب/);
    expect(screen.getByRole('button', { name: 'أعجبني · ٢' }).getAttribute('aria-pressed')).toBe('false');
  });
});

it('shows the notification time in the same style as the family feed', async () => {
  const createdAt = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
  vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/api/inbox')
    ? reply({ items: [{ id: 'i1', text: 'خبر جديد', href: '/post/1', createdAt, read: true }], unread: 0 })
    : reply({})));
  render(<Root path="/inbox" search="" />);
  const time = await screen.findByText('أمس');
  expect(time.closest('a')?.getAttribute('href')).toBe('/post/1');
  expect(time.getAttribute('datetime')).toBe(createdAt);
  expect(time.getAttribute('title')).toBeTruthy();
});

describe('D-125: home tabs', () => {
  it('«أخبار أقاربي» · «يحتاجك» · «صِل رحمك», with counts of what is new; «يحتاجك» gathers what waits for me', async () => {
    localStorage.clear(); localStorage.setItem('qurba.seen.feed', '[]');
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString();
    const fetch = vi.fn((url: string) => {
      if (url.includes('/api/feed')) return reply([post()]);
      if (url.includes('/api/claims/pending')) return reply([{ id: 'c1', askedAt: fiveMinutesAgo, nasab: 'ماجد بن سلمان', father: 'سلمان', given: 'ماجد' }]);
      if (url.includes('/api/ihsan/direct')) return reply([{ id: 'd1', requester: 'أحد أقاربك', title: null, biller: 'الكهرباء', amount: 640, remaining: 400, state: 'open', mine: false, helping: false, household: 6, orphans: 2 }]);
      if (url.includes('/api/me')) return reply({ password: null, google: null });
      return reply([]);
    });
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/" search="" />);
    expect(await screen.findByText('عشاء العائلة')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'أخبار أقاربي' }).getAttribute('aria-selected')).toBe('true');
        const need = await screen.findByRole('tab', { name: 'يحتاجك، ٣ جديد' });
    await act(async () => { fireEvent.click(need); });
    expect(screen.getByText('احفظ دخولك ببريدك أو حساب Google')).toBeTruthy();
    expect(screen.getByText('فاتورة الكهرباء · بقي ٤٠٠ ر.س')).toBeTruthy();
    expect(screen.getByText('أحد أقاربك · أسرة من ٦ فيها يتيمان')).toBeTruthy();
    const claim = screen.getByText('هل تعرف ماجد بن سلمان؟').closest('li');
    expect(claim?.querySelector('time')?.textContent).toBe('قبل ٥ دقائق');
    expect(claim?.querySelector('time')?.dateTime).toBe(fiveMinutesAgo);
    expect(screen.getByText('احفظ دخولك ببريدك أو حساب Google').closest('li')?.querySelector('time')).toBeNull();
    expect(location.hash).toBe('#need');
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'أخبار أقاربي' })); });
    expect(screen.getByRole('tab', { name: 'يحتاجك' })).toBeTruthy(); // seen: the count is gone
    history.replaceState(null, '', '/');
  });
});

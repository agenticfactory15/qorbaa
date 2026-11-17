import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ago } from '../feed/Feed';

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

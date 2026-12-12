import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ShareCardView, type ShareCard } from '../timeline/Share';
import { appCss, declarationsOf, pxOf } from './parityCss';

// P3 (D-273 acceptance tests, written before the fix): the member home feed against the approved prototype
// `prototype/home-ihsan-r1/src.html` (function post(): avatar with the author's initial, author and time stacked, a kind
// tag, the body, then like / comment / share with counts; top tabs with a count of what is new). D-175 renamed the
// first tab «مجلس العائلة» to «أخبار أقاربي», so that name is correct and «مجلس» must not survive anywhere in the feed.

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const post = (over = {}) => ({
  id: '11111111-1111-1111-1111-111111111111', kind: 'text', subtype: null, body: 'الزيارة بعد العصر', author: { personId: 'f', name: 'فهد', title: 'أخوك' }, about: null,
  occurs: null, place: null, audience: 'verified', state: 'published', createdAt: hoursAgo(2), likes: 12, liked: false, saved: false, comments: 5, mine: false, ...over,
});
const POSTS = [
  post(),
  post({ id: '22222222-2222-2222-2222-222222222222', kind: 'news', subtype: 'birth', body: 'رُزق خالك بمولود', author: { personId: 'h', name: 'هيلة', title: 'عمتك', gender: 'f' }, createdAt: hoursAgo(26), likes: 31, comments: 9 }),
  post({ id: '33333333-3333-3333-3333-333333333333', kind: 'occasion', body: 'عشاء العائلة', occurs: { calendar: 'hijri_umq', y: 1448, m: 7, d: 3 }, place: 'الرياض', createdAt: hoursAgo(72), likes: 0, comments: 0 }),
];

function stub(posts: unknown[] = POSTS) {
  vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('feed/scopes') ? reply(['all'])
    : url.includes('timeline/shares') ? reply([])
    : url.includes('/api/feed') ? reply(posts)
    : reply({ items: [], unread: 0 })));
}
const card = async (text: string) => { const el = (await screen.findByText(text)).closest('article')!; return el; };

beforeEach(() => { localStorage.clear(); history.replaceState(null, '', '/'); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); history.replaceState(null, '', '/'); });

describe('home feed card: structure of the prototype post', () => {
  it('shows the author’s initial as an avatar, in the head, next to the author', async () => {
    stub(); render(<Root path="/" search="" />);
    const head = (await card('الزيارة بعد العصر')).querySelector('header')!;
    expect(within(head).getByText('ف', { exact: true }), 'initial of «فهد»').toBeTruthy();
    expect(within(head).getByText('فهد')).toBeTruthy();
  });

  it('guard: the head shows when it was posted in words (قبل ساعتين), not a bare date', async () => {
    stub(); render(<Root path="/" search="" />);
    expect((await card('الزيارة بعد العصر')).querySelector('header time')!.textContent).toBe('قبل ساعتين');
  });

  it('every post carries a kind label: a plain post is «خبر», a birth news is «مولود», an occasion is «مناسبة»', async () => {
    stub(); render(<Root path="/" search="" />);
    const plain = (await card('الزيارة بعد العصر')).querySelector('header')!;
    expect(within(plain).getByText('خبر', { exact: true })).toBeTruthy();
    const news = (await card('رُزق خالك بمولود')).querySelector('header')!;
    expect(within(news).getByText('مولود', { exact: true })).toBeTruthy();
    const occ = (await card('عشاء العائلة')).querySelector('header')!;
    expect(within(occ).getByText('مناسبة', { exact: true })).toBeTruthy();
  });

  it('guard: like and comment show their counts on the card, and the card is one article with its author as its name', async () => {
    stub(); render(<Root path="/" search="" />);
    const a = await card('الزيارة بعد العصر');
    expect(a.getAttribute('aria-labelledby')).toBeTruthy();
    expect(within(a).getByRole('button', { name: 'أعجبني · ١٢' }).textContent).toContain('١٢');
    expect(within(a).getByRole('link', { name: 'تعليق · ٥' }).textContent).toContain('٥');
  });

  it('guard: a post I have not seen is marked fresh (inline-start edge), and the old ones are not', async () => {
    localStorage.setItem('qurba.seen.feed', JSON.stringify(['22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333']));
    stub(); render(<Root path="/" search="" />);
    expect((await card('الزيارة بعد العصر')).classList.contains('fresh')).toBe(true);
    expect((await card('رُزق خالك بمولود')).classList.contains('fresh')).toBe(false);
    expect(declarationsOf(appCss(), '.post.fresh')['border-inline-start']).toMatch(/3px solid var\(--primary\)/);
  });
});

describe('home feed: top tabs with unread counts, D-175 naming', () => {
  it('tabs read أخبار أقاربي · يحتاجك · صِل رحمك, and the first one says how many are new while another tab is open', async () => {
    localStorage.setItem('qurba.seen.feed', '[]');
    history.replaceState(null, '', '/#need');
    stub(); render(<Root path="/" search="" />);
    const tabs = within(await screen.findByRole('tablist', { name: 'الرئيسية' })).getAllByRole('tab');
    expect(tabs.map(t => t.textContent?.replace(/[٠-٩]+$/, ''))).toEqual(['أخبار أقاربي', 'يحتاجك', 'صِل رحمك']);
    await waitFor(() => expect(screen.getByRole('tab', { name: 'أخبار أقاربي، ٣ جديد' })).toBeTruthy());
    expect(document.body.textContent).not.toContain('مجلس العائلة');
  });

  it('the empty feed speaks of «أخبار أقاربي», not the retired name «المجلس» (D-175)', async () => {
    stub([]); render(<Root path="/" search="" />);
    const empty = await screen.findByText(/لا شيء في/);
    expect(empty.textContent).not.toContain('المجلس');
  });
});

describe('timeline card in the feed (memory, family history, gathering) vs the prototype post', () => {
  const share = (over: Partial<ShareCard> = {}): ShareCard => ({ id: 's1', sourceKind: 'memory', href: '/wafa/x', title: 'ذكرى عن إبراهيم', body: 'كان يجمعنا كل جمعة', author: { name: 'هيلة', title: 'عمتك' }, audience: 'verified', createdAt: hoursAgo(24), mine: false, likes: 31, liked: false, comments: 9, ...over });

  it('a memory is labelled «ذكرى ومحاسن», family history «تاريخ العائلة», a gathering «لقاء»', () => {
    for (const [sourceKind, label] of [['memory', 'ذكرى ومحاسن'], ['family_event', 'تاريخ العائلة'], ['gathering', 'لقاء']] as const) {
      const { unmount } = render(<ShareCardView s={share({ sourceKind })} />);
      expect(screen.getByText(label, { exact: true }), sourceKind).toBeTruthy();
      unmount();
    }
  });

  it('it shows the author’s initial and when it was shared, like the post card', () => {
    render(<ShareCardView s={share()} />);
    const head = screen.getByRole('article').querySelector('header')!;
    expect(within(head).getByText('ه', { exact: true })).toBeTruthy();
    expect(head.querySelector('time')?.textContent).toBe('أمس');
  });

  it('its actions carry words under the icons, as the post card’s do: «أعجبني» and «علّق» (zero counts) or the counts', () => {
    render(<ShareCardView s={share({ likes: 0, comments: 0 })} />);
    const bar = screen.getByRole('article').querySelector('.post-actions')!;
    expect(within(bar as HTMLElement).getByText('أعجبني', { exact: true })).toBeTruthy();
    expect(within(bar as HTMLElement).getByText('علّق', { exact: true })).toBeTruthy();
  });
});

describe('home feed: readable cards (structure testable in CSS)', () => {
  const css = appCss();
  it('guard: body text is at least 16px and the card is a tokenised surface', () => {
    expect(pxOf(declarationsOf(css, '.post-body')['font-size'])).toBeGreaterThanOrEqual(16);
    expect(declarationsOf(css, '.card')['border-radius']).toBe('var(--radius-lg)');
  });
  it('the kind label and the like/comment words are not smaller than 12px', () => {
    expect(pxOf(declarationsOf(css, '.kind-chip')['font-size'])).toBeGreaterThanOrEqual(12);
    expect(pxOf(declarationsOf(css, '.post-actions .act .act-l')['font-size'])).toBeGreaterThanOrEqual(12);
  });
});

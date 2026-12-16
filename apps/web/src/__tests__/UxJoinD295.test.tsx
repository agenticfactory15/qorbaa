import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ChooseSignIn } from '../auth/AuthScreens';
import { SilaFive } from '../home/SilaFive';
import { markJustJoined } from '../member/WelcomeBody';

// Lead, owner ruling 2026-12-15 (D-295 (2), items 20–26): invite and join. Synthetic names only (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const TOKEN = 'c'.repeat(43);
// The account page loads its parts one after another; let them all answer before looking.
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); }); };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });

describe('D-295 item 20: a new member of general Qurba lands on the family app welcome', () => {
  const world = () => vi.fn((url: string) => {
    if (url.includes('/api/feed')) return reply([]);
    if (url.includes('/api/tree/focus/me')) return reply({ me: 'p1', person: { id: 'p1', name: 'سلمان خالد', gender: 'm', familyId: 'g1' } });
    if (url.includes('/api/groups/g1')) return reply({ id: 'g1', name: 'الاصطناعي', stats: { total: 42 } });
    return reply([]);
  });

  it('just verified: «حيّاك الله يا …» with the relatives count and «تصفح أقاربي الآن», no tour and no notifications sheet', async () => {
    markJustJoined();
    vi.stubGlobal('fetch', world());
    render(<Root path="/" search="" />);
    expect(await screen.findByRole('heading', { name: 'حيّاك الله يا سلمان' })).toBeTruthy();
    expect(await screen.findByText(/^٤١ من أقاربك في شجرة العائلة/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'تصفح أقاربي الآن' }).getAttribute('href')).toBe('/relatives');
    expect(screen.queryByRole('dialog')).toBeNull();
    // The tour waits for a later visit (this session), and the welcome shows once.
    expect(sessionStorage.getItem('qurba.tour')).toBe('1');
    expect(localStorage.getItem('qurba.just-joined')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أخبار العائلة' })); });
    expect(screen.getByRole('tab', { name: /أخبار أقاربي/ })).toBeTruthy();
  });

  it('a returning member (no fresh join) opens on the feed as before', async () => {
    vi.stubGlobal('fetch', world());
    render(<Root path="/" search="" />);
    expect(await screen.findByRole('tab', { name: /أخبار أقاربي/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /حيّاك الله/ })).toBeNull();
  });
});

describe('D-295 item 21: «لاحقًا» and signing out without a saved sign-in', () => {
  it('«لاحقًا» says the account stays on this device only', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ google: true, password: true, mail: true })));
    render(<ChooseSignIn later />);
    expect(await screen.findByText('إن اخترت «لاحقًا» يبقى حسابك على هذا الجهاز وحده حتى تحفظ دخولك.')).toBeTruthy();
  });

  it('an account with no sign-in method is warned and offered to save first; one with a password signs out at once', async () => {
    const fetch = vi.fn((url: string) => url.endsWith('/me') ? reply({ signedIn: true, password: null, google: false })
      : url.endsWith('/logout') ? reply({ ok: true }) : url.endsWith('/sessions') ? reply([]) : reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/account" search="" />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'خروج من هذا الجهاز' })); });
    const warn = screen.getByRole('alertdialog', { name: 'لم تحفظ دخولك بعد' });
    expect(within(warn).getByText(/حسابك محفوظ على هذا الجهاز وحده/)).toBeTruthy();
    expect(within(warn).getByRole('button', { name: 'احفظ دخولك أولًا' })).toBeTruthy();
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/logout'))).toBe(false);
    // «احفظ دخولك أولًا» goes to the email form on this page, and signs nothing out.
    await act(async () => { fireEvent.click(within(warn).getByRole('button', { name: 'احفظ دخولك أولًا' })); });
    expect(document.activeElement?.getAttribute('type')).toBe('email');
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/logout'))).toBe(false);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'خروج من هذا الجهاز' })); });
    const again = screen.getByRole('alertdialog', { name: 'لم تحفظ دخولك بعد' });
    await act(async () => { fireEvent.click(within(again).getByRole('button', { name: 'اخرج على أي حال' })); });
    expect(fetch.mock.calls.some(c => String(c[0]).endsWith('/logout'))).toBe(true);
    cleanup();
    const saved = vi.fn((url: string) => url.endsWith('/me') ? reply({ signedIn: true, password: { email: 'salman@example.test', emailVerified: true }, google: false })
      : url.endsWith('/logout') ? reply({ ok: true }) : url.endsWith('/sessions') ? reply([]) : reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', saved);
    render(<Root path="/account" search="" />);
    await settle();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'خروج من هذا الجهاز' })); });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(saved.mock.calls.some(c => String(c[0]).endsWith('/logout'))).toBe(true);
  });
});

describe('D-295 item 22: «صِل رحمك» invites relatives not yet in Qurba, in gendered words', () => {
  it('«ادعُها»/«صفحتها» for a woman who has not joined, «صفحته» only for a man who has', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url.includes('/api/relatives/close')) return reply([
        { personId: 'a', name: 'نورة', title: 'أختك', group: 'siblings', joined: false, gender: 'f' },
        { personId: 'b', name: 'عبدالله', title: 'أبوك', group: 'parents', joined: true, gender: 'm' },
      ]);
      if (url.includes('/profile')) return reply({ phone: null });
      return reply([]);
    }));
    render(<SilaFive />);
    const rows = await screen.findAllByRole('listitem');
    const sister = rows.find(r => r.textContent?.includes('نورة'))!, father = rows.find(r => r.textContent?.includes('عبدالله'))!;
    expect(await within(sister).findByRole('button', { name: 'ادعُها' })).toBeTruthy();
    expect(within(sister).getByRole('link', { name: 'صفحتها' })).toBeTruthy();
    expect(await within(father).findByRole('link', { name: 'صفحته' })).toBeTruthy();
    expect(within(father).queryByRole('button', { name: /ادعُ/ })).toBeNull();
  });
});

describe('D-295 item 23: an invalid or expired invitation offers ways on', () => {
  it('invalid link: «ابحث عن عائلتك» and «الرئيسية»', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/api/invites/') ? reply({ error: 'not_found' }, 404) : reply({})));
    render(<Root path={`/i/${TOKEN}`} />);
    expect((await screen.findByRole('link', { name: 'ابحث عن عائلتك' })).getAttribute('href')).toBe('/join');
    expect(screen.getByRole('link', { name: 'الرئيسية' }).getAttribute('href')).toBe('/');
  });
  it('expired link: the same two ways on', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('/api/invites/') ? reply({ state: 'expired', inviteeName: 'فهد', inviterName: 'خالد', givenName: 'فهد', familyName: 'الاصطناعي', attemptsLeft: 3 }) : reply({})));
    render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByRole('link', { name: 'ابحث عن عائلتك' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'الرئيسية' })).toBeTruthy();
  });
});

describe('D-295 items 24 and 25: the family link', () => {
  const family = () => vi.fn((url: string) => {
    if (url.includes('join/link/')) return reply({ family: 'الاصطناعي', count: 7, overview: { tribe: null, about: null, stats: { total: 7, men: 4, women: 3, alive: 1, deceased: 2, registered: 1 } } });
    if (url.endsWith('join/match')) return reply({ match: 'one' });
    return reply({}, 404);
  });

  it('/f/<slug> opens with «حيّاك الله في عائلة …» before the numbers', async () => {
    vi.stubGlobal('fetch', family());
    render(<Root path="/f/ExampleFamily" search="" />);
    const h = await screen.findByRole('heading', { name: 'حيّاك الله في عائلة الاصطناعي' });
    const tiles = screen.getByText('أفراد الشجرة');
    expect(h.compareDocumentPosition(tiles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('«ليس أنا» first offers the grandfather\'s name and a new search; «ابدأ شجرتي» comes last', async () => {
    vi.stubGlobal('fetch', family());
    render(<Root path="/f/ExampleFamily" search="" />);
    fireEvent.change(await screen.findByLabelText(/^اسمك الأول/), { target: { value: 'سلمان' } });
    fireEvent.change(screen.getByLabelText(/^اسم أبيك/), { target: { value: 'خالد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ابحث عن مكاني' })); });
    expect(await screen.findByRole('heading', { name: 'وجدنا مكانًا محتملًا لك' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /ابدأ شجرتي/ })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ليس أنا' })); });
    const choices = within(screen.getByRole('group', { name: 'ليس أنا' })).getAllByRole('button').map(b => b.textContent);
    expect(choices).toEqual(['أضف اسم جدك لنبحث مرة أخرى', 'ابدأ شجرتي']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أضف اسم جدك لنبحث مرة أخرى' })); });
    expect(screen.getByLabelText(/^اسم جدك/)).toBeTruthy();
    expect(screen.getByText('اكتب اسم جدك، ثم ابحث مرة أخرى.')).toBeTruthy();
  });
});

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

const TOKEN = 'a'.repeat(43);
const view = (over = {}) => ({ state: 'open', inviteeName: 'فهد', inviterName: 'خالد', givenName: 'فهد', familyName: 'الاصطناعي', attemptsLeft: 3, ...over });
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => vi.unstubAllGlobals());

// The landing count (PeopleCount) asks /api/public/stats on this page too; it is answered here and does not use up the
// scripted replies, which stay in the order of the invitation's own calls.
const scripted = (...replies: Promise<Response>[]) => {
  const queue = [...replies];
  return vi.fn((url: string, _init?: RequestInit) => (String(url).endsWith("/api/public/stats") ? reply({}) : queue.shift()));
};

describe('personal invitation flow (UX-SPEC §8.1)', () => {
  it('offers recovery options for a closed invitation without claiming the recipient saved a sign-in', async () => {
    vi.stubGlobal('fetch', scripted(reply(view({ state: 'used' }))));
    const { unmount } = render(<Root path={`/i/${TOKEN}`} />);
    try {
      expect(await screen.findByRole('heading', { name: 'استُخدم هذا الرابط' })).toBeTruthy();
      expect(screen.queryByText(/انضم صاحب هذا الرابط وحفظ دخوله/)).toBeNull();
      expect(screen.getByText(/إذا لم تحفظ دخولك، اطلب دعوة جديدة/)).toBeTruthy();
      expect(screen.getByRole('link', { name: '«تسجيل الدخول»' }).getAttribute('href')).toBe('/sign-in');
    } finally {
      unmount();
    }
  });

  it('welcome → check → verified → «احفظ دخولك» or go in now (owner’s review)', async () => {
    const fetch = scripted(
      reply(view()),
      reply({ ...view({ state: 'used' }), verified: true }),
      reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByRole('heading', { name: 'أهلًا فهد' })).toBeTruthy();
    // #154 §2: the question is on the welcome page itself (no «لنبدأ»)
    const input = screen.getByLabelText('اكتب اسم والدك للتحقق (الاسم الأول فقط)');
    fireEvent.change(input, { target: { value: 'عبدالله' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(await screen.findByRole('heading', { name: 'تم التحقق بنجاح' })).toBeTruthy();
    const verify = fetch.mock.calls.find(([url]) => String(url).endsWith('/verify'))!;
    expect(verify[0]).toBe(`/api/invites/${TOKEN}/verify`);
    expect(JSON.parse(String(verify[1]?.body))).toEqual({ fatherName: 'عبدالله' });
    // step 3d: only the methods this server supports (no Google button without an OAuth client)
    expect(await screen.findByRole('heading', { name: 'احفظ دخولك' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Google/ })).toBeNull();
    expect([...document.querySelectorAll('main button, main a')].map(b => b.textContent)).toEqual(['البريد الإلكتروني وكلمة المرور', 'لاحقًا، ادخل إلى قُربى الآن']);
    expect(screen.getByRole('link', { name: 'لاحقًا، ادخل إلى قُربى الآن' }).getAttribute('href')).toBe('/'); // the home screen keeps reminding him
  });

  it('a wife whose father is not in the tree is asked her husband\'s first name (owner, 2026-11-25)', async () => {
    const fetch = scripted(reply(view({ givenName: 'منيرة', inviteeName: 'منيرة', checkWith: 'husband' })), reply({ ...view({ state: 'used', checkWith: 'husband' }), verified: true }), reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/i/${TOKEN}`} />);
    await screen.findByRole('button', { name: 'تحقّق' }); // #154 §2: the question is on the welcome page
    expect(screen.queryByLabelText(/اسم والدك/)).toBeNull();
    fireEvent.change(screen.getByLabelText('اكتب اسم زوجك للتحقق (الاسم الأول فقط)'), { target: { value: 'فهد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect((await screen.findAllByRole('heading', { name: 'تم التحقق بنجاح' })).length).toBeGreaterThan(0);
  });

  it('a wrong name shows the remaining tries, then the review link after the last', async () => {
    vi.stubGlobal('fetch', scripted(
      reply(view()),
      reply({ ...view({ attemptsLeft: 2 }), verified: false }),
      reply({ ...view({ state: 'locked', attemptsLeft: 0 }), verified: false })));
    render(<Root path={`/i/${TOKEN}`} />);
    await screen.findByRole('button', { name: 'تحقّق' }); // #154 §2: the question is on the welcome page
    const input = await screen.findByLabelText('اكتب اسم والدك للتحقق (الاسم الأول فقط)');
    fireEvent.change(input, { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect((await screen.findByRole('alert')).textContent).toContain('بقيت محاولتان');
    fireEvent.change(input, { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    const link = await screen.findByRole('link', { name: 'اطلب من خالد مراجعة بياناتك' });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });

  it('«هذه الدعوة ليست لي» thanks the visitor', async () => {
    vi.stubGlobal('fetch', scripted(reply(view()), reply(view({ state: 'declined' }))));
    render(<Root path={`/i/${TOKEN}`} />);
    await screen.findByRole('button', { name: 'تحقّق' }); // #154 §2: the question is on the welcome page
    const notMe = await screen.findByRole('button', { name: 'هذه الدعوة ليست لي' });
    await act(async () => { fireEvent.click(notMe); });
    expect(await screen.findByRole('heading', { name: 'شكرًا لك' })).toBeTruthy();
  });

  it('unknown link and network failure have their own screens', async () => {
    vi.stubGlobal('fetch', scripted(reply({}, 404)));
    const { unmount } = render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByRole('heading', { name: 'الرابط غير صحيح' })).toBeTruthy();
    unmount();
    vi.stubGlobal('fetch', scripted(Promise.reject(new TypeError('offline'))));
    render(<Root path={`/i/${TOKEN}`} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'تعذّر الاتصال' })).toBeTruthy());
  });

  it('other paths keep the welcome screen', () => {
    render(<Root path="/" />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
  });
});

describe('«احفظ دخولك» reminder (D-092)', () => {
  it('shows until the member saves a sign-in, then disappears', async () => {
    const { SaveSignInNudge } = await import('../auth/SaveSignInNudge');
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply({ signedIn: true, password: null, google: false })));
    const first = render(<SaveSignInNudge />);
    expect(await screen.findByRole('link', { name: 'احفظ دخولي الآن' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'احفظ دخولي الآن' }).getAttribute('href')).toBe('/account');
    first.unmount();
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply({ signedIn: true, password: null, google: true })));
    const second = render(<SaveSignInNudge />);
    await act(async () => { await Promise.resolve(); });
    expect(second.container.textContent).toBe('');
  });
});

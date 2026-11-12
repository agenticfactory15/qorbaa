import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

const TOKEN = 'a'.repeat(43);
const view = (over = {}) => ({ state: 'open', inviteeName: 'فهد', inviterName: 'خالد', givenName: 'فهد', familyName: 'الاصطناعي', attemptsLeft: 3, ...over });
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => vi.unstubAllGlobals());

describe('personal invitation flow (UX-SPEC §8.1)', () => {
  it('welcome → check → verified → «احفظ دخولك» (step 3d)', async () => {
    const fetch = vi.fn()
      .mockReturnValueOnce(reply(view()))
      .mockReturnValueOnce(reply({ ...view({ state: 'used' }), verified: true }))
      .mockReturnValueOnce(reply({ google: false, password: true, mail: false }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByRole('heading', { name: 'أهلًا فهد' })).toBeTruthy();
    expect(screen.getByText('شجرتك من جهة أبيك وأمك')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'لنبدأ' }));
    const input = screen.getByLabelText('اكتب اسم والدك للتحقق');
    fireEvent.change(input, { target: { value: 'عبدالله' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(await screen.findByRole('heading', { name: 'تم التحقق بنجاح' })).toBeTruthy();
    expect(fetch.mock.calls[1]![0]).toBe(`/api/invites/${TOKEN}/verify`);
    expect(JSON.parse(fetch.mock.calls[1]![1].body)).toEqual({ fatherName: 'عبدالله' });
    // step 3d: only the methods this server supports (no Google button without an OAuth client)
    expect(await screen.findByRole('heading', { name: 'احفظ دخولك' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'المتابعة مع Google' })).toBeNull();
    expect([...document.querySelectorAll('main button, main a')].map(b => b.textContent)).toEqual(['البريد الإلكتروني وكلمة المرور']);
  });

  it('a wrong name shows the remaining tries, then the review link after the last', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockReturnValueOnce(reply(view()))
      .mockReturnValueOnce(reply({ ...view({ attemptsLeft: 2 }), verified: false }))
      .mockReturnValueOnce(reply({ ...view({ state: 'locked', attemptsLeft: 0 }), verified: false })));
    render(<Root path={`/i/${TOKEN}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'لنبدأ' }));
    const input = screen.getByLabelText('اكتب اسم والدك للتحقق');
    fireEvent.change(input, { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect((await screen.findByRole('alert')).textContent).toContain('بقيت محاولتان');
    fireEvent.change(input, { target: { value: 'سعد' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    const link = await screen.findByRole('link', { name: 'اطلب من خالد مراجعة بياناتك' });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });

  it('«لست فهد» thanks the visitor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(view())).mockReturnValueOnce(reply(view({ state: 'declined' }))));
    render(<Root path={`/i/${TOKEN}`} />);
    fireEvent.click(await screen.findByRole('button', { name: 'لنبدأ' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'لست فهد' })); });
    expect(await screen.findByRole('heading', { name: 'شكرًا لك' })).toBeTruthy();
  });

  it('unknown link and network failure have their own screens', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply({}, 404)));
    const { unmount } = render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByRole('heading', { name: 'الرابط غير صحيح' })).toBeTruthy();
    unmount();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new TypeError('offline')));
    render(<Root path={`/i/${TOKEN}`} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'تعذّر الاتصال' })).toBeTruthy());
  });

  it('other paths keep the welcome screen', () => {
    render(<Root path="/" />);
    expect(screen.getByRole('heading', { name: 'قُربى' })).toBeTruthy();
  });
});

describe('recovery link (D-080)', () => {
  it('speaks of recovering the account and ends on the account page', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockReturnValueOnce(reply({ ...view(), kind: 'recovery' }))
      .mockReturnValueOnce(reply({ ...view({ state: 'used' }), kind: 'recovery', verified: true })));
    render(<Root path={`/i/${TOKEN}`} />);
    expect(await screen.findByRole('heading', { name: 'استعادة دخولك يا فهد' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'لنبدأ' }));
    fireEvent.change(screen.getByLabelText('اكتب اسم والدك للتحقق'), { target: { value: 'عبدالله' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'تحقّق' })); });
    expect(await screen.findByRole('heading', { name: 'عاد دخولك' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'حسابي وطرق الدخول' }).getAttribute('href')).toBe('/account');
  });
});

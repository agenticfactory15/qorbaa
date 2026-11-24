import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { ChooseSignIn } from '../auth/AuthScreens';
import { isInAppBrowser } from '../auth/api';

// Sign-in after verification (UX-SPEC §8.1 step 3d, D-084, D-088). The API is stubbed; services/api/test/auth.test.ts covers it for real.
const TOKEN = 'b'.repeat(43);
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const methods = (over = {}) => ({ google: true, password: true, mail: true, ...over });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('step 3d «احفظ دخولك»', () => {
  it('offers Google and email; email saves and says honestly whether a mail was sent', async () => {
    const fetch = vi.fn()
      .mockReturnValueOnce(reply(methods()))
      .mockReturnValueOnce(reply({ error: 'password_short' }, 400))
      .mockReturnValueOnce(reply({ email: 'fahd@example.test', emailSent: false }));
    vi.stubGlobal('fetch', fetch);
    render(<ChooseSignIn />);
    const google = await screen.findByRole('link', { name: 'المتابعة باستخدام Google' });
    expect(google.getAttribute('href')).toBe('/api/auth/google/start?mode=link');
    fireEvent.click(screen.getByRole('button', { name: 'البريد الإلكتروني وكلمة المرور' }));
    const save = screen.getByRole('button', { name: 'اكتب البريد وكلمة المرور أولًا' });
    expect((save as HTMLButtonElement).disabled).toBe(true); // guarded button explains itself
    fireEvent.change(screen.getByLabelText('بريدك الإلكتروني'), { target: { value: 'fahd@example.test' } });
    fireEvent.change(screen.getByLabelText('كلمة مرور جديدة'), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText('أعد كتابة كلمة المرور'), { target: { value: 'short' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect((await screen.findByRole('alert')).textContent).toBe('كلمة المرور ثمانية أحرف على الأقل.');
    fireEvent.change(screen.getByLabelText('كلمة مرور جديدة'), { target: { value: 'long enough' } });
    fireEvent.change(screen.getByLabelText('أعد كتابة كلمة المرور'), { target: { value: 'long enough' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect(await screen.findByRole('heading', { name: 'حُفظت طريقة دخولك' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('إرسال البريد لم يُفعَّل في قُربى بعد');
    expect(fetch.mock.calls[2]![0]).toBe('/api/auth/password');
    expect(JSON.parse(fetch.mock.calls[2]![1].body)).toEqual({ email: 'fahd@example.test', password: 'long enough' });
  });

  it('the show-password toggle works', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(methods({ google: false }))));
    render(<ChooseSignIn />);
    fireEvent.click(await screen.findByRole('button', { name: 'البريد الإلكتروني وكلمة المرور' }));
    const input = screen.getByLabelText('كلمة مرور جديدة') as HTMLInputElement;
    expect(input.type).toBe('password');
    fireEvent.click(screen.getAllByRole('button', { name: 'إظهار كلمة المرور' })[0]!);
    expect(input.type).toBe('text');
  });

  it('detects in-app browsers where Google may refuse', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 WhatsApp/2.24')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130 Mobile Safari/537.36'.replace('wv)', '; wv)'))).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1')).toBe(false);
  });
});

describe('/sign-in', () => {
  it('wrong credentials show one plain message; no forgot link without a mail provider', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockReturnValueOnce(reply(methods({ google: false, mail: false })))
      .mockReturnValueOnce(reply({ error: 'wrong_credentials' }, 401)));
    render(<Root path="/sign-in" search="" />);
    expect(await screen.findByRole('heading', { name: 'الدخول إلى قُربى' })).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'نسيت كلمة المرور' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Google/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('بريدك الإلكتروني'), { target: { value: 'fahd@example.test' } });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), { target: { value: 'wrong one' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ادخل' })); });
    expect((await screen.findByRole('alert')).textContent).toBe('البريد أو كلمة المرور غير صحيحة.');
  });

  it('forgot password gives the same answer for every address', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply(methods())).mockReturnValueOnce(reply({ ok: true, mail: true }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/sign-in" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'نسيت كلمة المرور' }));
    fireEvent.change(screen.getByLabelText('بريدك الإلكتروني'), { target: { value: 'someone@example.test' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أرسل الرابط' })); });
    expect(await screen.findByRole('heading', { name: 'تحقق من بريدك' })).toBeTruthy();
    expect(screen.getByText(/إن كان/).textContent).toContain('someone@example.test');
  });

  it('explains a Google account that is not linked', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply(methods())));
    render(<Root path="/sign-in" search="?google=not_linked" />);
    expect((await screen.findByRole('alert')).textContent).toContain('غير مرتبط بقُربى');
  });
});

describe('/reset, /verify-email and /account', () => {
  it('reset sets a new password and says other devices were signed out', async () => {
    const fetch = vi.fn().mockReturnValueOnce(reply({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/reset/${TOKEN}`} search="" />);
    fireEvent.change(screen.getByLabelText('كلمة مرور جديدة'), { target: { value: 'new password' } });
    fireEvent.change(screen.getByLabelText('أعد كتابة كلمة المرور'), { target: { value: 'new password' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'احفظ' })); });
    expect(await screen.findByRole('heading', { name: 'تغيّرت كلمة المرور' })).toBeTruthy();
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ token: TOKEN, password: 'new password' });
  });

  it('an invalid verification link says so', async () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(reply({ error: 'link_invalid' }, 404)));
    render(<Root path={`/verify-email/${TOKEN}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'الرابط غير صالح' })).toBeTruthy();
  });

  it('account lists the methods and offers only what works', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/me')
      ? reply({ signedIn: true, password: { email: 'fahd@example.test', emailVerified: false }, google: false })
      : url.endsWith('/sessions')
        ? reply([{ id: 's1', device: 'Mozilla/5.0 (iPhone) Safari', createdAt: '2026-11-12', lastSeen: '2026-11-12', current: true },
                 { id: 's2', device: 'Mozilla/5.0 (Linux; Android 14) Chrome/130', createdAt: '2026-11-01', lastSeen: '2026-11-02', current: false }])
        : reply(methods({ mail: false }))));
    render(<Root path="/account" search="?google=linked" />);
    expect(await screen.findByRole('heading', { name: 'طرق دخولك' })).toBeTruthy();
    await act(async () => {});
    expect(screen.getByText(/غير مؤكَّد/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'أرسل رابط التأكيد من جديد' })).toBeNull(); // no mail provider
    expect(screen.getByRole('link', { name: 'المتابعة باستخدام Google' }).getAttribute('href')).toBe('/api/auth/google/start?mode=link');
    expect(screen.getByRole('button', { name: 'خروج من هذا الجهاز' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'غيّر كلمة المرور' })).toBeTruthy();
    expect(await screen.findByText('هذا الجهاز')).toBeTruthy();
    expect(screen.getByText(/أندرويد · كروم/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'إنهاء' })).toHaveLength(1); // not for the current device
  });

  it('signed out: a way to sign in', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/me') ? reply({ error: 'signed_out' }, 401) : reply(methods())));
    render(<Root path="/account" search="" />);
    expect((await screen.findByRole('link', { name: 'الدخول' })).getAttribute('href')).toBe('/sign-in');
  });
});

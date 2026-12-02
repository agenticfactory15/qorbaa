import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountChangePanel, DisbursementsPanel, FundSettingsPage } from '../ihsan/FundGovernance';

// #152 phase 3 screens, synthetic data (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('fund governance screens', () => {
  it('spending: another account approves; a treasurer records the transfer made outside Qurba', async () => {
    const list = [
      { id: 'd1', purpose: 'zakat', amount: 500, note: null, mode: 'dual', state: 'pending', requestedBy: 'نورة', approvedBy: null, mine: false, canApprove: true, canRecord: false, transferRef: null },
      { id: 'd2', purpose: 'sadaqa', amount: 200, note: null, mode: 'dual', state: 'approved', requestedBy: 'نورة', approvedBy: 'فهد', mine: true, canApprove: false, canRecord: true, transferRef: null },
    ];
    const f = vi.fn((u: string, _i?: RequestInit) => reply(String(u).includes('/record') ? { state: 'recorded' } : String(u).includes('/approve') ? { state: 'approved' } : list));
    vi.stubGlobal('fetch', f);
    render(<DisbursementsPanel />);
    expect(await screen.findByText('ينتظر الاعتماد')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'اعتمد' }));
    expect(await screen.findByText('اعتُمد الطلب.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/مرجع التحويل/), { target: { value: 'BANK-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' }));
    await waitFor(() => expect(f.mock.calls.some(c => String(c[0]).endsWith('/fund/disbursements/d2/record') && JSON.parse(String(c[1]!.body)).transferRef === 'BANK-1')).toBe(true));
  });

  it('bank change: asks for the password when re-authentication is required, then retries', async () => {
    let authed = false;
    const f = vi.fn((u: string, i?: RequestInit) => {
      const url = String(u);
      if (url.endsWith('/fund/reauth')) { authed = true; return reply({ ok: true }); }
      if (url.endsWith('/fund/account-changes') && i?.method === 'POST') return authed ? reply({ id: 'c1', state: 'pending' }) : reply({ error: 'reauth_required' }, 403);
      return reply([]);
    });
    vi.stubGlobal('fetch', f);
    render(<AccountChangePanel />);
    fireEvent.change(screen.getByLabelText('البنك'), { target: { value: 'بنك جديد' } });
    fireEvent.change(screen.getByLabelText('رقم الآيبان'), { target: { value: 'SA1110000000000000000099' } });
    fireEvent.click(screen.getByRole('button', { name: 'اطلب التغيير' }));
    fireEvent.change(await screen.findByLabelText('كلمة المرور'), { target: { value: 'long password' } });
    fireEvent.click(screen.getByRole('button', { name: 'أكّد هويتي وتابع' }));
    expect(await screen.findByText(/تم\./)).toBeTruthy();
  });

  it('settings: «single» stays unavailable until permitted; the moderator saves the fund\'s own rules', async () => {
    const f = vi.fn((_u: string, i?: RequestInit) => reply(i?.method === 'POST' ? { selection: 'moderator', approval: 'dual', version: 1, canEdit: true, singleAllowed: false } : { selection: 'family', approval: 'dual', version: 0, canEdit: true, singleAllowed: false }));
    vi.stubGlobal('fetch', f);
    render(<FundSettingsPage />);
    expect((await screen.findByRole('radio', { name: /منفرد/ }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: /يحدّده مشرف العائلة/ }));
    fireEvent.click(screen.getByRole('button', { name: 'احفظ إعدادات الصندوق' }));
    expect(await screen.findByText('حُفظت إعدادات الصندوق.')).toBeTruthy();
    expect(screen.getByText('تحديد الأمين')).toBeTruthy();
  });
});

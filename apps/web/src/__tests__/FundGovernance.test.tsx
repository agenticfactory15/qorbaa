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
    // Lead, owner ruling 2026-12-15 (D-295): several moderators (D-299), so the choice reads «أحد مشرفي العائلة».
    fireEvent.click(screen.getByRole('radio', { name: /يحدّده أحد مشرفي العائلة/ }));
    fireEvent.click(screen.getByRole('button', { name: 'احفظ إعدادات الصندوق' }));
    expect(await screen.findByText('حُفظت إعدادات الصندوق.')).toBeTruthy();
    expect(screen.getByText('تحديد الأمين')).toBeTruthy();
  });

  it('spending: on 409 approval_stale, suppresses stale record affordance while reconciling, retains warning, and refetches without retrying POST', async () => {
    const staleList = [
      { id: 'd2', purpose: 'sadaqa', amount: 200, note: null, mode: 'dual', state: 'approved', requestedBy: 'نورة', approvedBy: 'فهد', mine: true, canApprove: false, canRecord: true, transferRef: null },
    ];
    const freshList = [
      { id: 'd2', purpose: 'sadaqa', amount: 200, note: null, mode: 'dual', state: 'pending', requestedBy: 'نورة', approvedBy: null, mine: true, canApprove: false, canRecord: false, transferRef: null },
    ];
    let resolveRefetch!: (r: Response) => void;
    let getCount = 0;
    const f = vi.fn((u: string) => {
      const url = String(u);
      if (url.endsWith('/record')) return reply({ error: 'approval_stale' }, 409);
      getCount += 1;
      if (getCount === 1) return reply(staleList);
      return new Promise<Response>(r => { resolveRefetch = r; });
    });
    vi.stubGlobal('fetch', f);
    render(<DisbursementsPanel />);
    expect(await screen.findByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' }));

    expect(await screen.findByText('من اعتمد الطلب لم يعد مخوّلًا، فعاد الطلب للاعتماد من جديد.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' })).toBeNull();
    expect(screen.queryByLabelText(/مرجع التحويل/)).toBeNull();
    expect(getCount).toBe(2);

    resolveRefetch(new Response(JSON.stringify(freshList), { status: 200, headers: { 'content-type': 'application/json' } }));

    expect(await screen.findByText('ينتظر الاعتماد')).toBeTruthy();
    expect(screen.getByText('من اعتمد الطلب لم يعد مخوّلًا، فعاد الطلب للاعتماد من جديد.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' })).toBeNull();
    expect(f.mock.calls.filter(c => String(c[0]).endsWith('/record'))).toHaveLength(1);
  });

  it('spending: provides safe list retry if refresh fails after 409 approval_stale', async () => {
    const staleList = [
      { id: 'd2', purpose: 'sadaqa', amount: 200, note: null, mode: 'dual', state: 'approved', requestedBy: 'نورة', approvedBy: 'فهد', mine: true, canApprove: false, canRecord: true, transferRef: null },
    ];
    const freshList = [
      { id: 'd2', purpose: 'sadaqa', amount: 200, note: null, mode: 'dual', state: 'pending', requestedBy: 'نورة', approvedBy: null, mine: true, canApprove: false, canRecord: false, transferRef: null },
    ];
    let getCount = 0;
    const f = vi.fn((u: string) => {
      const url = String(u);
      if (url.endsWith('/record')) return reply({ error: 'approval_stale' }, 409);
      getCount += 1;
      if (getCount === 1) return reply(staleList);
      if (getCount === 2) return reply({ error: 'server_error' }, 500);
      return reply(freshList);
    });
    vi.stubGlobal('fetch', f);
    render(<DisbursementsPanel />);
    expect(await screen.findByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' }));

    expect(await screen.findByText('تعذّر تحديث قائمة الطلبات.')).toBeTruthy();
    expect(screen.getByText('من اعتمد الطلب لم يعد مخوّلًا، فعاد الطلب للاعتماد من جديد.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'سجّل الصرف الذي تم خارج قربى' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'أعد تحميل القائمة' }));

    expect(await screen.findByText('ينتظر الاعتماد')).toBeTruthy();
    expect(screen.queryByText('تعذّر تحديث قائمة الطلبات.')).toBeNull();
    expect(screen.getByText('من اعتمد الطلب لم يعد مخوّلًا، فعاد الطلب للاعتماد من جديد.')).toBeTruthy();
    expect(f.mock.calls.filter(c => String(c[0]).endsWith('/record'))).toHaveLength(1);
    expect(getCount).toBe(3);
  });
});

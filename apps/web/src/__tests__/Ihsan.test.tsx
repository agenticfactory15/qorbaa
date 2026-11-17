import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Ihsan (FR-060–064, D-082): the API tests cover permissions, encryption and ledgers for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const CASE = '33333333-3333-3333-3333-333333333333';
const home = { fund: { legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', licenceNo: 'NCNP-TEST-1', accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: 'SA0000000000000000000001' }] },
  cases: [{ id: CASE, title: 'كفالة أيتام', category: 'orphan', target: 5000, raised: 1250, state: 'open' }], isTreasurer: false, hasZakat: false };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Ihsan', () => {
  it('not enabled: says so plainly, without claiming the fund does not exist (#31)', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('fund-status') ? reply({ family: 'الاصطناعي', state: 'not_activated', isTreasurer: false, needed: 3, nominations: [], invitations: [] }) : String(url).includes('ihsan/direct') ? reply([]) : reply({ error: 'not_available' }, 404)));
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText('صندوق العائلة لم يُفعّل في قُربى بعد')).toBeTruthy();
    expect(screen.getByText('رشّح أمين صندوق العائلة')).toBeTruthy();
  });

  it('home: licence, accounts, the rule that no money passes through the app, the anonymised board', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(home)));
    render(<Root path="/ihsan" search="" />);
    expect((await screen.findByText(/رقم الترخيص/)).textContent).toMatch(/رقم الترخيص NCNP-TEST-1$/); // optional (D-100), shown when given
    expect(screen.getAllByText(/لا يمر أي مال عبر قُربى/).length).toBeGreaterThan(0);
    expect(screen.getByText(/ليس للصندوق حساب زكاة مستقل/)).toBeTruthy();
    expect(screen.getByText(/جُمع ١,٢٥٠ ريال من ٥,٠٠٠ ريال/)).toBeTruthy();
    // D-124: «أساعد · أحتاج · رسائلي»
    expect(screen.getByRole('tab', { name: /أساعد/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: /رسائلي/ })).toBeTruthy();
  });

  it('contribution: four name choices, the bank-statement notice, no zakat without its account', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('/contribute') ? reply({ code: 'Q-ABCD1234', state: 'declared' })
      : url.includes('/messages') ? reply([]) : url.includes(`cases/${CASE}`) ? reply({ ...home.cases[0], donors: [], mine: [], owner: false }) : reply(home));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/ihsan/case/${CASE}`} search="" />);
    expect(await screen.findByText('التحويل البنكي نفسه يُظهر اسم المرسل في كشف بنك الصندوق، ولا تستطيع قُربى إخفاءه.')).toBeTruthy();
    expect(screen.queryByLabelText('زكاة')).toBeNull();
    for (const l of ['يظهر اسمي', 'للمستفيد فقط', 'لأمين الصندوق فقط', 'لا يظهر لأحد، ولا لأمين الصندوق']) expect(screen.getByLabelText(l)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('المبلغ (ريال)'), { target: { value: '٥٠٠' } });
    fireEvent.change(screen.getByLabelText('رقم مرجع التحويل'), { target: { value: 'TX-1' } });
    expect(screen.getByRole('button', { name: 'أكمل البيانات أولًا' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('لا يظهر لأحد، ولا لأمين الصندوق'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'سجّل التحويل' })); });
    const sent = fetch.mock.calls.find(c => String(c[0]).endsWith('/contribute'))! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ amount: '٥٠٠', transferReference: 'TX-1', purpose: 'sadaqa', visibility: 'hidden' });
    expect((await screen.findByRole('status')).textContent).toContain('Q-ABCD1234');
  });

  it('request: category, text and consent are required; withdrawal has a confirmation step', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('requests/mine') ? reply([{ id: 'r1', category: 'bills', state: 'received', consent: 'not_needed', createdAt: '', timeline: [{ state: 'received', at: '2026-11-13' }] }]) : reply([])));
    render(<Root path="/ihsan/request" search="" />);
    expect(await screen.findByRole('button', { name: 'أكمل الطلب أولًا' })).toBeTruthy();
    expect(screen.queryByLabelText(/دراسة|رسوم/)).toBeNull(); // no tuition (D-021)
    fireEvent.click(await screen.findByRole('button', { name: 'سحب الطلب' }));
    expect(screen.getByRole('button', { name: 'نعم، اسحب الطلب واحذف تفاصيله' })).toBeTruthy();
  });
});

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

  it('home: the fund name, accounts, the rule that no money passes through the app, the anonymised board; no licence number', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(home)));
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText('صندوق عبدالله بن إبراهيم الاصطناعي')).toBeTruthy();
    // Owner 2026-11-24: the licence number is gone, even if an older server still sends one.
    expect(document.body.textContent).not.toMatch(/الترخيص|NCNP-TEST-1/);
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

  it('request: the requester states the amount he needs; it is sent with the request (owner 2026-11-24)', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => url.endsWith('requests/mine') ? reply([
      { id: 'r1', category: 'debt', state: 'approved', consent: 'not_needed', createdAt: '', timeline: [], amount: 9000, caseTarget: 6000, targetNote: 'سُدّد جزء من الدين' },
    ]) : init?.method === 'POST' && url.endsWith('ihsan/requests') ? reply({ id: 'r2', state: 'received', consent: 'not_needed' }) : reply([]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/ihsan/request" search="" />);
    expect(await screen.findByText('المبلغ المطلوب: ٩,٠٠٠ ريال')).toBeTruthy();
    expect(screen.getByText('فُتحت الحالة بمبلغ ٦,٠٠٠ ريال، والسبب: سُدّد جزء من الدين')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('فواتير'));
    fireEvent.change(screen.getByLabelText('اشرح الحاجة'), { target: { value: 'فاتورة كهرباء متأخرة ثلاثة أشهر' } });
    fireEvent.click(screen.getByLabelText('أوافق على أن يطّلع أمين الصندوق على هذا الطلب'));
    expect(screen.getByRole('button', { name: 'أكمل الطلب أولًا' })).toBeTruthy(); // no amount yet
    fireEvent.change(screen.getByLabelText('المبلغ المطلوب (ريال)'), { target: { value: '١٥٠٠' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أرسل الطلب' })); });
    const sent = fetch.mock.calls.find(c => String(c[0]).endsWith('ihsan/requests') && (c[1] as RequestInit | undefined)?.method === 'POST')! as unknown[];
    expect(JSON.parse(String((sent[1] as RequestInit).body))).toEqual({ category: 'bills', amount: '١٥٠٠', text: 'فاتورة كهرباء متأخرة ثلاثة أشهر', consent: true });
  });

  it('treasurer: the case opens with the requester’s amount; changing it asks for a reason', async () => {
    const req = { id: 'r1', category: 'bills', state: 'approved', createdAt: '', requester: 'سلمان', subject: 'سلمان', referral: false, text: 'فاتورة كهرباء متأخرة', amount: 1500, caseId: null, caseTarget: null };
    const fetch = vi.fn((url: string) => url.endsWith('fund/requests') ? reply([req]) : url.endsWith('/case') ? reply({ id: 'c1' }) : url.endsWith('fund/contributions') ? reply([]) : url.endsWith('fund/ledger') ? reply({ sadaqa: { in: 0, out: 0, balance: 0 }, zakat: { in: 0, out: 0, balance: 0 } }) : reply(home));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/fund" search="" />);
    expect(await screen.findByText('١,٥٠٠ ريال')).toBeTruthy(); // «المبلغ الذي طلبه»
    expect(screen.queryByLabelText(/المبلغ المستهدف/)).toBeNull(); // the treasurer no longer invents a target
    fireEvent.change(screen.getByLabelText(/عنوان الحالة/), { target: { value: 'سداد فواتير' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'افتح حالة' })); });
    const body = (n: number) => JSON.parse(String(((fetch.mock.calls.filter(c => String(c[0]).endsWith('/case'))[n] as unknown[])[1] as RequestInit).body));
    expect(body(0)).toEqual({ publicTitle: 'سداد فواتير' });
    fireEvent.click(screen.getByRole('button', { name: 'تعديل المبلغ' }));
    fireEvent.change(screen.getByLabelText('المبلغ بعد التعديل (ريال)'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('سبب التعديل (يراه صاحب الطلب)'), { target: { value: 'سُدّد جزء منها' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'افتح حالة' })); });
    expect(body(1)).toEqual({ publicTitle: 'سداد فواتير', target: '1200', reason: 'سُدّد جزء منها' });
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

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// #31 screens. services/api/test/treasurer.test.ts covers the rules on the server for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const status = (over = {}) => ({ family: 'الاصطناعي', state: 'not_activated', isTreasurer: false, needed: 3, nominations: [], invitations: [], ...over });
const nom = { id: 'n1', name: 'خالد', title: 'ابن عمك', confirms: 1, objections: 0, mine: null, accepted: false, isNominee: false };
const route = (s: unknown, direct: unknown[] = []) => (url: string, init?: RequestInit) =>
  String(url).includes('fund-status') ? reply(s) : String(url).endsWith('/ihsan/direct') && (init?.method ?? 'GET') === 'GET' ? reply(direct) : String(url).endsWith('/api/ihsan') ? reply({ error: 'not_available' }, 404) : reply({ state: 'open' });
const sent = (f: ReturnType<typeof vi.fn>, end: string) => f.mock.calls.find(c => String(c[0]).endsWith(end)) as unknown[] | undefined;

describe('family fund treasurer (#31)', () => {
  it('every member sees «تم ترشيح خالد… هل تؤكد أنه أمين الصندوق؟» with the count, and answers once', async () => {
    const fetch = vi.fn(route(status({ nominations: [nom] })));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText(/تم ترشيح/)).toBeTruthy();
    expect(screen.getByText(/هل تؤكد أنه أمين الصندوق؟/)).toBeTruthy();
    expect(screen.getByText(/التأكيدات: ١\/٣/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أؤكد' })); });
    expect(JSON.parse(String((sent(fetch, '/nominations/n1/vote')![1] as RequestInit).body))).toEqual({ answer: 'confirm' });
    expect(screen.getByRole('button', { name: 'ليس هو' })).toBeTruthy();
  });

  it('after answering, the member sees his answer and can withdraw it; the nominee sees no vote buttons', async () => {
    vi.stubGlobal('fetch', vi.fn(route(status({ nominations: [{ ...nom, mine: 'confirm' }, { ...nom, id: 'n2', name: 'أنت', isNominee: true }] }))));
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText(/أكّدتَ/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'اسحب جوابك' })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: 'أؤكد' })).toHaveLength(0);
  });

  it('the nominee is asked to accept; the role waits for three confirmations and his acceptance', async () => {
    const fetch = vi.fn(route(status({ invitations: [{ id: 'n1', via: 'family' }] })));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText(/رشّحك أفراد عائلتك أمينًا لصندوق العائلة/)).toBeTruthy();
    expect(screen.getByText(/لا تُمنح الصلاحية إلا بعد تأكيد ٣ من أفراد العائلة وقبولك/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أقبل المهمة' })); });
    expect(JSON.parse(String((sent(fetch, '/nominations/n1/answer')![1] as RequestInit).body))).toEqual({ accept: true });
  });

  it('the confirmed treasurer sees the form to enable the existing fund', async () => {
    vi.stubGlobal('fetch', vi.fn(route(status({ state: 'awaiting_activation', isTreasurer: true }))));
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText('فعّل صندوق العائلة في قُربى')).toBeTruthy();
    expect(screen.getByText('اعتُمد أمين صندوق العائلة، وينتظر تفعيله في قُربى')).toBeTruthy();
    // Owner 2026-11-24: any name, with the hint «أدخل الاسم النظامي الفعلي للصندوق»; no licence number field.
    expect(screen.getByLabelText('الاسم النظامي للصندوق').getAttribute('aria-describedby')).toBe('fund-name-hint');
    expect(screen.getByText('أدخل الاسم النظامي الفعلي للصندوق')).toBeTruthy();
    expect(screen.queryByLabelText(/الترخيص/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/الترخيص|ثلاثي/);
  });

  it('the summary is shown to members, marked as entered by hand with its date and source', async () => {
    const home = { fund: { legalName: 'صندوق اصطناعي', licenceNo: null, accounts: [] }, cases: [], isTreasurer: false, hasZakat: false,
      summary: { entered: { balance: 12500, contributions: 40000, disbursements: 27500, asOf: '2026-11-01', source: 'كشف حساب الصندوق', updatedAt: '2026-11-02T00:00:00Z', manual: true }, recorded: { contributions: 0, disbursements: 0 } } };
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('ihsan/direct') ? reply([]) : reply(home)));
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText('١٢,٥٠٠ ريال')).toBeTruthy();
    expect(screen.getByText(/أدخلها أمين الصندوق يدويًا، ولم تتحقق منها قُربى/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'حدّث الأرقام' })).toBeNull(); // treasurers only
  });

  it('direct help: a relative takes a bill on; nothing reads as paid until its owner confirms', async () => {
    const d = { id: 'd1', requester: 'فهد', title: 'أخوك', biller: 'الكهرباء', amount: 350, state: 'open', stateText: 'لم يتكفل بها أحد بعد', reference: null, mine: false, helping: false };
    const fetch = vi.fn(route(status(), [d]));
    vi.stubGlobal('fetch', fetch);
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText(/عبر «سداد» أو «دفع الفواتير»/)).toBeTruthy(); // owner's note 26
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'سأسددها' })); });
    expect(sent(fetch, '/ihsan/direct/d1/pledge')).toBeTruthy();
  });
});

// Owner 2026-11-24: adding another treasurer names the person in full before and after, lists who has not answered,
// and the invitee can accept from Ihsan even once the fund is enabled.
describe('adding another treasurer', () => {
  const home = { fund: { legalName: 'صندوق اصطناعي', accounts: [] }, cases: [], isTreasurer: true, hasZakat: false };
  const hit = { id: 'p-s', name: 'سلمان', nasab: 'سلمان بن خالد بن إبراهيم الاصطناعي', title: 'ابن أخيك', gender: 'm', alive: true, registered: true, saved: false, family: 'الاصطناعي', degree: 2 };

  it('shows the full name before sending and after, and the invitations still waiting', async () => {
    let added = false;
    const f = vi.fn((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fund-status')) return reply(status({ state: 'enabled', isTreasurer: true, pendingTreasurers: added ? [{ id: 'n2', name: hit.nasab, invitedBy: 'خالد بن سعد الاصطناعي' }] : [] }));
      if (u.includes('/api/tree/search')) return reply([hit]);
      if (u.endsWith('fund/treasurers')) { added = true; return reply({ id: 'n2', name: hit.nasab, already: false }); }
      if (u.includes('ihsan/direct') || u.includes('needs') || u.includes('threads')) return reply([]);
      if (u.endsWith('/api/ihsan')) return reply(home);
      return reply([]);
    });
    vi.stubGlobal('fetch', f);
    render(<Root path="/ihsan" search="" />);
    expect(await screen.findByText('أضف أمينًا آخر')).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText('ابحث عنه في الشجرة').at(-1)!, { target: { value: 'سلمان' } });
    fireEvent.click(await screen.findByRole('button', { name: /سلمان بن خالد بن إبراهيم الاصطناعي/ }));
    // Nothing is sent on the tap: the full name is shown first.
    expect(sent(f, 'fund/treasurers')).toBeUndefined();
    expect(screen.getByRole('group', { name: 'تأكيد الدعوة' }).textContent).toContain('ادعُ سلمان بن خالد بن إبراهيم الاصطناعي (ابن أخيك) ليكون أمينًا لصندوق العائلة معك؟');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أرسل الدعوة' })); });
    expect(JSON.parse(String((sent(f, 'fund/treasurers')![1] as RequestInit).body))).toEqual({ personId: 'p-s' });
    expect((await screen.findByText(/أُرسلت الدعوة إلى/)).textContent).toBe('أُرسلت الدعوة إلى سلمان بن خالد بن إبراهيم الاصطناعي، وتصله في تنبيهاته.');
    expect(await screen.findByText('دعوات لم يُجب عنها بعد:')).toBeTruthy();
    expect(screen.getByText('سلمان بن خالد بن إبراهيم الاصطناعي', { selector: 'b' })).toBeTruthy();
  });

  it('the invitee sees the invitation on the enabled fund’s page, with who sent it, and accepts', async () => {
    const f = vi.fn((url: string) => {
      const u = String(url);
      if (u.includes('fund-status')) return reply(status({ state: 'enabled', invitations: [{ id: 'n2', via: 'treasurer', invitedBy: 'خالد بن سعد الاصطناعي' }] }));
      if (u.endsWith('/answer')) return reply({ state: 'granted' });
      if (u.endsWith('/api/ihsan')) return reply({ ...home, isTreasurer: false });
      return reply([]);
    });
    vi.stubGlobal('fetch', f);
    render(<Root path="/ihsan" search="" />);
    const card = await screen.findByRole('region', { name: 'دعوة لأمانة الصندوق' });
    expect(card.id).toBe('treasurer-invite'); // the inbox link's target
    expect(card.textContent).toContain('دعاك خالد بن سعد الاصطناعي لتكون أمينًا لصندوق العائلة معه.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'أقبل المهمة' })); });
    expect(JSON.parse(String((sent(f, '/answer')![1] as RequestInit).body))).toEqual({ accept: true });
  });
});

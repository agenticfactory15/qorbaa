import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkLegalName } from '../src/ihsan/ihsan.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Ihsan and the family fund (FR-060–065, D-021–D-024, D-073, D-082, D-089). Fake IBANs only (AGENTS.md §7).
const IBAN_S = 'SA00 0000 0000 0000 0000 0001';
const IBAN_Z = 'SA00 0000 0000 0000 0000 0002';

describe('fund legal name (D-023)', () => {
  it('needs a living person’s triple name, never a family name', () => {
    expect(checkLegalName('صندوق عبدالله بن محمد الاصطناعي العائلي', ['الاصطناعي'])).toBeNull();
    expect(checkLegalName('صندوق الاصطناعي', ['الاصطناعي'])).toBe('legal_name_triple');
    expect(checkLegalName('صندوق آل الاصطناعي الخيري العام', ['الاصطناعي'])).toBe('legal_name_family');
    expect(checkLegalName('صندوق قبيلة المثال للتكافل', ['الاصطناعي'])).toBe('legal_name_family');
    expect(checkLegalName('صندوق عبدالله محمد الاصطناعي', ['الاصطناعي'])).toBeNull();
  });
});

describe.skipIf(!testUrl)('Ihsan and the family fund', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  /** فهد becomes super admin (operator CLI equivalent), sets a password and steps up. */
  async function admin(): Promise<string> {
    const c = await verified(ctx, 'fahd');
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [acc]);
    await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'admin password' });
    return c;
  }
  async function enabledFund(ca: string) {
    await http().post('/api/admin/step-up').set('cookie', ca).send({ password: 'admin password' });
    const g = (await http().get('/api/groups/mine').set('cookie', ca)).body.find((x: { kind: string }) => x.kind === 'family').id;
    const f = await http().post('/api/admin/funds').set('cookie', ca).send({
      groupId: g, legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي العائلي', licenceNo: 'NCNP-TEST-0001', treasurerPersonId: P().noura,
      accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: IBAN_S }, { purpose: 'zakat', bank: 'بنك تجريبي', iban: IBAN_Z }] });
    expect(f.body).toMatchObject({ status: 'draft' });
    expect((await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', ca).send({})).body).toEqual({ status: 'enabled' });
    return f.body.id as string;
  }

  it('the admin console needs the super admin role and a fresh step-up; nothing is visible before enabling', async () => {
    const cn = await verified(ctx, 'noura');
    expect((await http().get('/api/admin/funds').set('cookie', cn)).body).toEqual({ error: 'not_admin' });
    const ca = await admin();
    expect((await http().get('/api/admin/funds').set('cookie', ca)).body).toEqual({ error: 'step_up_required' });
    expect((await http().post('/api/admin/step-up').set('cookie', ca).send({ password: 'wrong' })).body).toEqual({ error: 'step_up_failed' });
    await http().post('/api/admin/step-up').set('cookie', ca).send({ password: 'admin password' });
    const g = (await http().get('/api/groups/mine').set('cookie', ca)).body.find((x: { kind: string }) => x.kind === 'family').id;
    expect((await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'صندوق الاصطناعي', treasurerPersonId: P().noura, accounts: [] })).body).toEqual({ error: 'legal_name_triple' });
    expect((await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', treasurerPersonId: P().noura, accounts: [{ purpose: 'sadaqa', bank: 'ب', iban: IBAN_S }, { purpose: 'zakat', bank: 'ب', iban: IBAN_S }] })).body).toEqual({ error: 'zakat_needs_own_account' });
    const f = await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', treasurerPersonId: P().noura, accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: IBAN_S }] });
    expect((await http().get('/api/ihsan').set('cookie', cn)).body).toEqual({ error: 'not_available' }); // draft: invisible
    expect((await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', ca).send({})).body).toEqual({ error: 'licence_required' });
    expect((await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', ca).send({ licenceNo: 'NCNP-TEST-0002' })).body).toEqual({ status: 'enabled' });
    const home = (await http().get('/api/ihsan').set('cookie', cn)).body;
    expect(home.fund).toEqual({ legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', licenceNo: 'NCNP-TEST-0002', accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: 'SA0000000000000000000001' }] });
    expect(home).toMatchObject({ isTreasurer: true, hasZakat: false, cases: [] });
    expect(JSON.stringify((await ctx.pool.query('select * from fund_account')).rows)).not.toContain('SA0000000000000000000001'); // IBAN encrypted at rest
    expect((await ctx.pool.query(`select action from audit_log order by id`)).rows.map(r => r.action)).toEqual(['admin.step_up_failed', 'admin.step_up', 'fund.create', 'fund.enabled']);
  });

  it('a request is confidential; the treasurer reads it (audited) and opens an anonymised case; the requester follows the status', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura'); // treasurer
    await enabledFund(ca);
    expect((await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'tuition', text: 'أحتاج رسوم الدراسة الجامعية', consent: true })).body).toEqual({ error: 'category_invalid' }); // no tuition (D-021)
    expect((await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'bills', text: 'فاتورة', consent: true })).body).toEqual({ error: 'text_invalid' });
    expect((await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'bills', text: 'فاتورة كهرباء متأخرة ثلاثة أشهر' })).body).toEqual({ error: 'consent_required' });
    const r = await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'bills', text: 'فاتورة كهرباء متأخرة ثلاثة أشهر', consent: true });
    expect(r.body).toMatchObject({ state: 'received', consent: 'not_needed' });
    expect(JSON.stringify((await ctx.pool.query('select * from help_request')).rows)).not.toContain('كهرباء'); // encrypted
    const list = (await http().get('/api/fund/requests').set('cookie', cn)).body;
    expect(list).toEqual([expect.objectContaining({ category: 'bills', text: 'فاتورة كهرباء متأخرة ثلاثة أشهر', requester: 'فهد', subject: 'فهد', referral: false })]);
    expect((await http().get('/api/fund/requests').set('cookie', ca)).body).toEqual({ error: 'not_treasurer' });
    await http().post(`/api/fund/requests/${r.body.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const c = await http().post(`/api/fund/requests/${r.body.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير أسرة من العائلة', target: 3000 });
    const board = (await http().get('/api/ihsan').set('cookie', ca)).body.cases;
    expect(board).toEqual([{ id: c.body.id, title: 'سداد فواتير أسرة من العائلة', category: 'bills', target: 3000, raised: 0, state: 'open' }]);
    expect(JSON.stringify(board)).not.toMatch(/فهد|كهرباء/); // anonymised
    const mine = (await http().get('/api/ihsan/requests/mine').set('cookie', ca)).body;
    expect(mine[0].timeline.map((t: { state: string }) => t.state)).toEqual(['received', 'approved']);
    expect((await ctx.pool.query(`select count(*)::int as n from audit_log where action = 'fund.read_requests'`)).rows[0].n).toBe(1);
  });

  it('a referral of a registered relative is unreadable until he agrees; «لا» deletes the details; withdrawal deletes them too', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    await enabledFund(ca);
    const ck = (await import('../src/identity/sessions.service')).SessionsService;
    const khalid = `qurba_session=${await ctx.app.get(ck).create(ctx.demo.inviterAccountId, 't')}`;
    const r = await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'debt', forPersonId: P().khalid, text: 'عليه دين كبير بعد خسارة تجارته', consent: true });
    expect(r.body.consent).toBe('pending');
    expect((await http().get('/api/fund/requests').set('cookie', cn)).body).toEqual([]); // unreadable before consent
    const asks = (await http().get('/api/ihsan/referrals').set('cookie', khalid)).body;
    expect(asks).toEqual([{ id: r.body.id, category: 'debt', text: 'عليه دين كبير بعد خسارة تجارته' }]);
    expect(JSON.stringify(asks)).not.toContain('فهد'); // the referrer is never named
    expect((await http().post(`/api/ihsan/referrals/${r.body.id}`).set('cookie', khalid).send({ answer: 'no' })).body).toEqual({ state: 'withdrawn' });
    expect((await ctx.pool.query('select text_ct from help_request where id = $1', [r.body.id])).rows[0].text_ct).toBeNull();
    const own = await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'services', text: 'أحتاج مساعدة في نقل الوالدة للمستشفى', consent: true });
    expect((await http().delete(`/api/ihsan/requests/${own.body.id}`).set('cookie', ca)).body).toEqual({ state: 'withdrawn' });
    expect((await ctx.pool.query('select text_ct from help_request where id = $1', [own.body.id])).rows[0].text_ct).toBeNull();
  });

  it('contributions: declared after a bank transfer, matched by the treasurer; donor names by the four choices (D-082); zakat and sadaqa ledgers', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await enabledFund(ca);
    const req = await http().post('/api/ihsan/requests').set('cookie', cs).send({ category: 'orphan', text: 'كفالة أيتام أخي المتوفى رحمه الله', consent: true });
    await http().post(`/api/fund/requests/${req.body.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const caseId = (await http().post(`/api/fund/requests/${req.body.id}/case`).set('cookie', cn).send({ publicTitle: 'كفالة أيتام', target: 5000 })).body.id;
    const give = (c: string, b: object) => http().post(`/api/ihsan/cases/${caseId}/contribute`).set('cookie', c).send(b);
    expect((await give(ca, { amount: 0, transferReference: 'TX1', purpose: 'sadaqa', visibility: 'public' })).body).toEqual({ error: 'amount_invalid' });
    const a = (await give(ca, { amount: '١٠٠٠', transferReference: 'TX-ABC-1', purpose: 'sadaqa', visibility: 'public' })).body;
    const b = (await give(cn, { amount: 500, transferReference: 'TX-ABC-2', purpose: 'zakat', visibility: 'beneficiary_only' })).body;
    const h = (await give(ca, { amount: 250, transferReference: 'TX-ABC-3', purpose: 'sadaqa', visibility: 'hidden' })).body;
    expect(h.code).toMatch(/^Q-[0-9A-F]{8}$/);
    const t = (await http().get('/api/fund/contributions').set('cookie', cn)).body;
    expect(t.map((x: { amount: number; donor: string | null }) => [x.amount, x.donor]).sort()).toEqual([[1000, 'فهد'], [250, null], [500, 'نورة']]);
    const hidden = (await ctx.pool.query(`select account_id, account_ct from contribution where anonymous_code = $1`, [h.code])).rows[0];
    expect(hidden.account_id).toBeNull(); expect(hidden.account_ct).not.toBeNull();
    for (const x of t) await http().post(`/api/fund/contributions/${x.id}`).set('cookie', cn).send({ state: 'matched' });
    const asOwner = (await http().get(`/api/ihsan/cases/${caseId}`).set('cookie', cs)).body;
    expect(asOwner).toMatchObject({ raised: 1750, owner: true, donors: ['فهد', 'نورة'] });
    const asOther = (await http().get(`/api/ihsan/cases/${caseId}`).set('cookie', ca)).body;
    expect(asOther).toMatchObject({ raised: 1750, owner: false, donors: ['فهد'] });
    expect((await http().get('/api/fund/ledger').set('cookie', cn)).body).toEqual({ sadaqa: { in: 1250, out: 0, balance: 1250 }, zakat: { in: 500, out: 0, balance: 500 } });
    expect((await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 600, purpose: 'zakat' })).body).toEqual({ error: 'insufficient_balance' });
    expect((await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 500, purpose: 'zakat', secondApproverPersonId: P().fahd })).body).toEqual({ error: 'approver_invalid' }); // no role in the fund
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) select p.account_id, 'fund_reviewer', 'fund', f.id from person p, fund f where p.id = $1`, [P().fahd]);
    await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 500, purpose: 'zakat', secondApproverPersonId: P().fahd, note: 'دفعة أولى' });
    expect((await http().get('/api/fund/ledger').set('cookie', cn)).body.zakat).toEqual({ in: 500, out: 500, balance: 0 });
  });

  it('confidential messages: relayed without names or numbers; the owner sees «فاعل خير ١»; the treasurer reads them, audited', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await enabledFund(ca);
    const req = await http().post('/api/ihsan/requests').set('cookie', cs).send({ category: 'empowerment', text: 'أحتاج دعمًا لبدء مشروع صغير', consent: true });
    await http().post(`/api/fund/requests/${req.body.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const caseId = (await http().post(`/api/fund/requests/${req.body.id}/case`).set('cookie', cn).send({ publicTitle: 'دعم مشروع صغير', target: 10000 })).body.id;
    expect((await http().post(`/api/ihsan/cases/${caseId}/messages`).set('cookie', ca).send({ body: 'كلمني على 0551234567' })).body).toEqual({ error: 'no_contact_details' });
    await http().post(`/api/ihsan/cases/${caseId}/messages`).set('cookie', ca).send({ body: 'أعانك الله، ما نوع المشروع؟' });
    const th = (await http().get(`/api/ihsan/cases/${caseId}/threads`).set('cookie', cs)).body;
    expect(th).toEqual([{ id: expect.any(String), label: 'فاعل خير 1', messages: [expect.objectContaining({ mine: false, body: 'أعانك الله، ما نوع المشروع؟' })] }]);
    expect(JSON.stringify(th)).not.toContain('فهد');
    await http().post(`/api/ihsan/threads/${th[0].id}/reply`).set('cookie', cs).send({ body: 'محل خياطة، جزاك الله خيرًا' });
    expect((await http().get(`/api/ihsan/cases/${caseId}/messages`).set('cookie', ca)).body.map((m: { body: string }) => m.body)).toEqual(['أعانك الله، ما نوع المشروع؟', 'محل خياطة، جزاك الله خيرًا']);
    expect((await http().get(`/api/fund/cases/${caseId}/threads`).set('cookie', cn)).body[0].messages).toHaveLength(2);
    expect((await ctx.pool.query(`select count(*)::int as n from audit_log where action = 'fund.read_messages'`)).rows[0].n).toBe(1);
  });

  it('parallel disbursements cannot overdraw (security review #7); a referrer never sees how the fund handled the case (#10)', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    await enabledFund(ca);
    const req = (await http().post('/api/ihsan/requests').set('cookie', cn).send({ category: 'bills', text: 'فاتورة كهرباء متأخرة جدًا', consent: true })).body;
    await http().post(`/api/fund/requests/${req.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const caseId = (await http().post(`/api/fund/requests/${req.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 1000 })).body.id;
    await http().post(`/api/ihsan/cases/${caseId}/contribute`).set('cookie', ca).send({ amount: 100, transferReference: 'TX-P', purpose: 'sadaqa', visibility: 'public' });
    const k = (await http().get('/api/fund/contributions').set('cookie', cn)).body[0];
    await http().post(`/api/fund/contributions/${k.id}`).set('cookie', cn).send({ state: 'matched' });
    const all = await Promise.all(Array.from({ length: 5 }, () => http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 100, purpose: 'sadaqa' })));
    expect(all.filter(r => r.status === 200).length).toBe(1);
    expect((await http().get('/api/fund/ledger').set('cookie', cn)).body.sadaqa).toEqual({ in: 100, out: 100, balance: 0 });
    const ck = `qurba_session=${await ctx.app.get((await import('../src/identity/sessions.service')).SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
    const ref = (await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'debt', forPersonId: P().khalid, text: 'عليه دين كبير بعد خسارة تجارته', consent: true })).body;
    await http().post(`/api/ihsan/referrals/${ref.id}`).set('cookie', ck).send({ answer: 'yes' });
    await http().post(`/api/fund/requests/${ref.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const mine = (await http().get('/api/ihsan/requests/mine').set('cookie', ca)).body.find((r: { id: string }) => r.id === ref.id);
    expect(mine).toMatchObject({ state: 'received', referral: true });
    expect(mine.timeline.map((t: { state: string }) => t.state)).toEqual(['received']);
  });
});

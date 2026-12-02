import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkLegalName } from '../src/ihsan/ihsan.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Ihsan and the family fund (FR-060–065, D-021–D-024, D-073, D-082, D-089). Fake IBANs only (AGENTS.md §7).
const IBAN_S = 'SA00 0000 0000 0000 0000 0001';
const IBAN_Z = 'SA00 0000 0000 0000 0000 0002';

describe('fund name (owner 2026-11-24: any name; the triple-name rule of D-023 is lifted for family funds)', () => {
  it('accepts any reasonable name, including one word or a family name', () => {
    for (const n of ['صندوق عبدالله بن محمد الاصطناعي العائلي', 'صندوق الاصطناعي', 'صندوق آل الاصطناعي الخيري', 'صندوق قبيلة المثال للتكافل', 'التكافل', 'Family Fund 2', 'صندوق (الخير) - ١'])
      expect(checkLegalName(n)).toBeNull();
  });
  it('refuses an empty, too long or symbol-only name', () => {
    for (const n of ['', '   ', 'ص', 'ص'.repeat(121), '١٢٣٤', '<script>', 'صندوق <b>', '***'])
      expect(checkLegalName(n)).toBe('legal_name_invalid');
    expect(checkLegalName('ص'.repeat(120))).toBeNull();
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
    expect((await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: '  ', treasurerPersonId: P().noura, accounts: [] })).body).toEqual({ error: 'legal_name_invalid' });
    expect((await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'ص'.repeat(121), treasurerPersonId: P().noura, accounts: [] })).body).toEqual({ error: 'legal_name_invalid' });
    // Any name passes the name check now (here the family's own name); the next check is the accounts.
    expect((await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'صندوق الاصطناعي', treasurerPersonId: P().noura, accounts: [] })).body).toEqual({ error: 'sadaqa_account_required' });
    expect((await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', treasurerPersonId: P().noura, accounts: [{ purpose: 'sadaqa', bank: 'ب', iban: IBAN_S }, { purpose: 'zakat', bank: 'ب', iban: IBAN_S }] })).body).toEqual({ error: 'zakat_needs_own_account' });
    const f = await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: g, legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', treasurerPersonId: P().noura, accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: IBAN_S }] });
    expect((await http().get('/api/ihsan').set('cookie', cn)).body).toEqual({ error: 'not_available' }); // draft: invisible
    // D-100: a private family fund is enabled without a licence number.
    expect((await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', ca).send({})).body).toEqual({ status: 'enabled' });
    const home = (await http().get('/api/ihsan').set('cookie', cn)).body;
    expect(home.fund).toEqual({ legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: 'SA0000000000000000000001' }] });
    expect(home).toMatchObject({ isTreasurer: true, hasZakat: false, cases: [] });
    expect(JSON.stringify((await ctx.pool.query('select * from fund_account')).rows)).not.toContain('SA0000000000000000000001'); // IBAN encrypted at rest
    expect((await ctx.pool.query(`select action from audit_log order by id`)).rows.map(r => r.action)).toEqual(['admin.step_up_failed', 'admin.step_up', 'fund.create', 'fund.enabled']);
  });

  it('a request is confidential; the treasurer reads it (audited) and opens an anonymised case; the requester follows the status', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura'); // treasurer
    await enabledFund(ca);
    expect((await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'tuition', text: 'أحتاج رسوم الدراسة الجامعية', consent: true })).body).toEqual({ error: 'category_invalid' }); // no tuition (D-021)
    expect((await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'bills', amount: 3000, text: 'فاتورة', consent: true })).body).toEqual({ error: 'text_invalid' });
    expect((await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'bills', amount: 3000, text: 'فاتورة كهرباء متأخرة ثلاثة أشهر' })).body).toEqual({ error: 'consent_required' });
    const r = await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'bills', amount: 3000, text: 'فاتورة كهرباء متأخرة ثلاثة أشهر', consent: true });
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
    const r = await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'debt', amount: 20000, forPersonId: P().khalid, text: 'عليه دين كبير بعد خسارة تجارته', consent: true });
    expect(r.body.consent).toBe('pending');
    expect((await http().get('/api/fund/requests').set('cookie', cn)).body).toEqual([]); // unreadable before consent
    const asks = (await http().get('/api/ihsan/referrals').set('cookie', khalid)).body;
    expect(asks).toEqual([{ id: r.body.id, category: 'debt', text: 'عليه دين كبير بعد خسارة تجارته', amount: 20000 }]);
    expect(JSON.stringify(asks)).not.toContain('فهد'); // the referrer is never named
    expect((await http().post(`/api/ihsan/referrals/${r.body.id}`).set('cookie', khalid).send({ answer: 'no' })).body).toEqual({ state: 'withdrawn' });
    expect((await ctx.pool.query('select text_ct, amount_sar from help_request where id = $1', [r.body.id])).rows[0]).toEqual({ text_ct: null, amount_sar: null });
    const own = await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'services', amount: 400, text: 'أحتاج مساعدة في نقل الوالدة للمستشفى', consent: true });
    expect((await http().delete(`/api/ihsan/requests/${own.body.id}`).set('cookie', ca)).body).toEqual({ state: 'withdrawn' });
    expect((await ctx.pool.query('select text_ct, amount_sar from help_request where id = $1', [own.body.id])).rows[0]).toEqual({ text_ct: null, amount_sar: null });
  });

  it('contributions: declared after a bank transfer, matched by the treasurer; donor names by the four choices (D-082); zakat and sadaqa ledgers', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await enabledFund(ca);
    const req = await http().post('/api/ihsan/requests').set('cookie', cs).send({ category: 'orphan', amount: 5000, text: 'كفالة أيتام أخي المتوفى رحمه الله', consent: true });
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
    // #152 D-222: a request, an independent approval by another authorized account, then the record of the transfer.
    const disburse = (b: object) => http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send(b);
    expect((await disburse({ amount: 500, purpose: 'zakat', secondApproverPersonId: P().fahd })).body).toEqual({ error: 'approval_is_separate' }); // an id sent is never an approval
    const over = (await disburse({ amount: 600, purpose: 'zakat' })).body;
    expect(over).toMatchObject({ state: 'pending', mode: 'dual' });
    expect((await http().post(`/api/fund/disbursements/${over.id}/approve`).set('cookie', cn)).status).toBe(403); // never his own
    expect((await http().post(`/api/fund/disbursements/${over.id}/approve`).set('cookie', ca)).status).toBe(404); // no role in the fund
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) select p.account_id, 'fund_reviewer', 'fund', f.id from person p, fund f where p.id = $1`, [P().fahd]);
    expect((await http().post(`/api/fund/disbursements/${over.id}/approve`).set('cookie', ca)).body).toEqual({ state: 'approved' });
    expect((await http().get('/api/fund/ledger').set('cookie', cn)).body.zakat.out).toBe(0); // approval does not touch the ledger
    expect((await http().post(`/api/fund/disbursements/${over.id}/record`).set('cookie', cn).send({})).body).toEqual({ error: 'insufficient_balance' });
    const r = (await disburse({ amount: 500, purpose: 'zakat', note: 'دفعة أولى' })).body;
    expect((await http().post(`/api/fund/disbursements/${r.id}/record`).set('cookie', cn).send({})).body).toEqual({ error: 'not_approved' });
    await http().post(`/api/fund/disbursements/${r.id}/approve`).set('cookie', ca);
    expect((await http().post(`/api/fund/disbursements/${r.id}/record`).set('cookie', cn).send({ transferRef: 'BANK-77' })).body).toMatchObject({ state: 'recorded' });
    expect((await http().post(`/api/fund/disbursements/${r.id}/record`).set('cookie', cn).send({})).body).toEqual({ state: 'recorded' }); // never twice
    expect((await http().get('/api/fund/ledger').set('cookie', cn)).body.zakat).toEqual({ in: 500, out: 500, balance: 0 });
  });

  it('confidential messages: relayed without names or numbers; the owner sees «فاعل خير ١»; the treasurer reads them, audited', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await enabledFund(ca);
    const req = await http().post('/api/ihsan/requests').set('cookie', cs).send({ category: 'empowerment', amount: 10000, text: 'أحتاج دعمًا لبدء مشروع صغير', consent: true });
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
    const req = (await http().post('/api/ihsan/requests').set('cookie', cn).send({ category: 'bills', amount: 1000, text: 'فاتورة كهرباء متأخرة جدًا', consent: true })).body;
    await http().post(`/api/fund/requests/${req.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const caseId = (await http().post(`/api/fund/requests/${req.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 1000 })).body.id;
    await http().post(`/api/ihsan/cases/${caseId}/contribute`).set('cookie', ca).send({ amount: 100, transferReference: 'TX-P', purpose: 'sadaqa', visibility: 'public' });
    const k = (await http().get('/api/fund/contributions').set('cookie', cn)).body[0];
    await http().post(`/api/fund/contributions/${k.id}`).set('cookie', cn).send({ state: 'matched' });
    // #152 D-222: five approved requests recorded at once: the balance is checked under the fund's lock, one passes.
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) select p.account_id, 'fund_reviewer', 'fund', f.id from person p, fund f where p.id = $1`, [P().fahd]);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = (await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 100, purpose: 'sadaqa' })).body;
      await http().post(`/api/fund/disbursements/${r.id}/approve`).set('cookie', ca);
      ids.push(r.id);
    }
    const all = await Promise.all(ids.map(id => http().post(`/api/fund/disbursements/${id}/record`).set('cookie', cn).send({})));
    expect(all.filter(r => r.status === 200).length).toBe(1);
    expect((await http().get('/api/fund/ledger').set('cookie', cn)).body.sadaqa).toEqual({ in: 100, out: 100, balance: 0 });
    const ck = `qurba_session=${await ctx.app.get((await import('../src/identity/sessions.service')).SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
    const ref = (await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'debt', amount: 20000, forPersonId: P().khalid, text: 'عليه دين كبير بعد خسارة تجارته', consent: true })).body;
    await http().post(`/api/ihsan/referrals/${ref.id}`).set('cookie', ck).send({ answer: 'yes' });
    await http().post(`/api/fund/requests/${ref.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const mine = (await http().get('/api/ihsan/requests/mine').set('cookie', ca)).body.find((r: { id: string }) => r.id === ref.id);
    expect(mine).toMatchObject({ state: 'received', referral: true });
    expect(mine.timeline.map((t: { state: string }) => t.state)).toEqual(['received']);
  });

  // Owner, 2026-11-24: «ازالة شرط الاسم الثلاثي للصندوق ... وكذلك حذف رقم الترخيص».
  it('any fund name is accepted; no licence number is stored or shown, even when a client still sends one', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    await http().post('/api/admin/step-up').set('cookie', ca).send({ password: 'admin password' });
    const g = (await http().get('/api/groups/mine').set('cookie', ca)).body.find((x: { kind: string }) => x.kind === 'family').id;
    const f = await http().post('/api/admin/funds').set('cookie', ca).send({
      groupId: g, legalName: 'صندوق الاصطناعي', licenceNo: 'NCNP-TEST-0002', treasurerPersonId: P().noura, accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: IBAN_S }] });
    expect(f.body).toMatchObject({ status: 'draft' });
    expect((await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', ca).send({ licenceNo: 'NCNP-TEST-0003' })).body).toEqual({ status: 'enabled' });
    expect((await ctx.pool.query('select ncnp_licence_no from fund where id = $1', [f.body.id])).rows[0].ncnp_licence_no).toBeNull();
    // A licence kept from before is never shown either.
    await ctx.pool.query(`update fund set ncnp_licence_no = 'OLD-LIC-1' where id = $1`, [f.body.id]);
    const list = (await http().get('/api/admin/funds').set('cookie', ca)).body;
    expect(list).toEqual([{ id: f.body.id, legalName: 'صندوق الاصطناعي', status: 'enabled', family: 'الاصطناعي' }]);
    const home = (await http().get('/api/ihsan').set('cookie', cn)).body;
    expect(home.fund.legalName).toBe('صندوق الاصطناعي');
    expect(JSON.stringify([list, home])).not.toMatch(/licen|OLD-LIC|NCNP/i);
    const audit = (await ctx.pool.query(`select detail from audit_log where action = 'fund.create'`)).rows[0].detail;
    expect(JSON.stringify(audit)).not.toMatch(/licen/i);
  });

  // Owner, 2026-11-24: «مراجعة طريقة ادخال طلب المساعدة المالية فالامين لا يعلم بالمقدار وانما الطالب».
  it('the requester states the amount; the case opens with it; the treasurer changes it only with a reason the requester sees', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura'); // treasurer
    const cs = await verified(ctx, 'salman', 'خالد'); // requester
    await enabledFund(ca);
    const ask = (b: object) => http().post('/api/ihsan/requests').set('cookie', cs).send({ category: 'bills', text: 'فاتورة كهرباء متأخرة ثلاثة أشهر', consent: true, ...b });
    for (const amount of [undefined, '', 0, -5, 'abc', 1_000_001]) expect((await ask(amount === undefined ? {} : { amount })).body).toEqual({ error: 'amount_invalid' });
    expect(await ctx.pool.query('select 1 from help_request')).toMatchObject({ rowCount: 0 });
    const r = (await ask({ amount: '١٥٠٠' })).body; // Arabic-Indic digits
    expect((await ctx.pool.query('select amount_sar from help_request where id = $1', [r.id])).rows[0].amount_sar).toBe('1500.00');
    // The requester and the treasurer see it; nobody else reads requests; the board shows nothing yet.
    expect((await http().get('/api/ihsan/requests/mine').set('cookie', cs)).body[0]).toMatchObject({ id: r.id, amount: 1500 });
    expect((await http().get('/api/fund/requests').set('cookie', cn)).body).toEqual([expect.objectContaining({ id: r.id, amount: 1500, caseId: null, caseTarget: null })]);
    expect((await http().get('/api/fund/requests').set('cookie', ca)).body).toEqual({ error: 'not_treasurer' });
    expect((await http().get('/api/ihsan').set('cookie', ca)).body.cases).toEqual([]);
    await http().post(`/api/fund/requests/${r.id}/state`).set('cookie', cn).send({ state: 'approved' });
    // A different target needs a reason; without one nothing is opened.
    expect((await http().post(`/api/fund/requests/${r.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 1200 })).body).toEqual({ error: 'target_reason_required' });
    expect((await http().post(`/api/fund/requests/${r.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 'x' })).body).toEqual({ error: 'amount_invalid' });
    expect(await ctx.pool.query('select 1 from fund_case')).toMatchObject({ rowCount: 0 });
    // No target given: the case takes the requester's amount. A repeated tap returns the same case.
    const c1 = (await http().post(`/api/fund/requests/${r.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير' })).body;
    const c2 = (await http().post(`/api/fund/requests/${r.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير' })).body;
    expect(c2).toEqual(c1);
    expect((await http().get('/api/ihsan').set('cookie', ca)).body.cases).toEqual([{ id: c1.id, title: 'سداد فواتير', category: 'bills', target: 1500, raised: 0, state: 'open' }]);
    expect((await http().get('/api/fund/requests').set('cookie', cn)).body[0]).toMatchObject({ amount: 1500, caseId: c1.id, caseTarget: 1500 });
    expect((await http().get('/api/ihsan/requests/mine').set('cookie', cs)).body[0]).toMatchObject({ amount: 1500, caseTarget: 1500, targetNote: null });

    // A second request, opened with a changed target and a reason: sealed at rest, shown to the requester only.
    const r2 = (await ask({ amount: 9000, category: 'debt', text: 'دين متراكم بعد توقف العمل' })).body;
    await http().post(`/api/fund/requests/${r2.id}/state`).set('cookie', cn).send({ state: 'reviewing' });
    const c3 = (await http().post(`/api/fund/requests/${r2.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد دين', target: 6000, reason: 'سُدّد جزء من الدين مباشرة' })).body;
    expect((await http().get(`/api/ihsan/cases/${c3.id}`).set('cookie', ca)).body).toMatchObject({ target: 6000 });
    const mine = (await http().get('/api/ihsan/requests/mine').set('cookie', cs)).body.find((x: { id: string }) => x.id === r2.id);
    expect(mine).toMatchObject({ amount: 9000, caseTarget: 6000, targetNote: 'سُدّد جزء من الدين مباشرة' });
    expect(JSON.stringify((await ctx.pool.query('select * from help_request')).rows)).not.toContain('سُدّد');
    const others = JSON.stringify([(await http().get('/api/ihsan').set('cookie', ca)).body, (await http().get(`/api/ihsan/cases/${c3.id}`).set('cookie', ca)).body]);
    expect(others).not.toMatch(/9000|سُدّد|سلمان|خالد/);
    expect((await ctx.pool.query(`select detail from audit_log where action = 'fund.open_case' and object_ref = $1`, [`case:${c3.id}`])).rows[0].detail).toEqual({ request: r2.id, targetChanged: true });
  });

  it('a referrer sees his own amount but never the case target; an older request without an amount still takes the treasurer’s target', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    await enabledFund(ca);
    const ck = `qurba_session=${await ctx.app.get((await import('../src/identity/sessions.service')).SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
    const ref = (await http().post('/api/ihsan/requests').set('cookie', ca).send({ category: 'debt', amount: 7000, forPersonId: P().khalid, text: 'عليه دين كبير بعد خسارة تجارته', consent: true })).body;
    expect((await http().get('/api/ihsan/referrals').set('cookie', ck)).body[0]).toMatchObject({ amount: 7000 });
    await http().post(`/api/ihsan/referrals/${ref.id}`).set('cookie', ck).send({ answer: 'yes' });
    await http().post(`/api/fund/requests/${ref.id}/state`).set('cookie', cn).send({ state: 'approved' });
    await http().post(`/api/fund/requests/${ref.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد دين', target: 5000, reason: 'تكفّل قريب بالباقي' });
    const mine = (await http().get('/api/ihsan/requests/mine').set('cookie', ca)).body.find((x: { id: string }) => x.id === ref.id);
    expect(mine).toMatchObject({ referral: true, amount: 7000, state: 'received' });
    expect(mine).not.toHaveProperty('caseTarget');
    expect(JSON.stringify(mine)).not.toContain('تكفّل');
    // A request made before this change has no amount.
    const old = (await http().post('/api/ihsan/requests').set('cookie', cn).send({ category: 'bills', amount: 100, text: 'فاتورة ماء متأخرة منذ شهرين', consent: true })).body;
    await ctx.pool.query('update help_request set amount_sar = null where id = $1', [old.id]);
    await http().post(`/api/fund/requests/${old.id}/state`).set('cookie', cn).send({ state: 'approved' });
    expect((await http().get('/api/fund/requests').set('cookie', cn)).body.find((x: { id: string }) => x.id === old.id)).toMatchObject({ amount: null });
    expect((await http().post(`/api/fund/requests/${old.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير' })).body).toEqual({ error: 'amount_invalid' });
    const c = (await http().post(`/api/fund/requests/${old.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 800 })).body;
    expect((await http().get(`/api/ihsan/cases/${c.id}`).set('cookie', ca)).body).toMatchObject({ target: 800 });
  });
});

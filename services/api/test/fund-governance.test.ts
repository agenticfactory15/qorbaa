import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #152 phase 3 (D-221 to D-224): the fund's own policy, the moderator's designation, spending in two or one approvals,
// bank account changes after re-authentication, and treasurer succession. Synthetic family and accounts (D-057).
const IBAN_S = 'SA0380000000608010167519', IBAN_Z = 'SA4420000001234567891234', IBAN_N = 'SA1110000000000000000099';
describe.skipIf(!testUrl)('fund governance', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.FUND_SINGLE_APPROVAL; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); delete process.env.FUND_SINGLE_APPROVAL; });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = { id: string }>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const acc = async (k: string) => (await q<{ account_id: string }>('select account_id from person where id = $1', [P()[k]]))[0]!.account_id;
  const family = async () => (await q('select id from kin_group where name = \'الاصطناعي\''))[0]!.id;
  const moderator = async (k: string) => ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await acc(k), await family()]);
  async function admin() {
    const c = await verified(ctx, 'fahd');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await acc('fahd')]);
    await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'admin password' });
    await http().post('/api/admin/step-up').set('cookie', c).send({ password: 'admin password' });
    return c;
  }
  async function fundWithCase(ca: string, cn: string) {
    const f = await http().post('/api/admin/funds').set('cookie', ca).send({ groupId: await family(), legalName: 'صندوق اصطناعي', licenceNo: 'NCNP-TEST-0002', treasurerPersonId: P().noura,
      accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: IBAN_S }, { purpose: 'zakat', bank: 'بنك تجريبي', iban: IBAN_Z }] });
    await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', ca).send({});
    const req = (await http().post('/api/ihsan/requests').set('cookie', cn).send({ category: 'bills', amount: 1000, text: 'فاتورة كهرباء متأخرة جدًا', consent: true })).body;
    await http().post(`/api/fund/requests/${req.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const caseId = (await http().post(`/api/fund/requests/${req.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 1000 })).body.id;
    await http().post(`/api/ihsan/cases/${caseId}/contribute`).set('cookie', ca).send({ amount: 300, transferReference: 'TX-F', purpose: 'sadaqa', visibility: 'public' });
    const k = (await http().get('/api/fund/contributions').set('cookie', cn)).body[0];
    await http().post(`/api/fund/contributions/${k.id}`).set('cookie', cn).send({ state: 'matched' });
    return { fund: f.body.id as string, caseId: caseId as string };
  }

  it('the fund policy is the moderator\'s, separate from the family\'s; «single» is refused unless the deployment permits it', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator('salman');
    expect((await http().get('/api/fund/policy').set('cookie', cf)).body).toMatchObject({ selection: 'family', approval: 'dual', version: 0, canEdit: false });
    expect((await http().post('/api/fund/policy').set('cookie', cf).send({ selection: 'moderator', approval: 'dual' })).status).toBe(403);
    expect((await http().post('/api/fund/policy').set('cookie', cs).send({ selection: 'moderator', approval: 'single' })).body).toEqual({ error: 'single_not_permitted' });
    expect((await http().post('/api/fund/policy').set('cookie', cs).send({ selection: 'moderator', approval: 'dual' })).body).toMatchObject({ selection: 'moderator', version: 1 });
    await http().put(`/api/governance/families/${await family()}`).set('cookie', cs).send({ mode: 'conservative' });
    expect((await http().get('/api/fund/policy').set('cookie', cs)).body).toMatchObject({ selection: 'moderator', approval: 'dual', version: 1 }); // untouched by the family's mode
    process.env.FUND_SINGLE_APPROVAL = 'allowed';
    expect((await http().post('/api/fund/policy').set('cookie', cs).send({ selection: 'moderator', approval: 'single' })).body).toMatchObject({ approval: 'single', version: 2 });
    await expect(ctx.pool.query(`delete from fund_policy`)).rejects.toThrow(/append-only/);
  });

  it('«moderator» selection: the family cannot nominate; the moderator designates; the nominee must accept', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator('salman');
    await http().post('/api/fund/policy').set('cookie', cs).send({ selection: 'moderator', approval: 'dual' });
    expect((await http().post('/api/ihsan/nominations').set('cookie', cf).send({ personId: P().noura })).body).toEqual({ error: 'selection_by_moderator' });
    expect((await http().post('/api/fund/designate').set('cookie', cf).send({ personId: P().noura })).status).toBe(403);
    const { id } = (await http().post('/api/fund/designate').set('cookie', cs).send({ personId: P().noura })).body;
    expect((await q(`select 1 from role_assignment where role = 'fund_treasurer'`)).length).toBe(0); // not before she accepts
    expect((await http().post(`/api/ihsan/nominations/${id}/answer`).set('cookie', cn).send({ accept: true })).body).toEqual({ state: 'granted' });
    expect((await q(`select account_id from role_assignment where role = 'fund_treasurer'`))[0]).toMatchObject({ account_id: await acc('noura') });
  });

  it('«single» (when permitted): the treasurer\'s request is its approval; still recorded once, under the balance', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator('salman');
    process.env.FUND_SINGLE_APPROVAL = 'allowed';
    await http().post('/api/fund/policy').set('cookie', cs).send({ selection: 'family', approval: 'single' });
    const { caseId } = await fundWithCase(ca, cn);
    const r = (await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 200, purpose: 'sadaqa' })).body;
    expect(r).toMatchObject({ state: 'approved', mode: 'single' });
    expect((await http().post(`/api/fund/disbursements/${r.id}/record`).set('cookie', cn).send({})).body).toMatchObject({ state: 'recorded' });
    // a pending request keeps its mode: the deployment withdrawing «single» does not let an old request pass alone, nor
    // does a later policy lower what a pending request needs
    delete process.env.FUND_SINGLE_APPROVAL;
    const d = (await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 50, purpose: 'sadaqa' })).body;
    expect(d).toMatchObject({ state: 'pending', mode: 'dual' });
  });

  it('records one ledger entry for a dual-approved disbursement when responses are retried concurrently and after restart', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const { fund, caseId } = await fundWithCase(ca, cn);
    await q("insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'fund_reviewer', 'fund', $2)", [await acc('fahd'), fund]);
    const request = (await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 100, purpose: 'sadaqa' })).body;
    expect(request).toMatchObject({ state: 'pending', mode: 'dual' });
    expect((await http().post(`/api/fund/disbursements/${request.id}/approve`).set('cookie', ca)).body).toMatchObject({ state: 'approved' });
    const path = `/api/fund/disbursements/${request.id}/record`;
    const responses = await Promise.all([
      http().post(path).set('cookie', cn).send({ transferRef: 'TX-RETRY' }),
      http().post(path).set('cookie', cn).send({ transferRef: 'TX-RETRY' }),
    ]);
    for (const response of responses) expect(response.body).toMatchObject({ state: 'recorded' });
    const restarted = await startApp();
    try {
      expect((await restarted.http().post(path).set('cookie', cn).send({ transferRef: 'TX-RETRY' })).body).toMatchObject({ state: 'recorded' });
      expect(await q('select id from disbursement where request_id = $1 and amount_sar = $2', [request.id, 100])).toHaveLength(1);
      expect(await q("select id from audit_log where action = 'fund.disburse' and detail->>'request' = $1", [request.id])).toHaveLength(1);
    } finally {
      await restarted.app.close();
    }
  });

  it('bank account change: re-authentication, an independent approval, the current account kept until then, never logged in clear', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    await fundWithCase(ca, cn);
    expect((await http().post('/api/fund/activate').set('cookie', cn).send({ legalName: 'صندوق', accounts: [{ purpose: 'sadaqa', bank: 'ب', iban: IBAN_N }] })).body).toEqual({ error: 'use_account_change' });
    // her session is new (she just signed in): re-authentication counts for a few minutes; an old session must re-enter
    await ctx.pool.query(`update session set created_at = now() - interval '1 hour', stepped_up_at = null`);
    expect((await http().post('/api/fund/account-changes').set('cookie', cn).send({ purpose: 'sadaqa', bank: 'بنك جديد', iban: IBAN_N })).body).toEqual({ error: 'reauth_required' });
    await http().post('/api/auth/password').set('cookie', cn).send({ email: 'noura@example.test', password: 'long password' });
    expect((await http().post('/api/fund/reauth').set('cookie', cn).send({ password: 'wrong' })).status).toBe(403);
    expect((await http().post('/api/fund/reauth').set('cookie', cn).send({ password: 'long password' })).body).toEqual({ ok: true });
    expect((await http().post('/api/fund/account-changes').set('cookie', cn).send({ purpose: 'sadaqa', bank: 'بنك جديد', iban: IBAN_Z })).body).toEqual({ error: 'zakat_needs_own_account' });
    const ch = (await http().post('/api/fund/account-changes').set('cookie', cn).send({ purpose: 'sadaqa', bank: 'بنك جديد', iban: IBAN_N })).body;
    expect(ch).toMatchObject({ state: 'pending' });
    expect((await q<{ bank: string }>(`select bank from fund_account where purpose = 'sadaqa'`))[0]!.bank).toBe('بنك تجريبي'); // kept until approved
    expect((await http().post(`/api/fund/account-changes/${ch.id}`).set('cookie', cn).send({ approve: true })).status).toBe(403); // never herself
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) select $1, 'fund_reviewer', 'fund', id from fund`, [await acc('fahd')]);
    const list = (await http().get('/api/fund/account-changes').set('cookie', ca)).body;
    expect(list).toEqual([expect.objectContaining({ bank: 'بنك جديد', oldBank: 'بنك تجريبي' })]);
    expect(JSON.stringify(list)).not.toContain(IBAN_N);
    expect((await http().post(`/api/fund/account-changes/${ch.id}`).set('cookie', ca).send({ approve: true })).body).toEqual({ error: 'reauth_required' }); // the approver too
    await http().post('/api/fund/reauth').set('cookie', ca).send({ password: 'admin password' });
    expect((await http().post(`/api/fund/account-changes/${ch.id}`).set('cookie', ca).send({ approve: true })).body).toEqual({ state: 'applied' });
    expect((await q<{ bank: string }>(`select bank from fund_account where purpose = 'sadaqa'`))[0]!.bank).toBe('بنك جديد');
    expect(JSON.stringify(await q('select detail from audit_log'))).not.toContain(IBAN_N);
    expect((await q(`select 1 from inbox_item where kind = 'fund_account_changed'`)).length).toBeGreaterThan(0);
  });

  it('FUN-04: a stale independent approval resets and an eligible reviewer can approve again', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman');
    const { fund, caseId } = await fundWithCase(ca, cn);
    await q("insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'fund_reviewer', 'fund', $3), ($2, 'fund_reviewer', 'fund', $3)", [await acc('fahd'), await acc('salman'), fund]);
    const created = await http().post('/api/fund/cases/' + caseId + '/disburse').set('cookie', cn).send({ amount: 100, purpose: 'sadaqa' });
    expect(created.body).toMatchObject({ state: 'pending', mode: 'dual' });
    const id = created.body.id;
    const route = '/api/fund/disbursements/' + id;
    expect((await http().post(route + '/approve').set('cookie', ca)).body).toEqual({ state: 'approved' });
    await q("update role_assignment set ends = now() where account_id = $1 and role = 'fund_reviewer' and scope_id = $2 and ends is null", [await acc('fahd'), fund]);

    const stale = await http().post(route + '/record').set('cookie', cn).send({ transferRef: 'SYNTHETIC-FUN04' });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: 'approval_stale' });
    expect(await q('select state, approved_by, approved_at from disbursement_request where id = $1', [id])).toEqual([{ state: 'pending', approved_by: null, approved_at: null }]);
    expect(await q('select id from disbursement where request_id = $1', [id])).toEqual([]);
    const former = await http().post(route + '/approve').set('cookie', ca);
    expect(former.status).toBe(404); // preserve the endpoint's existing resource concealment
    expect(former.body).toMatchObject({ error: 'not_found' });
    expect((await http().post(route + '/approve').set('cookie', cs)).body).toEqual({ state: 'approved' });
    expect((await http().post(route + '/record').set('cookie', cn).send({ transferRef: 'SYNTHETIC-FUN04' })).body).toMatchObject({ state: 'recorded' });
    expect(await q('select approved_by_1, approved_by_2 from disbursement where request_id = $1', [id])).toEqual([{ approved_by_1: await acc('noura'), approved_by_2: await acc('salman') }]);
  });

  it('succession: the moderator ends a treasurer\'s role; his pending requests close, his approvals reopen, records keep his name', async () => {
    const ca = await admin();
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator('salman');
    const { fund, caseId } = await fundWithCase(ca, cn);
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'fund_reviewer', 'fund', $2)`, [await acc('fahd'), fund]);
    const done = (await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 100, purpose: 'sadaqa' })).body;
    await http().post(`/api/fund/disbursements/${done.id}/approve`).set('cookie', ca);
    await http().post(`/api/fund/disbursements/${done.id}/record`).set('cookie', cn).send({});
    const open = (await http().post(`/api/fund/cases/${caseId}/disburse`).set('cookie', cn).send({ amount: 50, purpose: 'sadaqa' })).body;
    expect((await http().post('/api/fund/succession').set('cookie', cn).send({ personId: P().noura, reason: 'resignation' })).status).toBe(403); // not the moderator
    expect((await http().post('/api/fund/succession').set('cookie', cs).send({ personId: P().noura, reason: 'resignation' })).body).toMatchObject({ remaining: 0, selection: 'family' });
    expect((await q<{ state: string }>('select state from disbursement_request where id = $1', [open.id]))[0]!.state).toBe('cancelled');
    expect((await q<{ approved_by_1: string }>('select approved_by_1 from disbursement'))[0]!.approved_by_1).toBe(await acc('noura')); // attribution kept
    expect((await http().get('/api/fund/disbursements').set('cookie', cn)).status).toBe(403); // no financial right left
    expect((await http().get('/api/fund/disbursements').set('cookie', cs)).status).toBe(403); // none passes to the moderator
    expect((await http().post('/api/fund/succession').set('cookie', cs).send({ personId: P().noura, reason: 'resignation' })).status).toBe(404);
  });
});

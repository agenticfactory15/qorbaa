import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #175: defensive assertions on the governance request state machine, on the synthetic family (D-057) and the
// disposable *_test database only. Balanced mode, no moderator: two eligible relatives decide.

describe.skipIf(!testUrl)('governance #175: request states', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = { id: string }>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const family = async () => (await q('select id from kin_group where name = \'الاصطناعي\''))[0]!.id;
  const named = async (given: string) => (await q('select person_id as id from person_name where given = $1', [given])).length;
  const add = (c: string, to: string, given: string) => http().post(`/api/persons/${to}/relatives`).set('cookie', c).send({ relation: 'son', name: { given }, alive: true, options: { sameNameOk: true } });
  const vote = (c: string, id: string, answer: 'yes' | 'no') => http().post(`/api/governance/requests/${id}/vote`).set('cookie', c).send({ answer });
  const states = async (id: string) => (await q<{ state: string; failure: string | null }>('select state, failure from gov_request where id = $1', [id]))[0]!;

  /** Balanced policy saved, the moderator role ended, a pending lineage addition filed by فهد. */
  const filed = async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    const fam = await family();
    const a = (await q<{ id: string }>('select id from account where id = (select account_id from person where id = $1)', [P().salman]))[0]!.id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [a, fam]);
    await http().put(`/api/governance/families/${fam}`).set('cookie', cs).send({ mode: 'balanced' });
    await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator'`);
    const r = await add(cf, P().fahd!, 'ماجد');
    return { cf, cn, cs, fam, id: r.body.pending.id as string };
  };

  it('eligible reviewer sees a safe summary; a still-pending request writes nothing', async () => {
    const { cn, id } = await filed();
    const listed = (await http().get('/api/governance/requests/approvals').set('cookie', cn)).body as { id: string; summary: Record<string, unknown> }[];
    expect(listed.map(x => x.id)).toEqual([id]);
    expect(Object.keys(listed[0]!.summary).sort()).toEqual(['action', 'name', 'relation', 'to']);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect(await named('ماجد')).toBe(0);
    expect(await states(id)).toEqual({ state: 'pending', failure: null });
  });

  it('D-101: a reviewer who may not see the target is refused at vote() with the generic not_an_approver, and nothing is recorded', async () => {
    const { cs, fam } = await filed(); // salman is not her mahram: noura is hidden from him
    await ctx.pool.query(`update role_assignment set ends = null where role = 'family_moderator'`); // he may approve in the family, but not see her
    const acct = async (p: string | undefined) => (await q<{ account_id: string }>('select account_id from person where id = $1', [p]))[0]!.account_id;
    const need = JSON.stringify([{ family: fam, version: 1, approval: 'MODERATOR_APPROVAL', category: 'add_paternal', scope: 'CLOSE' }]);
    const rid = (await q(
      `insert into gov_request (family_id, policy_version, families, category, approval, op, args, target_person_id, summary, author_account_id, idempotency_key)
       values ($1, 1, $2, 'add_paternal', 'MODERATOR_APPROVAL', 'relative.add', '[]', $3, '{}', $4, 'k-d101') returning id`,
      [fam, need, P().noura, await acct(P().fahd)]))[0]!.id;
    const res = await vote(cs, rid, 'yes');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ error: 'not_an_approver' });
    expect(JSON.stringify(res.body)).not.toContain('نونا');
    expect((await q('select 1 as id from gov_vote where request_id = $1', [rid])).length).toBe(0);
    expect(await states(rid)).toEqual({ state: 'pending', failure: null });
  });

  it('a rejection writes nothing and stays rejected', async () => {
    const { cn, cs, id } = await filed();
    expect((await vote(cn, id, 'no')).body).toEqual({ state: 'rejected' });
    expect(await named('ماجد')).toBe(0);
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'rejected' });
    expect(await named('ماجد')).toBe(0);
  });

  it('a materially changed scope is not applied: the approval does not cover a family it was not filed for', async () => {
    const { cn, cs, id } = await filed();
    const other = (await q(`insert into kin_group (kind, name) values ('family', 'أخرى') returning id`))[0]!.id;
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')`, [P().fahd, other]);
    const rules = JSON.stringify({ add_paternal: { scope: 'CLOSE', approval: 'MODERATOR_APPROVAL' } });
    await ctx.pool.query(`insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'custom', $2)`, [other, rules]);
    await vote(cn, id, 'yes');
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'failed' });
    expect(await named('ماجد')).toBe(0);
    expect(await states(id)).toEqual({ state: 'failed', failure: 'governance_stale' });
  });

  it('valid final approval applies exactly once; the same approval again is idempotent', async () => {
    const { cn, cs, id } = await filed();
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await named('ماجد')).toBe(1);
    expect((await q(`select id from change_set where kind = 'relative.add_son'`)).length).toBe(1);
    expect((await q(`select id from inbox_item where kind = 'gov_result'`)).length).toBe(1);
  });
});

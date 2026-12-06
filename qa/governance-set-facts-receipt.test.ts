import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { refreshComponents } from '../src/kinship/graph';
import { GovernanceService } from '../src/governance/governance.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

describe.skipIf(!testUrl)('governance: engine and tree', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = { id: string }>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const accountOf = async (person: string) => (await q<{ account_id: string }>('select account_id from person where id = $1', [person]))[0]!.account_id;
  const family = async () => (await q('select id from kin_group where name = \'الاصطناعي\''))[0]!.id;
  const moderator = async (person: string) => ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accountOf(person), await family()]);
  const facts = (c: string, person: string, body: object) => http().put(`/api/persons/${person}/facts`).set('cookie', c).send(body);
  const vote = (c: string, id: string, answer: 'yes' | 'no') => http().post(`/api/governance/requests/${id}/vote`).set('cookie', c).send({ answer });
  /** An unregistered brother of فهد and نورة in family F. */
  const brother = async (given: string) => {
    const b = await createPerson(ctx.pool, { name: { given }, gender: 'm', life: 'alive', createdBy: null, groupId: await family() });
    await addRelation(ctx.pool, 'PARENT_OF', (await q('select id from person_record where person_id = $1', [P().abdullah]))[0]!.id, b.recordId, 'confirmed', null, null);
    await refreshComponents(ctx.pool, [b.personId, P().abdullah!]);
    return b.personId;
  };
  let fam = '';
  beforeEach(async () => { fam = await family(); });
  it.each(['before-commit', 'after-commit'] as const)('does not replay the real setFacts operation after interruption %s', async boundary => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const target = await brother('سامي');
    const body = (life: string, year: number) => ({ life, birth: { calendar: 'hijri_umq', year } });
    expect((await facts(cf, target, body('alive', 1400))).body.pending).toBeUndefined();
    const read = async () => (await q('select life_status, birth_year from person where id = $1', [target]))[0];
    const writes = async () => (await q("select id from change_set where kind = 'person.facts' and payload_json->>'person' = $1", [target])).length;
    const baseline = await writes();
    const filed = await facts(cf, target, body('deceased', 1401));
    expect(filed.body.pending).toMatchObject({ category: 'status_sensitive', approval: 'TWO_RELATIVES' });
    const id = filed.body.pending.id;
    const state = async () => (await q('select state, failure, execution_receipt from gov_request where id = $1', [id]))[0];
    expect(await read()).toEqual({ life_status: 'alive', birth_year: 1400 });
    const gov = ctx.app.get(GovernanceService);
    const committed = boundary === 'after-commit';
    const error = new Error('synthetic interruption');
    const injected = committed
      ? vi.spyOn(gov as unknown as { recordExecution(id: string, failure: string | null): Promise<void> }, 'recordExecution')
      : vi.spyOn(gov, 'recordDomainEffect');
    injected.mockRejectedValueOnce(error);
    try {
      expect((await vote(cs, id, 'yes')).status).toBe(committed ? 500 : 200);
      expect(injected).toHaveBeenCalledTimes(1);
    } finally {
      injected.mockRestore();
    }
    const expected = committed ? { life_status: 'deceased', birth_year: 1401 } : { life_status: 'alive', birth_year: 1400 };
    expect(await read()).toEqual(expected);
    expect(await state()).toMatchObject({ execution_receipt: committed });
    const restarted = await startApp();
    try {
      await expect.poll(state).toMatchObject(committed
        ? { state: 'applied', failure: null, execution_receipt: true }
        : { state: 'executing', failure: 'execution_outcome_unconfirmed', execution_receipt: false });
      const duplicate = await restarted.http().post(`/api/governance/requests/${id}/vote`).set('cookie', cs).send({ answer: 'yes' });
      expect(duplicate.body).toEqual({ state: committed ? 'applied' : 'executing' });
      expect(await read()).toEqual(expected);
      expect(await writes()).toBe(baseline + Number(committed));
      expect(await q("select id from inbox_item where kind = 'gov_result'")).toHaveLength(Number(committed));
    } finally {
      await restarted.app.close();
    }
  });
});

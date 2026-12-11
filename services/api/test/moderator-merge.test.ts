import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Owner, 2026-11-25: the family moderator merges duplicates at once, without confirmation requests; others keep the flow.
describe.skipIf(!testUrl)('«هو نفسه» for the family moderator', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const accountOf = async (person: string) => (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [person])).rows[0]!.account_id;
  const makeModerator = async (person: string) => {
    const group = (await ctx.pool.query<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage'`, [person])).rows[0]!.group_id;
    await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator' and scope_id = $1 and ends is null`, [group]);
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accountOf(person), group]);
    return group;
  };
  // A copy of Saad's son «خالد» (not a member), made by mistake.
  const copy = async (c: string) => (await addRelative(http(), c, `/api/persons/${P().saad}/relatives`, { relation: 'son', name: { given: 'خالد' }, options: { sameNameOk: true } })).body.personId as string;

  it('a member who does not moderate still gets a pending confirmation', async () => {
    const c = await verified(ctx, 'fahd');
    const dup = await copy(c);
    expect((await http().get(`/api/persons/${dup}/merge-mode`).set('cookie', c).expect(200)).body).toEqual({ moderator: false });
    // #152: first the family's rule (a governance request), then خالد's own confirmation of his identity (kept separate, D-216)
    const asked = (await http().post(`/api/persons/${dup}/same-as`).set('cookie', c).send({ personId: P().khalid })).body;
    expect(asked).toMatchObject({ state: 'pending', pending: { category: 'merge', approval: 'TWO_RELATIVES' } });
    expect((await ctx.pool.query(`select 1 from change_set where kind = 'identity_link'`)).rowCount).toBe(0);
    const cs = await verified(ctx, 'salman');
    await makeModerator(P().salman!);
    expect((await http().post(`/api/governance/requests/${asked.pending.id}/vote`).set('cookie', cs).send({ answer: 'yes' })).body).toEqual({ state: 'applied' });
    expect((await ctx.pool.query(`select 1 from change_set where kind = 'identity_link' and state = 'pending' and target_person_id = $1`, [P().khalid])).rowCount).toBe(1);
  });

  it('the moderator merges at once, creates no confirmation request, and it is audited', async () => {
    const c = await verified(ctx, 'fahd');
    const dup = await copy(c);
    const group = await makeModerator(P().fahd!);
    expect((await http().get(`/api/persons/${dup}/merge-mode`).set('cookie', c).expect(200)).body).toEqual({ moderator: true });
    expect((await http().post(`/api/persons/${dup}/same-as`).set('cookie', c).send({ personId: P().khalid })).body).toEqual({ state: 'applied', moderator: true });
    const e = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(e.children(P().saad!)).not.toContain(dup);
    expect((await ctx.pool.query(`select 1 from inbox_item where kind = 'confirm_change' and object_ref in (select 'change:' || id from change_set where kind = 'identity_link' and target_person_id = $1)`, [P().khalid])).rowCount).toBe(0);
    expect((await ctx.pool.query(`select 1 from change_set where kind = 'identity_link' and state = 'pending'`)).rowCount).toBe(0);
    const audit = (await ctx.pool.query<{ actor_account_id: string; detail: { family: string; into: string } }>(`select actor_account_id, detail from audit_log where action = 'moderator.person_merge' and object_ref = $1`, [`person:${dup}`])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_account_id: await accountOf(P().fahd!), detail: { family: group, into: P().khalid } });
    // A member is still never merged away.
    await verified(ctx, 'salman');
    expect((await http().post(`/api/persons/${P().salman}/same-as`).set('cookie', c).send({ personId: P().fahd })).body).toEqual({ error: 'registered' });
  });
});

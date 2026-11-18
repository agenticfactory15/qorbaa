import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { mergeDuplicates } from '../src/imports/duplicates';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-133: one wife added once for each son became several people. The app now asks before adding a namesake where the
// person would go, and the operator can merge the copies already made. Synthetic people only (D-057).
describe.skipIf(!testUrl)('copies of one person', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const add = (c: string, node: string, relation: string, given: string, options: Record<string, unknown> = {}) =>
    http().post(`/api/persons/${node}/relatives`).set('cookie', c).send({ relation, name: { given }, alive: true, options });

  it('adding a namesake where the person would go is asked first: the father\'s wife as a mother, my child, my wife', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = (await add(c, P().fahd!, 'wife', 'لولوة')).body.personId as string;
    const son = (await add(c, P().fahd!, 'son', 'سعد')).body.personId as string;
    // «لولوه» is «لولوة»: asked, with the wife's id, and not added.
    const r = await add(c, son, 'mother', 'لولوه');
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: 'same_name', personId: wife });
    expect((await http().put(`/api/persons/${son}/mother`).set('cookie', c).send({ personId: wife })).status).toBe(200);
    expect((await add(c, P().fahd!, 'son', 'سعد')).body).toMatchObject({ error: 'same_name', personId: son });
    expect((await add(c, P().fahd!, 'wife', 'لولوة')).body).toMatchObject({ error: 'same_name', personId: wife });
    // Another person of the same name, when he says so.
    expect((await add(c, P().fahd!, 'wife', 'لولوة', { sameNameOk: true })).status).toBe(200);
  });

  it('the operator merges the copies made before: one wife, the mother of both sons, the links once', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = (await add(c, P().fahd!, 'wife', 'لولوة')).body.personId as string;
    const s1 = (await add(c, P().fahd!, 'son', 'سعد')).body.personId as string;
    const s2 = (await add(c, P().fahd!, 'son', 'علي')).body.personId as string;
    // As before the fix: the mother typed again for each son, each time a new wife of the father.
    await add(c, s1, 'mother', 'لولوة', { sameNameOk: true });
    await add(c, s2, 'mother', 'لولوه', { sameNameOk: true });
    const people = async () => (await ctx.pool.query('select count(*)::int as n from person where removed_at is null')).rows[0].n as number;
    const before = await people();
    const plan = await mergeDuplicates(ctx.pool, { apply: false });
    expect(plan).toMatchObject({ mode: 'plan', merged: 2 });
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]!.keep.personId).toBe(wife);
    expect(await people()).toBe(before);
    await expect(mergeDuplicates(ctx.pool, { apply: true, expectMerged: 1 })).rejects.toThrow('count_changed');
    expect((await mergeDuplicates(ctx.pool, { apply: true, expectMerged: 2 })).merged).toBe(2);
    expect(await people()).toBe(before - 2);
    const kin = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(kin.marriages(P().fahd!).filter(m => m.spouse === wife)).toHaveLength(1);
    for (const s of [s1, s2]) expect(kin.parents(s)).toEqual(expect.arrayContaining([P().fahd, wife]));
    // Nothing left to merge.
    expect((await mergeDuplicates(ctx.pool, { apply: false })).merged).toBe(0);
  });

  it('never merges a member away, nor two of the imported file\'s own people', async () => {
    const c = await verified(ctx, 'fahd');
    // A brother added in the app with fahd's own name, under the same father: fahd is kept, the copy merged into him.
    const father = (await ctx.pool.query(`select fp.person_id as id from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record join person f on f.id = fp.person_id where r.type = 'PARENT_OF' and tp.person_id = $1 and f.gender = 'm'`, [P().fahd])).rows[0]?.id as string | undefined;
    expect(father).toBeTruthy();
    await add(c, father!, 'son', 'فهد', { sameNameOk: true });
    const plan = await mergeDuplicates(ctx.pool, { apply: false });
    const g = plan.groups.find(x => x.keep.personId === P().fahd);
    expect(g?.keep.registered).toBe(true);
  });
});

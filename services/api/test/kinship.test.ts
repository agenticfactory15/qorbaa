import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { tx } from '../src/db/db';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// Kinship in the API (ADR-0013, D-045, DATA-MODEL §3.5): component ids and graph versions change in the same
// transaction as the edge, so the cached engine is never stale.
describe.skipIf(!testUrl)('kinship service', () => {
  const ctx = {} as Ctx;
  let kin: KinshipService;
  beforeAll(async () => { Object.assign(ctx, await startApp()); kin = ctx.app.get(KinshipService); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const P = () => ctx.demo.persons;

  it('the demo family is one component; titles come from the engine', async () => {
    expect(await kin.connected(P().fahd!, P().salman!)).toBe(true);
    const e = (await kin.engineFor(P().fahd!))!;
    expect(e.title(P().fahd!, P().khalid!)).toBe('ابن عمك');
    expect(e.title(P().fahd!, P().founder!)).toBe('جدك لأبيك');
    expect(e.path(P().fahd!, P().salman!).map(s => s.title)).toEqual(['أبوك', 'جدك لأبيك', 'عمك', 'ابن عمك', 'قريبك من الدرجة ٥']);
  });

  it('a new unlinked person is not a verified relative; linking him makes him one and drops the cached engine', async () => {
    const before = (await kin.engineFor(P().fahd!))!;
    const c1 = (await kin.componentOf(P().fahd!)).component;
    const { personId, recordId } = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect(await kin.connected(P().fahd!, personId)).toBe(false);
    const fahdRec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
    await tx(ctx.pool, async c => { await addRelation(c, 'PARENT_OF', fahdRec, recordId, 'confirmed', null, await changeSet(c, null, 'test', {})); });
    expect(await kin.connected(P().fahd!, personId)).toBe(true);
    const c2 = (await kin.componentOf(P().fahd!)).component;
    expect(c2).not.toBe(c1); // a new component id: every cache keyed on the old one is dropped
    expect((await kin.componentOf(personId)).component).toBe(c2);
    const after = (await kin.engineFor(P().fahd!))!;
    expect(after).not.toBe(before);
    expect(after.title(P().fahd!, personId)).toBe('ابنك');
  });

  it('unconfirmed and disputed links never connect (D-045)', async () => {
    const fahdRec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
    for (const status of ['unconfirmed', 'disputed'] as const) {
      const { personId, recordId } = await createPerson(ctx.pool, { name: { given: 'س' }, gender: 'm', life: 'alive', createdBy: null });
      await tx(ctx.pool, async c => { await addRelation(c, 'PARENT_OF', fahdRec, recordId, status, null, null); });
      expect(await kin.connected(P().fahd!, personId)).toBe(false);
    }
  });

  it('removing an edge splits the family', async () => {
    const r = await ctx.pool.query(
      `select r.id from relation r join person_record t on t.id = r.to_record where t.person_id = $1 and r.type = 'PARENT_OF'`, [P().khalid]);
    const { refreshComponents, relationPersons } = await import('../src/kinship/graph');
    await tx(ctx.pool, async c => {
      const ends = await relationPersons(c, r.rows[0].id);
      await c.query('delete from relation where id = $1', [r.rows[0].id]);
      await refreshComponents(c, ends);
    });
    expect(await kin.connected(P().fahd!, P().khalid!)).toBe(false);
    expect(await kin.connected(P().khalid!, P().salman!)).toBe(true);
  });
});

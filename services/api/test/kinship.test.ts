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
    const v1 = (await kin.componentOf(P().fahd!)).version;
    const c1 = (await kin.componentOf(P().fahd!)).component;
    const { personId, recordId } = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect(await kin.connected(P().fahd!, personId)).toBe(false);
    const fahdRec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
    await tx(ctx.pool, async c => { await addRelation(c, 'PARENT_OF', fahdRec, recordId, 'confirmed', null, await changeSet(c, null, 'test', {})); });
    expect(await kin.connected(P().fahd!, personId)).toBe(true);
    const c2 = (await kin.componentOf(P().fahd!)).component;
    expect(c2).toBe(c1); // stable: the family keeps its id when it grows
    expect((await kin.componentOf(personId)).component).toBe(c2);
    expect(Number((await kin.componentOf(P().fahd!)).version)).toBeGreaterThan(Number(v1)); // the version moves: caches drop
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

  it('a family keeps its id: news survives adding a son; a merge re-points posts to the surviving family (security review #4)', async () => {
    const { verified } = await import('./helpers');
    const c = await verified(ctx, 'fahd');
    await ctx.http().post('/api/posts').set('cookie', c).send({ kind: 'text', body: 'خبر قبل الإضافة' });
    await ctx.http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'مازن' } });
    expect((await ctx.http().get('/api/feed').set('cookie', c)).body).toHaveLength(1);
    // a separate family with its own post, then linked by a confirmed relation: its post now belongs to the merged family
    const z = await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null });
    const zc = (await kin.componentOf(z.personId)).component;
    await ctx.pool.query(`insert into post (author_account_id, author_person_id, component_id, kind, body, published_at) select account_id, id, $2, 'text', 'خبر بعيد', now() from person where id = $1`, [P().fahd, zc]);
    const fahdRec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
    await tx(ctx.pool, async t => { await addRelation(t, 'SPOUSE_OF', fahdRec, z.recordId, 'confirmed', null, null); });
    const merged = (await kin.componentOf(P().fahd!)).component;
    expect((await ctx.pool.query('select count(*)::int as n from post where component_id = $1', [merged])).rows[0].n).toBe(2);
    expect((await ctx.pool.query('select count(*)::int as n from kin_graph where component_id = $1', [zc])).rows[0].n).toBe(0);
  });
});

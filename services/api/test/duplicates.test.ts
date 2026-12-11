import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { detachParent, inspectPeople, mergeDuplicates, mergeOne, unmerge } from '../src/imports/duplicates';
import { addRelation, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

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
    addRelative(http(), c, `/api/persons/${node}/relatives`, { relation, name: { given }, alive: true, options });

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
    expect(g?.keep.source).toBe('مسجّل');
  });

  it('the owner\'s case: a copied couple (a copy of the husband married to a copy of the wife, with a son) joins the real couple', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = (await add(c, P().fahd!, 'wife', 'لولوة')).body.personId as string;
    await add(c, P().fahd!, 'son', 'سعد', { sameNameOk: true });
    // As the app allowed before: «علي» added with a new father «فهد» (no father of his own) and a new mother «لولوه».
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id as string;
    const db = await ctx.pool.connect();
    let ali = '', copyF = '', copyW = '';
    try {
      const f = await createPerson(db, { name: { given: 'فهد' }, gender: 'm', life: 'alive', createdBy: acc });
      const w = await createPerson(db, { name: { given: 'لولوه' }, gender: 'f', life: 'alive', createdBy: acc });
      const a = await createPerson(db, { name: { given: 'علي' }, gender: 'm', life: 'alive', createdBy: acc });
      await addRelation(db, 'SPOUSE_OF', f.recordId, w.recordId, 'confirmed', acc, null);
      await addRelation(db, 'PARENT_OF', f.recordId, a.recordId, 'confirmed', acc, null);
      await addRelation(db, 'PARENT_OF', w.recordId, a.recordId, 'confirmed', acc, null);
      [ali, copyF, copyW] = [a.personId, f.personId, w.personId];
    } finally { db.release(); }
    const plan = await mergeDuplicates(ctx.pool, { apply: false });
    expect(plan.merged).toBe(2);
    expect(plan.groups.map(g => [g.keep.personId, g.copies.map(x => x.personId)]).sort()).toEqual([[P().fahd, [copyF]], [wife, [copyW]]].sort());
    await mergeDuplicates(ctx.pool, { apply: true, expectMerged: 2 });
    const kin = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(kin.parents(ali)).toEqual(expect.arrayContaining([P().fahd, wife]));
    expect(kin.children(P().fahd!)).toContain(ali);
  });

  it('a namesake that could be two different people is not merged, but listed; «merge» joins the one chosen', async () => {
    const c = await verified(ctx, 'fahd');
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id as string;
    // Two «سعد» of the family who are two people (one fahd's son, one his brother), and a third «سعد» added alone.
    const son = (await add(c, P().fahd!, 'son', 'سعد', { sameNameOk: true })).body.personId as string;
    const db = await ctx.pool.connect();
    let lone = '';
    try { lone = (await createPerson(db, { name: { given: 'سعد' }, gender: 'm', life: 'alive', createdBy: acc })).personId; await addRelation(db, 'PARENT_OF', (await db.query('select id from person_record where person_id = $1', [son])).rows[0].id, (await db.query('select id from person_record where person_id = $1', [lone])).rows[0].id, 'confirmed', acc, null); } finally { db.release(); }
    // «سعد» the grandson is linked under «سعد» the son: a father and son of one name are never merged.
    const plan = await mergeDuplicates(ctx.pool, { apply: false });
    expect(plan.groups.flatMap(g => g.copies.map(x => x.personId))).not.toContain(lone);
    await expect(mergeOne(ctx.pool, lone.slice(0, 8), son.slice(0, 8))).rejects.toThrow('parent_and_child');
    await expect(mergeOne(ctx.pool, P().fahd!.slice(0, 8), son.slice(0, 8))).rejects.toThrow('copy_is_member');
  });

  it('D-146: a grandfather is never merged into his namesake great-grandson; a wrong merge is undone; a wrong father removed', async () => {
    const c = await verified(ctx, 'fahd');
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id as string;
    // fahd's brother «دخيل» (added in the app) and, three generations up, a great-grandfather «دخيل».
    const father = (await ctx.pool.query(`select fp.person_id as id from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record join person f on f.id = fp.person_id where r.type = 'PARENT_OF' and tp.person_id = $1 and f.gender = 'm'`, [P().fahd])).rows[0].id as string;
    const brother = (await add(c, father, 'son', 'دخيل', { sameNameOk: true })).body.personId as string;
    let top = father;
    for (let i = 0; i < 3; i++) {
      const up = (await ctx.pool.query(`select fp.person_id as id from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record join person f on f.id = fp.person_id where r.type = 'PARENT_OF' and tp.person_id = $1 and f.gender = 'm'`, [top])).rows[0]?.id as string | undefined;
      if (!up) break; top = up;
    }
    const db = await ctx.pool.connect();
    let great = '';
    try {
      const g = await createPerson(db, { name: { given: 'دخيل' }, gender: 'm', life: 'deceased', createdBy: acc });
      const topRec = (await db.query('select id from person_record where person_id = $1', [top])).rows[0].id;
      await addRelation(db, 'PARENT_OF', g.recordId, topRec, 'confirmed', acc, null);
      great = g.personId;
    } finally { db.release(); }
    await expect(mergeOne(ctx.pool, great.slice(0, 8), brother.slice(0, 8))).rejects.toThrow('ancestor_and_descendant');
    expect((await mergeDuplicates(ctx.pool, { apply: false })).groups.flatMap(g => [g.keep.personId, ...g.copies.map(x => x.personId)])).not.toContain(great);
    // As it happened before the guard: the great-grandfather merged into the brother.
    const db2 = await ctx.pool.connect();
    try {
      await db2.query('begin');
      const recs = (await db2.query('select id from person_record where person_id = $1', [great])).rows;
      for (const r of recs) await db2.query(`insert into identity_link (record_id, from_person_id, to_person_id, reason, state, applied_at) values ($1, $2, $3, 'شخص مكرر', 'applied', now())`, [r.id, great, brother]);
      await db2.query('update person_record set person_id = $2 where person_id = $1', [great, brother]);
      await db2.query('update person set removed_at = now() where id = $1', [great]);
      await db2.query('commit');
    } finally { db2.release(); }
    const seen = await inspectPeople(ctx.pool, 'دخيل');
    const b = seen.find(x => x.personId === brother)!;
    expect(b.merges.map(m => m.copy)).toEqual([great.slice(0, 8)]);
    expect(b.problem).toBe('هو جدّ نفسه');
    expect(await unmerge(ctx.pool, great.slice(0, 8))).toMatchObject({ copy: great.slice(0, 8), keep: brother.slice(0, 8), records: 1 });
    const after = await inspectPeople(ctx.pool, 'دخيل');
    expect(after.find(x => x.personId === brother)!.problem).toBeNull();
    expect(after.find(x => x.personId === great)).toMatchObject({ removed: false });
    // A wrong father link, removed by the operator.
    const db3 = await ctx.pool.connect();
    try { await addRelation(db3, 'PARENT_OF', (await db3.query('select id from person_record where person_id = $1', [great])).rows[0].id, (await db3.query('select id from person_record where person_id = $1', [brother])).rows[0].id, 'confirmed', acc, null); } finally { db3.release(); }
    expect((await inspectPeople(ctx.pool, brother.slice(0, 8)))[0]!.problem).toBe('له أكثر من أب');
    expect(await detachParent(ctx.pool, brother.slice(0, 8), great.slice(0, 8))).toEqual({ removed: 1 });
    expect((await inspectPeople(ctx.pool, brother.slice(0, 8)))[0]!.fathers).toHaveLength(1);
  });
});

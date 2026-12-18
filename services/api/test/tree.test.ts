import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx, addKin } from './helpers';

// Tree focus view and search (FR-012, D-068, D-046, NFR-020). Demo family: إبراهيم → سعد (†), عبدالله; سعد → خالد → سلمان;
// عبدالله → فهد, نورة.
describe.skipIf(!testUrl)('tree focus view (FR-012)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const P = () => ctx.demo.persons;
  const http = () => ctx.http();

  it('D-126 «الجدد»: relatives joined or added in the last two weeks, newest first, nasab and relation only', async () => {
    const c = await verified(ctx, 'fahd');
    await ctx.pool.query(`update person set created_at = now() - interval '60 days'`);
    await ctx.pool.query(`update account set created_at = now() - interval '60 days' where id <> (select account_id from person where id = $1)`, [P().fahd]);
    await ctx.pool.query(`update person set created_at = now() - interval '2 days' where id = $1`, [P().salman]);
    const list = (await http().get('/api/tree/recent').set('cookie', c)).body;
    expect(list.map((x: { name: string; title: string; nasab: string; joined: boolean }) => [x.name, x.title, x.nasab, x.joined])).toEqual([['سلمان', 'حفيد عمك', 'سلمان بن خالد بن سعد', false]]);
    expect(JSON.stringify(list)).not.toMatch(/phone|city/);
  });

  it('needs a session', async () => {
    expect((await http().get('/api/tree/focus/me')).status).toBe(401);
  });

  it('shows the viewer: nasab, grandfather, the father among his brothers, siblings and titles', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().get('/api/tree/focus/me').set('cookie', c);
    expect(r.status).toBe(200);
    const v = r.body;
    expect(v.me).toBe(P().fahd);
    expect(v.person).toMatchObject({ id: P().fahd, name: 'فهد', title: 'أنت', registered: true, family: 'الاصطناعي', counts: { sons: 0, daughters: 0, descendants: 0 } });
    expect(v.person.nasab.map((n: { name: string }) => n.name)).toEqual(['فهد', 'عبدالله', 'إبراهيم']);
    expect(v.grandfather).toMatchObject({ name: 'إبراهيم', title: 'جدك لأبيك', alive: false });
    expect(v.fatherId).toBe(P().abdullah);
    expect(v.fatherGeneration.map((n: { name: string; title: string }) => [n.name, n.title])).toEqual([['سعد', 'عمك'], ['عبدالله', 'أبوك']]);
    expect(v.siblings.map((n: { name: string; title: string }) => [n.name, n.title])).toEqual([['فهد', 'أنت'], ['نورة', 'أختك']]);
    expect(JSON.stringify(v)).not.toMatch(/phone|city|\+966/); // lineage data only
  });

  it('links the family page and, once linked, the tribe page (owner’s review)', async () => {
    const c = await verified(ctx, 'fahd');
    const fam = (await ctx.pool.query(`select g.id from kin_group g where g.kind = 'family' and g.name = 'الاصطناعي'`)).rows[0].id;
    expect((await http().get('/api/tree/focus/me').set('cookie', c)).body.person).toMatchObject({ familyId: fam, tribe: null });
    const tribe = (await ctx.pool.query(`insert into kin_group (kind, name) values ('tribe', 'بني المثال') returning id`)).rows[0].id;
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [tribe, fam]);
    expect((await http().get(`/api/tree/focus/${P().salman}`).set('cookie', c)).body.person).toMatchObject({ familyId: fam, tribe: { id: tribe, name: 'بني المثال' } });
  });

  it('focus on a cousin: the path in names and his children', async () => {
    const c = await verified(ctx, 'fahd');
    const v = (await http().get(`/api/tree/focus/${P().khalid}`).set('cookie', c)).body;
    expect(v.person.title).toBe('ابن عمك');
    expect(v.person.commonAncestor).toBeNull();
    expect(v.person.path.map((s: { name: string; title: string }) => `${s.title} ${s.name}`)).toEqual(['أبوك عبدالله', 'جدك لأبيك إبراهيم', 'عمك سعد', 'ابن عمك خالد']);
    expect(v.children.map((n: { name: string }) => n.name)).toEqual(['سلمان']);
    expect(v.person.counts).toEqual({ sons: 1, daughters: 0, descendants: 1 });
  });

  it('returns a laterally shared fifth ancestor and applies the tree-name audience to her identity', async () => {
    const cookie = await verified(ctx, 'fahd');
    const add = (given: string, gender: 'm' | 'f' = 'm') => createPerson(ctx.pool, { name: { given }, gender, life: 'alive', createdBy: null });
    const link = (from: string, to: string) => addRelation(ctx.pool, 'PARENT_OF', from, to, 'confirmed', null, null);
    const founder = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().founder])).rows[0]!;
    const ancestor = await add('هند', 'f');
    const fourth = await add('زيد');
    const third = await add('عمرو');
    const otherBranch = await add('مثال');
    await link(ancestor.recordId, fourth.recordId);
    await link(fourth.recordId, third.recordId);
    await link(third.recordId, founder.id);
    await link(ancestor.recordId, otherBranch.recordId);
    const focus = () => http().get(`/api/tree/focus/${otherBranch.personId}`).set('cookie', cookie).expect(200);
    expect((await focus()).body.person.commonAncestor).toEqual({
      gender: 'f', generations: 5, person: { id: ancestor.personId, name: 'هند' },
    });
    await ctx.pool.query(`insert into privacy_setting (person_id, presence_audience) values ($1, 'close')
      on conflict (person_id) do update set presence_audience = excluded.presence_audience`, [ancestor.personId]);
    const masked = (await focus()).body.person;
    expect(masked.commonAncestor).toEqual({ gender: 'f', generations: 5, person: null });
    expect(masked.path.find((step: { id: string }) => step.id === ancestor.personId)?.name).toBe('كريمة');
  });

  it('shows his mother and wife added during profile completion, with their families', async () => {
    const c = await verified(ctx, 'fahd');
    await addKin(http(), c, { kind: 'mother', name: { given: 'هيا', family: 'المثالي' }, alive: true });
    await addKin(http(), c, { kind: 'spouse', name: { given: 'ريم', family: 'النموذجي' } });
    const v = (await http().get('/api/tree/focus/me').set('cookie', c)).body;
    expect(v.person.mother).toMatchObject({ name: 'هيا', title: 'أمك', family: 'المثالي' });
    expect(v.person.spouses).toMatchObject([{ name: 'ريم', title: 'زوجتك', family: 'النموذجي' }]);
  });

  it('a person outside his verified family is not found, and nothing reveals that he exists', async () => {
    const c = await verified(ctx, 'fahd');
    const stranger = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    const r = await http().get(`/api/tree/focus/${stranger.personId}`).set('cookie', c);
    expect(r.status).toBe(404);
    expect((await http().get(`/api/tree/focus/00000000-0000-0000-0000-000000000000`).set('cookie', c)).status).toBe(404);
    expect((await http().get(`/api/tree/focus/x' or 1=1`).set('cookie', c)).status).toBe(404);
    expect((await http().get('/api/tree/search?q=غريب').set('cookie', c)).body).toEqual([]);
  });

  it('search: normalised names, «فلان بن فلان» or «فلان فلان», closest first, with nasab and title', async () => {
    const c = await verified(ctx, 'fahd');
    const hits = (await http().get(`/api/tree/search?q=${encodeURIComponent('خالد')}`).set('cookie', c)).body;
    expect(hits).toMatchObject([{ name: 'خالد', title: 'ابن عمك', nasab: 'خالد بن سعد بن إبراهيم', family: 'الاصطناعي', degree: 4 }]);
    const ab = (await http().get(`/api/tree/search?q=${encodeURIComponent('عبد اللّه')}`).set('cookie', c)).body;
    expect(ab.map((h: { name: string }) => h.name)).toEqual(['عبدالله']);
    const nar = (await http().get(`/api/tree/search?q=${encodeURIComponent('سلمان بن خالد')}`).set('cookie', c)).body;
    expect(nar.map((h: { name: string }) => h.name)).toEqual(['سلمان']);
    expect((await http().get(`/api/tree/search?q=${encodeURIComponent('سلمان بن فهد')}`).set('cookie', c)).body).toEqual([]);
    // Owner, 2026-12-17: «بن» is optional; the names are compared in order (name, father, grandfather...) or end with the family.
    const names = async (q: string) => (await http().get(`/api/tree/search?q=${encodeURIComponent(q)}`).set('cookie', c)).body.map((h: { name: string }) => h.name);
    expect(await names('سلمان خالد')).toEqual(['سلمان']);
    expect(await names('سلمان خالد سعد إبراهيم')).toEqual(['سلمان']);
    expect(await names('سلمان ابن خالد بن سعد')).toEqual(['سلمان']);
    expect(await names('سل خا')).toEqual(['سلمان']);
    expect(await names('خالد سعد الاصطناعي')).toEqual(['خالد']);
    expect(await names('سلمان فهد')).toEqual([]);
    expect(await names('سلمان سعد')).toEqual([]);
    expect(await names('بن')).toEqual([]);
    expect((await http().get(`/api/tree/search?q=${encodeURIComponent('%')}`).set('cookie', c)).body).toEqual([]);
  });
});

describe.skipIf(!testUrl)('branch window for larger screens (FR-012)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('from the ancestor four fathers up, descendants through sons, generations in order; strangers 404', async () => {
    const c = await verified(ctx, 'fahd');
    const r = (await ctx.http().get('/api/tree/branch/me').set('cookie', c)).body;
    expect(r.top).toBe(ctx.demo.persons.founder);
    expect(r.nodes.map((n: { name: string; depth: number }) => `${n.depth}:${n.name}`)).toEqual(['0:إبراهيم', '1:سعد', '1:عبدالله', '2:خالد', '2:فهد', '2:نورة', '3:سلمان']);
    expect(r.nodes.find((n: { name: string }) => n.name === 'سلمان').parent).toBe(ctx.demo.persons.khalid);
    expect(JSON.stringify(r)).not.toMatch(/phone|city/);
    const stranger = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect((await ctx.http().get(`/api/tree/branch/${stranger.personId}`).set('cookie', c)).status).toBe(404);
  });
});

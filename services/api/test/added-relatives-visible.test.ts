import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { addRelative, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-306, owner reports of 2026-12-17 (synthetic data only, D-057):
// «عند اضافة ابناء للبنت ثم اضافة الزوج من نفس العائلة لم اعد ارى الابناء الذين اضفتهم»;
// «اسماء تضاف لكن لا تعرض مطلقا… واذا اردت اضافة اسم بنفس الاسم يقول انه موجود»;
// «لا يظهر حتى عندما ابحث عنه في صفحة المشرف العام»; «ظاهر في كل الاحوال لاني انا من اضافه».
describe.skipIf(!testUrl)('people a member added stay where he can find them (D-306)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const accOf = async (k: string) => (await ctx.pool.query('select account_id from person where id = $1', [P()[k]])).rows[0].account_id as string;
  const familyOf = async (id: string) => (await ctx.pool.query("select group_id from membership where person_id = $1 and basis = 'lineage'", [id])).rows[0]?.group_id as string;
  const add = (c: string, target: string, body: Record<string, unknown>) => addRelative(http(), c, `/api/persons/${target}/relatives`, body);
  async function makeAdmin(cookie: string, key: string) {
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf(key)]);
    await http().post('/api/auth/password').set('cookie', cookie).send({ email: `${key}-admin@example.test`, password: 'admin password' });
    await http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' });
  }
  const refresh = () => ctx.pool.connect().then(async c => { try { await refreshAll(c); } finally { c.release(); } });

  /** His steps: a daughter, two children under her, then her husband from the same family with the children ticked. */
  async function daughterWithChildren(c: string) {
    const hind = (await add(c, P().fahd!, { relation: 'daughter', name: { given: 'هند' }, alive: true, options: { match: 'search' } }).expect(200)).body.personId as string;
    const ziyad = (await add(c, hind, { relation: 'son', name: { given: 'زياد' }, alive: true, options: { match: 'search' } }).expect(200)).body.personId as string;
    const lama = (await add(c, hind, { relation: 'daughter', name: { given: 'لمى' }, alive: true, options: { match: 'search' } }).expect(200)).body.personId as string;
    return { hind, ziyad, lama };
  }
  async function expectFound(c: string, family: string, kids: { hind: string; ziyad: string; lama: string }) {
    const card = (await http().get(`/api/tree/focus/${kids.hind}`).set('cookie', c).expect(200)).body;
    expect(card.children.map((k: { id: string }) => k.id).sort()).toEqual([kids.ziyad, kids.lama].sort());
    await http().get(`/api/tree/focus/${kids.ziyad}`).set('cookie', c).expect(200);
    const search = (await http().get('/api/tree/search').query({ q: 'زياد' }).set('cookie', c).expect(200)).body;
    expect(search.map((r: { id: string }) => r.id)).toContain(kids.ziyad);
    const admin = (await http().get(`/api/admin/families/${family}/people`).query({ q: 'زياد' }).set('cookie', c).expect(200)).body;
    expect(admin.map((r: { id: string }) => r.id)).toContain(kids.ziyad);
    // Adding him again shows him (same_name with his id), never a bare refusal.
    const again = await add(c, kids.hind, { relation: 'son', name: { given: 'زياد' }, alive: true, options: { match: 'search' } });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'same_name', personId: kids.ziyad });
  }

  it('a new husband from the same family: her children stay on her card, in search and in the admin search', async () => {
    const c = await verified(ctx, 'fahd');
    await makeAdmin(c, 'fahd');
    const family = await familyOf(P().fahd!);
    const kids = await daughterWithChildren(c);
    await expectFound(c, family, kids);
    await add(c, kids.hind, { relation: 'husband', name: { given: 'ماجد', family: ctx.demo.family }, alive: true,
      options: { match: 'search', familyId: family, children: [kids.ziyad, kids.lama] } }).expect(200);
    await expectFound(c, family, kids);
  });

  it('a husband already recorded in the same family, in a tree not joined to this one: the same', async () => {
    const c = await verified(ctx, 'fahd');
    await makeAdmin(c, 'fahd');
    const family = await familyOf(P().fahd!);
    const make = (given: string) => createPerson(ctx.pool, { name: { given, family: ctx.demo.family }, gender: 'm', life: 'alive', createdBy: null, groupId: family });
    const zaid = await make('زيد'), majid = await make('ماجد');
    await addRelation(ctx.pool, 'PARENT_OF', zaid.recordId, majid.recordId, 'confirmed', null, null);
    await refresh();
    const kids = await daughterWithChildren(c);
    const body = { relation: 'husband', name: { given: 'ماجد', father: 'زيد', family: ctx.demo.family }, alive: true,
      options: { match: 'link', familyId: family, children: [kids.ziyad, kids.lama] } };
    const linked = await add(c, kids.hind, body);
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    await expectFound(c, family, kids);
  });

  it('a child of a woman of the family who follows another family is still in the family member’s view', async () => {
    const salman = await verified(ctx, 'salman', 'خالد');
    const fahd = await verified(ctx, 'fahd');
    const { hind } = await daughterWithChildren(fahd);
    // Her son follows his father's family (another family); nobody in this tree added him.
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'عائلة أخرى') returning id")).rows[0].id as string;
    const son = await createPerson(ctx.pool, { name: { given: 'عمر', family: 'عائلة أخرى' }, gender: 'm', life: 'alive', createdBy: null, groupId: other });
    const hindRecord = (await ctx.pool.query('select id from person_record where person_id = $1', [hind])).rows[0].id as string;
    await addRelation(ctx.pool, 'PARENT_OF', hindRecord, son.recordId, 'confirmed', null, null);
    await refresh();
    // Salman (same family, far from Hind) sees Hind's son: his mother is of Salman's family.
    await http().get(`/api/tree/focus/${son.personId}`).set('cookie', salman).expect(200);
  });

  it('whoever added a person sees him, however far: in his own tree and across trees (a woman still by D-101)', async () => {
    const salman = await verified(ctx, 'salman', 'خالد');
    const fahd = await verified(ctx, 'fahd');
    const salmanAccount = await accOf('salman');
    // A son of Fahd that Salman recorded, kept in another family: six steps from Salman, out of his view before D-306.
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'عائلة أخرى') returning id")).rows[0].id as string;
    const mine = await createPerson(ctx.pool, { name: { given: 'يزيد', family: 'عائلة أخرى' }, gender: 'm', life: 'alive', createdBy: salmanAccount, groupId: other });
    const notMine = await createPerson(ctx.pool, { name: { given: 'يوسف', family: 'عائلة أخرى' }, gender: 'm', life: 'alive', createdBy: null, groupId: other });
    const fahdRecord = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id as string;
    await addRelation(ctx.pool, 'PARENT_OF', fahdRecord, mine.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', fahdRecord, notMine.recordId, 'confirmed', null, null);
    await refresh();
    await http().get(`/api/tree/focus/${mine.personId}`).set('cookie', salman).expect(200);
    await http().get(`/api/tree/focus/${notMine.personId}`).set('cookie', salman).expect(404);

    // Across trees: Fahd links Salman's wife, recorded in her own family's tree. Salman is five steps from Fahd.
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','المثال') returning id");
    const herFather = await createPerson(ctx.pool, { name: { given: 'زيد', family: 'المثال' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    const wife = await createPerson(ctx.pool, { name: { given: 'ريم', family: 'المثال' }, gender: 'f', life: 'alive', createdBy: null, groupId: g!.id });
    await addRelation(ctx.pool, 'PARENT_OF', herFather.recordId, wife.recordId, 'confirmed', null, null);
    const fahdAccount = await accOf('fahd');
    const cs = await changeSet(ctx.pool, fahdAccount, 'relative.add_wife', { matched: wife.personId, limited: true });
    const salmanRecord = (await ctx.pool.query('select id from person_record where person_id = $1', [P().salman])).rows[0].id as string;
    await addRelation(ctx.pool, 'SPOUSE_OF', salmanRecord, wife.recordId, 'confirmed', fahdAccount, cs, true);
    await refresh();
    const linked = (await http().get('/api/persons/limited-relatives').set('cookie', fahd).expect(200)).body;
    // He sees that she is there and opens her card; her name follows D-101 (not his mahram: «كريمة»).
    expect(linked.relatives).toContainEqual(expect.objectContaining({ id: wife.personId, name: 'كريمة' }));
    expect(linked.relatives.map((r: { id: string }) => r.id)).not.toContain(herFather.personId);
    await http().get(`/api/tree/family-focus/${wife.personId}`).set('cookie', fahd).expect(200);

    // The admin search of Salman's family finds her too, marked with her own family, where she is managed.
    await makeAdmin(fahd, 'fahd');
    const family = await familyOf(P().fahd!);
    const found = (await http().get(`/api/admin/families/${family}/people`).query({ q: 'ريم' }).set('cookie', fahd).expect(200)).body;
    expect(found).toContainEqual(expect.objectContaining({ id: wife.personId, outside: true, elsewhere: true, family: 'المثال' }));
    await http().get(`/api/admin/families/${family}/people/${wife.personId}`).set('cookie', fahd).expect(404);
  });
  // D-307, owner 2026-12-18: «اسماء اضفتهم ولا يتصلون بعائلة واحتاج ان اضغط على تفاصيلهم لاعرفهم… واحتاج زر لاجراء تعديل عليهم».
  it('his own entries outside his tree: told apart by nasab, family and link, and corrected from «جودة البيانات» (D-307)', async () => {
    const fahd = await verified(ctx, 'fahd');
    const mine = await accOf('fahd');
    const rec = async (id: string) => (await ctx.pool.query('select id from person_record where person_id = $1 limit 1', [id])).rows[0].id as string;
    const zaid = await createPerson(ctx.pool, { name: { given: 'زيد', family: 'الغريب' }, gender: 'm', life: 'alive', createdBy: mine });
    const majid = await createPerson(ctx.pool, { name: { given: 'ماجد', father: 'زيد', grandfather: 'سعد', family: 'الغريب' }, gender: 'm', life: 'alive', createdBy: mine });
    await addRelation(ctx.pool, 'PARENT_OF', zaid.recordId, majid.recordId, 'confirmed', mine, null);
    await addRelation(ctx.pool, 'SPOUSE_OF', majid.recordId, await rec(P().noura!), 'confirmed', mine, null, true); // a limited link: still apart
    // A father someone else entered is never named.
    const other = await createPerson(ctx.pool, { name: { given: 'مستتر', family: 'الغريب' }, gender: 'm', life: 'alive', createdBy: null });
    const raed = await createPerson(ctx.pool, { name: { given: 'رائد', family: 'الغريب' }, gender: 'm', life: 'alive', createdBy: mine });
    await addRelation(ctx.pool, 'PARENT_OF', other.recordId, raed.recordId, 'confirmed', null, null);
    await refresh();
    const q = (await http().get('/api/tree/quality').set('cookie', fahd).expect(200)).body;
    const row = (id: string) => q.issues.find((x: { code: string; personId: string }) => x.code === 'not_connected' && x.personId === id);
    expect(row(majid.personId)).toMatchObject({ nasab: 'ماجد بن زيد بن سعد', detail: 'زوج نورة بنت عبدالله · عائلة الغريب', fix: null, href: null, edit: true, gender: 'm' });
    expect(row(zaid.personId)).toMatchObject({ nasab: 'زيد', edit: true });
    expect(row(raed.personId)).toMatchObject({ nasab: 'رائد', detail: 'عائلة الغريب', edit: true });
    expect(row(other.personId)).toBeUndefined();
    expect(JSON.stringify(q)).not.toContain('مستتر');
    // «عدّل»: his own entry's facts open and save; nothing else opens (an entry not his, another member).
    const facts = (await http().get(`/api/persons/${majid.personId}/facts`).set('cookie', fahd).expect(200)).body;
    expect(facts).toMatchObject({ can: 'all', names: { given: 'ماجد' } });
    expect(facts).not.toHaveProperty('familyConnection');
    expect(facts).not.toHaveProperty('familyLeave');
    await http().put(`/api/persons/${majid.personId}/facts`).set('cookie', fahd).send({ life: 'alive', birth: { calendar: 'greg', year: 1980 } }).expect(200);
    expect((await ctx.pool.query('select birth_year from person where id = $1', [majid.personId])).rows[0].birth_year).toBe(1980);
    await http().get(`/api/persons/${other.personId}/facts`).set('cookie', fahd).expect(404);
    const salman = await verified(ctx, 'salman');
    await http().get(`/api/persons/${majid.personId}/facts`).set('cookie', salman).expect(404);
    await http().put(`/api/persons/${majid.personId}/facts`).set('cookie', salman).send({ life: 'deceased' }).expect(404);
  });
});

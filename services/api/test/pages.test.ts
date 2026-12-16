import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seal } from '../src/relatives/notes.crypto';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Relationship memory (FR-040, D-032, NFR-022), وفاء (FR-098), elders (FR-051), lineage card (FR-024, D-030), family page (FR-020).
describe.skipIf(!testUrl)('relatives pages', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('private notes: only the author reads them; the database holds only ciphertext', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await http().post(`/api/persons/${P().khalid}/notes`).set('cookie', cf).send({ text: 'يحب القهوة العربية، اسأله عن صحته', sensitive: true });
    expect((await http().get(`/api/persons/${P().khalid}/notes`).set('cookie', cf)).body).toEqual([expect.objectContaining({ text: 'يحب القهوة العربية، اسأله عن صحته', sensitive: true })]);
    expect((await http().get(`/api/persons/${P().khalid}/notes`).set('cookie', cn)).body).toEqual([]);
    const raw = await ctx.pool.query('select ciphertext::text as c from private_note');
    expect(raw.rows[0].c).not.toMatch(/القهوة/);
    expect(JSON.stringify((await ctx.pool.query('select * from private_note')).rows)).not.toMatch(/القهوة/);
    const id = (await http().get(`/api/persons/${P().khalid}/notes`).set('cookie', cf)).body[0].id;
    expect((await http().delete(`/api/notes/${id}`).set('cookie', cn)).status).toBe(404);
    expect((await http().delete(`/api/notes/${id}`).set('cookie', cf)).status).toBe(200);
    expect(seal('x').iv).toHaveLength(12);
  });

  it('وفاء: attributed memories; an objection hides the entry for others until reviewed', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    expect((await http().post(`/api/persons/${P().abdullah}/memories`).set('cookie', cf).send({ body: 'حي' })).body).toEqual({ error: 'not_deceased' });
    const r = await http().post(`/api/persons/${P().saad}/memories`).set('cookie', cf).send({ body: 'كان كريمًا يجمع العائلة كل جمعة' });
    const page = (await http().get(`/api/persons/${P().saad}/wafa`).set('cookie', cn)).body;
    expect(page).toMatchObject({ name: 'سعد', nasab: 'سعد بن إبراهيم', title: 'عمك' });
    expect(page.memories).toEqual([expect.objectContaining({ body: 'كان كريمًا يجمع العائلة كل جمعة', author: 'فهد', authorTitle: 'أخوك', state: 'published' })]);
    expect((await http().post(`/api/memories/${r.body.id}/objection`).set('cookie', cf).send({ reason: 'خطأ' })).status).toBe(403); // not his own
    expect((await http().post(`/api/memories/${r.body.id}/objection`).set('cookie', cn).send({ reason: 'لم يكن هذا عمي بل جدي' })).body).toEqual({ state: 'objected' });
    expect((await http().get(`/api/persons/${P().saad}/wafa`).set('cookie', cn)).body.memories).toEqual([]);
    expect((await http().get(`/api/persons/${P().saad}/wafa`).set('cookie', cf)).body.memories[0].state).toBe('objected'); // the author sees it is under review
  });

  it('elders: age only when the person shares his profile; 70/80/90 filters', async () => {
    const cn = await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    await http().put('/api/profile/birth').set('cookie', cn).send({ calendar: 'greg', year: 1940 });
    await http().put('/api/profile/city').set('cookie', cn).send({ city: 'جدة' });
    expect((await http().get('/api/elders').set('cookie', cf)).body).toEqual([{ personId: P().noura, name: 'نورة', title: 'أختك', age: new Date().getUTCFullYear() - 1940, city: 'جدة', gender: 'f' }]); // Lead, owner ruling 2026-12-15 (D-295 item 22): elders carry the gender for «ادعُها/صفحتها».
    expect((await http().get('/api/elders?min=90').set('cookie', cf)).body).toEqual([]);
    await http().put('/api/privacy').set('cookie', cn).send({ field: 'profile', audience: 'self' });
    expect((await http().get('/api/elders').set('cookie', cf)).body).toEqual([]);
  });

  it('lineage card: confirmed links only; an unconfirmed or disputed father link blocks sharing with the reason', async () => {
    const cf = await verified(ctx, 'fahd');
    const card = (await http().get(`/api/persons/${P().salman}/lineage-card`).set('cookie', cf)).body;
    expect(card).toMatchObject({ names: ['سلمان', 'خالد', 'سعد', 'إبراهيم'], text: 'سلمان بن خالد بن سعد بن إبراهيم آل الاصطناعي', shareable: true, blockedReason: null });
    await ctx.pool.query(`update relation set status = 'disputed' where to_record = (select id from person_record where person_id = $1) and type = 'PARENT_OF'`, [P().khalid]);
    const { refreshAll } = await import('../src/kinship/graph');
    await refreshAll(ctx.pool);
    const blocked = (await http().get(`/api/persons/${P().fahd}/lineage-card`).set('cookie', cf)).body;
    expect(blocked.shareable).toBe(true); // فهد's own line is untouched
    // سلمان's line now breaks at خالد: but سلمان is no longer a verified relative of فهد (the disputed link cut the family)
    expect((await http().get(`/api/persons/${P().salman}/lineage-card`).set('cookie', cf)).status).toBe(404);
  });

  it('a pending father link on the viewer himself blocks his own card', async () => {
    const cf = await verified(ctx, 'fahd');
    const rec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
    const other = (await ctx.pool.query('select id from person_record where person_id = $1', [P().khalid])).rows[0].id;
    await ctx.pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'unconfirmed')`, [other, rec]);
    const card = (await http().get(`/api/persons/${P().fahd}/lineage-card`).set('cookie', cf)).body;
    expect(card).toMatchObject({ shareable: false, blockedReason: 'في نسب فهد رابط لم يُؤكَّد بعد' });
  });

  it('owner’s report: the furthest ancestor is found up the fathers even where a father lacks the family membership', async () => {
    const cf = await verified(ctx, 'fahd');
    const g = (await http().get('/api/groups/mine').set('cookie', cf)).body.find((x: { kind: string }) => x.kind === 'family').id;
    // Both sons of إبراهيم lose the membership (as linked people did before the fix): the line must not be cut there.
    await ctx.pool.query('delete from membership where group_id = $1 and person_id = any($2::uuid[])', [g, [ctx.demo.persons.abdullah, ctx.demo.persons.saad]]);
    expect((await http().get(`/api/groups/${g}`).set('cookie', cf)).body).toMatchObject({ founder: { name: 'إبراهيم' }, generations: 4 });
  });

  it('D-118 §7: by generation and branch, each person once; link quality and incomplete records; nobody unconnected is guessed', async () => {
    const cf = await verified(ctx, 'fahd');
    const g = (await http().get('/api/groups/mine').set('cookie', cf)).body.find((x: { kind: string }) => x.kind === 'family').id;
    // A member whose fathers are unknown, life status unknown; and نورة's link to her father disputed.
    const x = (await ctx.pool.query(`insert into person (gender, life_status, component_id) select 'm', 'unknown', component_id from person where id = $1 returning id`, [P().fahd])).rows[0].id;
    await ctx.pool.query(`insert into person_name (person_id, given, family, search_key) values ($1, 'مجهول', 'x', 'مجهول')`, [x]);
    await ctx.pool.query(`insert into person_record (person_id, source) values ($1, 'user')`, [x]);
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [x, g]);
    await ctx.pool.query(`update relation set status = 'disputed' where to_record = (select id from person_record where person_id = $1)`, [P().noura]);
    const s = (await http().get(`/api/groups/${g}/stats`).set('cookie', cf)).body;
    expect(s.founder).toMatchObject({ name: 'إبراهيم' });
    expect(s.generations.map((r: { generation: number; total: number }) => [r.generation, r.total])).toEqual([[1, 1], [2, 2], [3, 3], [4, 1]]);
    expect(s.generations[2]).toMatchObject({ men: 2, women: 1, registered: 2 }); // خالد and فهد joined
    expect(s.apart).toMatchObject({ total: 1 });
    expect(s.branches.map((b: { name: string; total: number }) => [b.name, b.total])).toEqual([['سعد', 3], ['عبدالله', 3]]);
    expect(s.quality).toEqual({ members: 8, links: { confirmed: 5, unconfirmed: 0, disputed: 1 }, noFather: 1, unknownStatus: 1, noBirthYear: 8 });
    expect(s.definitions.branches).toContain('لا بالعدد');
    expect(JSON.stringify(s)).not.toContain('نورة'); // counts, not names
    // #85: the old numbers are unchanged, and first names are added (a woman's name only from three women).
    expect(s.firstNames.women).toEqual([]);
    expect(s.firstNames.counted).toBe(8);
  });

  it('#85: a person\'s descendants through his sons and daughters, each once; first names spelled alike counted together', async () => {
    const cf = await verified(ctx, 'fahd');
    const add = async (parent: string, relation: string, given: string, extra: Record<string, unknown> = {}) =>
      (await addRelative(http(), cf, `/api/persons/${parent}/relatives`, { relation, name: { given }, alive: true, options: { sameNameOk: true }, ...extra })).body.personId as string;
    // فهد's children: سعود and مريم; مريم's son «عبدالله»; سعود's son «عبد الله»; a grandson of both lines once.
    const s1 = await add(P().fahd!, 'son', 'سعود'), d1 = await add(P().fahd!, 'daughter', 'مريم');
    await add(d1, 'son', 'عبدالله'); await add(s1, 'son', 'عبدالله');
    const r = (await http().get(`/api/persons/${P().fahd}/descendants`).set('cookie', cf)).body;
    expect(r.total).toMatchObject({ total: 4, men: 3, women: 1 });
    expect(r.generations.map((g: { generation: number; total: number }) => [g.generation, g.total])).toEqual([[1, 2], [2, 2]]);
    expect(r.viaDaughters).toBe(1); // مريم's son
    expect(r.firstNames.men).toEqual([{ name: 'عبدالله', n: 2 }]);
    expect(JSON.stringify(r)).not.toContain('مريم'); // counts, not people
    // The family's own numbers (father line) do not change their definition.
    const g = (await http().get('/api/groups/mine').set('cookie', cf)).body.find((x: { kind: string }) => x.kind === 'family').id;
    const fs = (await http().get(`/api/groups/${g}/stats`).set('cookie', cf)).body;
    expect(fs.definitions.branches).toContain('عبر الآباء');
  });

  it('family page: computed statistics, founder, about text that needs a reason', async () => {
    const cf = await verified(ctx, 'fahd');
    const groups = (await http().get('/api/groups/mine').set('cookie', cf)).body;
    const g = groups.find((x: { kind: string }) => x.kind === 'family').id;
    const page = (await http().get(`/api/groups/${g}`).set('cookie', cf)).body;
    expect(page).toMatchObject({ name: 'الاصطناعي', stats: { total: 7, alive: 5, deceased: 2, men: 6, women: 1, registered: 2 }, generations: 4, founder: { name: 'إبراهيم' }, about: null });
    expect((await http().put(`/api/groups/${g}/about`).set('cookie', cf).send({ body: 'عائلة مخترعة للتجربة' })).body).toEqual({ error: 'reason_required' });
    const ed = (await http().put(`/api/groups/${g}/about`).set('cookie', cf).send({ body: 'عائلة مخترعة للتجربة', reason: 'نبذة أولى', source: 'رواية الجد' })).body;
    expect(ed.about).toMatchObject({ body: 'عائلة مخترعة للتجربة', author: 'فهد' });
    expect((await ctx.pool.query('select count(*)::int as n from revision')).rows[0].n).toBe(1);
    const stranger = await http().post('/api/join/start').send({ family: 'أخرى', noTribe: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } });
    expect((await http().get(`/api/groups/${g}`).set('cookie', String(stranger.headers['set-cookie']).split(';')[0]!)).status).toBe(404);
  });

  it('owner\'s note 12: «صِل قريبًا» lists parents, grandparents, brothers and sisters, uncles and aunts, living only', async () => {
    const cf = await verified(ctx, 'fahd');
    const r = (await ctx.http().get('/api/relatives/close').set('cookie', cf)).body as { name: string; group: string; title: string }[];
    expect(r.map(x => [x.group, x.name])).toEqual([['parents', 'عبدالله'], ['siblings', 'نورة']]); // his grandfather and uncle have died
    await ctx.pool.query(`update person set life_status = 'alive' where id = any($1::uuid[])`, [[ctx.demo.persons.founder, ctx.demo.persons.saad]]);
    expect(((await ctx.http().get('/api/relatives/close').set('cookie', cf)).body as { name: string; group: string }[]).map(x => [x.group, x.name])).toEqual([['parents', 'عبدالله'], ['grandparents', 'إبراهيم'], ['siblings', 'نورة'], ['uncles', 'سعد']]);
  });

  it('D-295 item 22: «صِل رحمك» rows carry the gender (for «ادعُه/ادعُها») and whether the relative has joined', async () => {
    const cf = await verified(ctx, 'fahd');
    const r = (await ctx.http().get('/api/relatives/close').set('cookie', cf)).body as { name: string; gender: string; joined: boolean }[];
    expect(r.map(x => [x.name, x.gender])).toEqual([['عبدالله', 'm'], ['نورة', 'f']]);
    expect(r.every(x => typeof x.joined === 'boolean')).toBe(true);
  });

  it('owner’s review: the family moderator links the family to its tribe; the tribe page lists it', async () => {
    const c = await verified(ctx, 'fahd');
    const g = (await ctx.http().get('/api/groups/mine').set('cookie', c)).body.find((x: { kind: string }) => x.kind === 'family').id as string;
    expect((await ctx.http().get(`/api/groups/${g}`).set('cookie', c)).body).toMatchObject({ parent: null, canSetTribe: false });
    expect((await ctx.http().put(`/api/groups/${g}/tribe`).set('cookie', c).send({ name: 'المثال' })).body).toEqual({ error: 'moderator_only' });
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].account_id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [acc, g]);
    expect((await ctx.http().get(`/api/groups/${g}`).set('cookie', c)).body.canSetTribe).toBe(true);
    const t = (await ctx.http().put(`/api/groups/${g}/tribe`).set('cookie', c).send({ name: 'المثال' })).body.tribeId;
    const page = (await ctx.http().get(`/api/groups/${g}`).set('cookie', c)).body;
    expect(page).toMatchObject({ parent: { id: t, kind: 'tribe', name: 'المثال' }, canSetTribe: false });
    const tribe = (await ctx.http().get(`/api/groups/${t}`).set('cookie', c)).body;
    expect(tribe.subgroups.map((x: { id: string }) => x.id)).toEqual([g]);
    expect((await ctx.http().put(`/api/groups/${g}/tribe`).set('cookie', c).send({ name: 'أخرى' })).body).toEqual({ error: 'tribe_set' });
    // Owner's notes 17 and 18 (2026-11-17): the tribe's numbers are its families' members (not zeros), and a second
    // group of the same family name (written «آل …», empty or in another tree) shows once; only one's own tree opens.
    await ctx.pool.query(`insert into kin_group (kind, name, parent_group_id) values ('family', 'آل اصطناعي', $1)`, [t]);
    const tribe2 = (await ctx.http().get(`/api/groups/${t}`).set('cookie', c)).body;
    const fam = (await ctx.http().get(`/api/groups/${g}`).set('cookie', c)).body.stats;
    expect(tribe2.stats).toEqual({ ...fam, cities: [] }); // the family's numbers, not zeros
    expect(tribe2.stats.total).toBe(7);
    expect(tribe2.families).toBe(1);
    expect(tribe2.subgroups).toEqual([expect.objectContaining({ id: g, members: 7, open: true })]);
  });
});

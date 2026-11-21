import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { tx } from '../src/db/db';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Public invitation and «هذا أنا» (FR-006, FR-008, UX-SPEC §8.2). Demo: سلمان بن خالد بن سعد is in the tree, unregistered;
// خالد (his father) is registered.
describe.skipIf(!testUrl)('public invitation and «هذا أنا»', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const salman = { given: 'سلمان', father: 'خالد', grandfather: 'سعد' };
  const openClaim = () => http().post('/api/join/claim').send({ family: 'الاصطناعي', name: salman });
  const answer = (q: { token: string; attempt: number }, given: string) =>
    http().post('/api/join/answer').send({ token: q.token, attempt: q.attempt, answer: given });

  async function addSalmanRelatives() {
    await tx(ctx.pool, async c => {
      const rec = async (id: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1', [id])).rows[0]!.id;
      const father = await rec(P().khalid!);
      const salmanPerson = await rec(P().salman!);
      const cs = await changeSet(c, null, 'test.relatives', {});
      const mother = await createPerson(c, { name: { given: 'هدى' }, gender: 'f', life: 'alive', createdBy: null });
      const brother = await createPerson(c, { name: { given: 'مروان' }, gender: 'm', life: 'alive', createdBy: null });
      const sister = await createPerson(c, { name: { given: 'أمل' }, gender: 'f', life: 'alive', createdBy: null });
      await addRelation(c, 'PARENT_OF', mother.recordId, salmanPerson, 'confirmed', null, cs);
      await addRelation(c, 'PARENT_OF', father, brother.recordId, 'confirmed', null, cs);
      await addRelation(c, 'PARENT_OF', father, sister.recordId, 'confirmed', null, cs);
      await refreshAll(c);
    });
  }

  it('share: a family link and a text with the family name and count, no personal data', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().post('/api/family/share').set('cookie', c);
    expect(r.body.text).toBe(`شجرة آل الاصطناعي في قُربى فيها ٧ اسمًا. ابحث عن اسمك وأكمل فرعك: ${r.body.link}`);
    const token = r.body.link.split('/').pop();
    expect((await http().get(`/api/join/link/${token}`)).body).toEqual({ family: 'الاصطناعي', count: 7 });
  });

  it('owner\'s note (2026-11-17): a family name lists the families in Qurba with their tribes, however «آل» is written; names only', async () => {
    const http = () => ctx.http();
    const fam = (await ctx.pool.query(`select g.id, g.name from kin_group g where g.kind = 'family' limit 1`)).rows[0];
    let r = (await http().get('/api/join/families').query({ name: `آل ${fam.name.replace(/^ال/, '')}` })).body;
    expect(r).toEqual([{ name: fam.name, tribe: null, trees: 1 }]);
    const t = (await ctx.pool.query(`insert into kin_group (kind, name) values ('tribe', 'بني مثال') returning id`)).rows[0].id;
    await ctx.pool.query('update kin_group set parent_group_id = $2 where id = $1', [fam.id, t]);
    r = (await http().get('/api/join/families').query({ name: fam.name })).body;
    expect(r).toEqual([{ name: fam.name, tribe: 'بني مثال', trees: 1 }]);
    expect(JSON.stringify(r)).not.toMatch(/فهد|خالد|سعد/);
    expect((await http().get('/api/join/families').query({ name: 'غير موجودة' })).body).toEqual([]);
  });

  it('an explicit family match does not search other memberships in the same tree', async () => {
    await ctx.pool.query('delete from membership where person_id = $1', [P().salman]);
    const body = { family: 'الاصطناعي', name: { given: 'سلمان', father: 'خالد' } };
    expect((await http().post('/api/join/match').send(body)).body.match).toBe('one');
    expect((await http().post('/api/join/match').send({ ...body, exactTribe: true })).body.match).toBe('none');
  });

  it('new-family registration reuses an existing tribe, creates a missing one and refuses a duplicate family', async () => {
    const create = (family: string, tribe: string) => http().post('/api/join/start').send({
      family, tribe, newFamily: true, name: { given: 'زيد', father: 'عمرو' }, gender: 'm',
    });
    await ctx.pool.query("insert into kin_group (kind, name) values ('tribe', 'بني مثال')");
    expect((await create('آل اختبار', 'بني مثال')).status).toBe(200);
    expect((await create('الاختبار', 'بني مثال')).body.error).toBe('family_exists');
    expect((await create('العائلة الثانية', 'قبيلة أخرى')).status).toBe(200);
    expect((await ctx.pool.query(`select g.name as family, t.name as tribe from kin_group g join kin_group t on t.id = g.parent_group_id
      where g.name in ('آل اختبار', 'العائلة الثانية') order by g.name`)).rows).toEqual(expect.arrayContaining([
      { family: 'آل اختبار', tribe: 'بني مثال' }, { family: 'العائلة الثانية', tribe: 'قبيلة أخرى' },
    ]));
    expect((await ctx.pool.query("select count(*)::int as n from kin_group where kind = 'tribe' and name = 'بني مثال'")).rows[0].n).toBe(1);
  });

  it('match says only one / many / none; deceased and registered people are never matched', async () => {
    const fam = { family: 'الاصطناعي' };
    expect((await http().post('/api/join/match').send({ ...fam, name: salman })).body).toEqual({ match: 'one' });
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'سلمان', father: 'فهد' } })).body).toEqual({ match: 'none' });
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'سعد', father: 'إبراهيم' } })).body).toEqual({ match: 'none' }); // deceased
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'خالد', father: 'سعد' } })).body).toEqual({ match: 'none' }); // registered
    expect((await http().post('/api/join/match').send({ family: 'غير موجودة', name: salman })).body).toEqual({ match: 'none' });
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'سلمان' } })).body).toEqual({ error: 'name_invalid' });
  });

  it('verifies against a person in the tree without a Qurba account and attaches only the matched record', async () => {
    await addSalmanRelatives();
    const claim = await openClaim();
    expect(claim.status).toBe(200);
    expect(claim.headers['set-cookie']).toBeUndefined();
    expect(claim.body).toEqual({ state: 'question', token: expect.any(String), attempt: 0, question: 1, total: 3, prompt: 'ما الاسم الأول لوالدتك؟' });
    expect(JSON.stringify(claim.body)).not.toMatch(/هدى|مروان|أمل/);
    const wrong = await answer(claim.body, 'خالد');
    expect(wrong.body).toMatchObject({ state: 'question', attempt: 1, question: 1 });
    expect(wrong.headers['set-cookie']).toBeUndefined();
    const correct = await answer(wrong.body, 'هُدى');
    expect(correct.body).toEqual({ state: 'verified' });
    const visitor = String(correct.headers['set-cookie']).match(/qurba_session=[^;]+/)![0];
    expect((await http().get('/api/join/status').set('cookie', visitor)).body).toMatchObject({ state: 'verified', required: 0, asked: false, hasPerson: true });
    expect((await http().get('/api/tree/focus/me').set('cookie', visitor)).body.person)
      .toMatchObject({ id: P().salman, name: 'سلمان', registered: true });
    expect((await answer(wrong.body, 'هدى')).body).toEqual({ error: 'question_expired' });
  });

  it('offers two attempts per question and shows only the name and relation of a registered inviter after three', async () => {
    await addSalmanRelatives();
    let q = (await openClaim()).body;
    for (let i = 0; i < 6; i++) {
      expect(q).toMatchObject({ state: 'question', attempt: i, question: Math.floor(i / 2) + 1, total: 3 });
      const r = await answer(q, 'اسم مختلف');
      expect(r.headers['set-cookie']).toBeUndefined();
      q = r.body;
    }
    expect(q).toEqual({ state: 'invite', guide: { name: 'خالد', relation: 'أبوك' } });
    expect((await openClaim()).body).toEqual(q);
    expect((await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id).toBeNull();
  });

  it('offers the invitation immediately if father and grandfather are the only usable recorded names', async () => {
    expect((await openClaim()).body).toEqual({ state: 'invite', guide: { name: 'خالد', relation: 'أبوك' } });
    await ctx.pool.query('update person set account_id = null where id = $1', [P().khalid]);
    expect((await openClaim()).body).toEqual({ state: 'invite', guide: null });
  });

  it('does not spend a second attempt when the first request is delivered twice, and expires old questions', async () => {
    await addSalmanRelatives();
    const q = (await openClaim()).body;
    const results = await Promise.all([answer(q, 'خطأ'), answer(q, 'خطأ')]);
    for (const r of results) expect(r.body).toMatchObject({ state: 'question', attempt: 1, question: 1 });
    await ctx.pool.query(`update join_challenge set expires_at = now() - interval '1 second'`);
    expect((await answer(results[0]!.body, 'هدى')).body).toEqual({ error: 'question_expired' });
  });

  it('no match: he starts his own tree with his father and grandfather; it never joins another family on its own', async () => {
    const r = await http().post('/api/join/start').send({ family: 'التجربة', tribe: 'قبيلة المثال', gender: 'm', name: { given: 'زيد', father: 'عمرو', grandfather: 'بكر' }, ancestors: ['علي'] });
    const c = String(r.headers['set-cookie']).split(';')[0]!;
    const tree = (await http().get('/api/tree/focus/me').set('cookie', c)).body;
    expect(tree.person.nasab.map((n: { name: string }) => n.name)).toEqual(['زيد', 'عمرو', 'بكر', 'علي']);
    expect(tree.person.family).toBe('التجربة');
    const cf = await verified(ctx, 'fahd');
    expect((await http().get(`/api/tree/focus/${tree.me}`).set('cookie', cf)).status).toBe(404);
    expect((await http().post('/api/join/start').set('cookie', c).send({ family: 'x', noTribe: true, gender: 'm', name: { given: 'a', father: 'b' } })).body).toEqual({ error: 'already_member' });
  });

  it('claims are rate-limited per device', async () => {
    for (let i = 0; i < 5; i++) await http().post('/api/join/start').send({ family: `ع${i}`, noTribe: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } });
    expect((await http().post('/api/join/start').send({ family: 'ع9', noTribe: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } })).status).toBe(429);
    void request;
  });
});

// D-094 (owner's rule): when several people share the typed names, ask for the 4th name, then the 5th… until one is left.
describe.skipIf(!testUrl)('«هذا أنا» asks for one more name until one person is left (D-094)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('three «بدر بن محمد بن عبدالله»: the 4th name narrows to two, the 5th to one', async () => {
    const { ged } = await import('@qurba/gedcom');
    const { foundingImport } = await import('../src/imports/founding');
    // Lines (from the person up): A بدر محمد عبدالله سعد فهد · B بدر محمد عبدالله ناصر · C بدر محمد عبدالله سعد خالد
    const line = (k: string, names: string[]) => names.map((n, i) => ({ x: `@${k}${i}@`, name: n, sur: 'التجربة', sex: 'M' as const, birt: i === 0 ? '1990' : undefined }));
    const fams = (k: string, n: number) => Array.from({ length: n - 1 }, (_, i) => ({ x: `@F${k}${i}@`, h: `@${k}${i + 1}@`, c: [`@${k}${i}@`] }));
    const A = ['بدر', 'محمد', 'عبدالله', 'سعد', 'فهد'], B = ['بدر', 'محمد', 'عبدالله', 'ناصر'], C = ['بدر', 'محمد', 'عبدالله', 'سعد', 'خالد'];
    const file = ged([...line('A', A), ...line('B', B), ...line('C', C)], [...fams('A', 5), ...fams('B', 4), ...fams('C', 5)]);
    expect((await foundingImport(ctx.pool, new TextEncoder().encode(file), { fileName: 'f.ged', mode: 'commit', encodingConfirmed: false })).state).toBe('committed');
    const m = async (name: object) => (await ctx.http().post('/api/join/match').send({ family: 'التجربة', name })).body;
    const three = { given: 'بدر', father: 'محمد', grandfather: 'عبدالله' };
    expect(await m({ given: 'بدر', father: 'محمد' })).toEqual({ match: 'many', ask: 3 }); // first the grandfather
    expect(await m(three)).toEqual({ match: 'many', ask: 4 }); // then the fourth name
    expect(await m({ ...three, ancestors: ['ناصر'] })).toEqual({ match: 'one' });
    expect(await m({ ...three, ancestors: ['سعد'] })).toEqual({ match: 'many', ask: 5 }); // A and C still share four names
    expect(await m({ ...three, ancestors: ['سعد', 'خالد'] })).toEqual({ match: 'one' });
    expect(await m({ ...three, ancestors: ['سعد', 'سلمان'] })).toEqual({ match: 'none' });
    expect(await m({ given: 'بدر', father: 'محمد', ancestors: ['سعد'] })).toEqual({ error: 'name_invalid' }); // in order only
    // A valid match with no eligible relative offers a personal invitation.
    const r = await ctx.http().post('/api/join/claim').send({ family: 'التجربة', name: { ...three, ancestors: ['سعد', 'خالد'] } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ state: 'invite', guide: null });
  });

  it('two people whose recorded lineage ends at the same names cannot be told apart: no further name is asked', async () => {
    const { ged } = await import('@qurba/gedcom');
    const { foundingImport } = await import('../src/imports/founding');
    const line = (k: string) => ['بدر', 'محمد', 'عبدالله'].map((n, i) => ({ x: `@${k}${i}@`, name: n, sur: 'التجربة', sex: 'M' as const, birt: i === 0 ? '1990' : undefined }));
    const fams = (k: string) => [0, 1].map(i => ({ x: `@F${k}${i}@`, h: `@${k}${i + 1}@`, c: [`@${k}${i}@`] }));
    await foundingImport(ctx.pool, new TextEncoder().encode(ged([...line('A'), ...line('B')], [...fams('A'), ...fams('B')])), { fileName: 'f.ged', mode: 'commit', encodingConfirmed: false });
    expect((await ctx.http().post('/api/join/match').send({ family: 'التجربة', name: { given: 'بدر', father: 'محمد', grandfather: 'عبدالله' } })).body).toEqual({ match: 'many', ask: null });
  });

  it('owner’s review: a family is named with its tribe; saved tribes are offered; same name, different tribe, different family', async () => {
    const http = () => ctx.http();
    expect((await http().post('/api/join/start').send({ family: 'الدخيل', gender: 'm', name: { given: 'زيد', father: 'عمرو' } })).body).toEqual({ error: 'tribe_required' });
    expect((await http().post('/api/join/start').send({ family: 'الدخيل', tribe: 'بني خالد', gender: 'm', name: { given: 'زيد', father: 'عمرو', grandfather: 'بكر' } })).status).toBe(200);
    expect((await http().post('/api/join/start').send({ family: 'الدخيل', tribe: 'تميم', gender: 'm', name: { given: 'بكر', father: 'عمرو' } })).status).toBe(200);
    // The second «بني خالد» is the same tribe (compared normalised), never a duplicate.
    expect((await http().post('/api/join/start').send({ family: 'آخرون', tribe: 'بنى خالد', gender: 'm', name: { given: 'سعد', father: 'عمرو' } })).status).toBe(200);
    expect((await ctx.pool.query(`select count(*)::int as n from kin_group where kind = 'tribe'`)).rows[0].n).toBe(2);
    expect((await http().get('/api/join/tribes').query({ q: 'خالد' })).body).toEqual(['بني خالد']);
    // عمرو بن بكر (زيد's father, not registered) is in الدخيل of بني خالد; looking in الدخيل of تميم does not find him.
    const m = (tribe: string) => http().post('/api/join/match').send({ family: 'الدخيل', tribe, name: { given: 'عمرو', father: 'بكر' } });
    expect((await m('بني خالد')).body).toEqual({ match: 'one' });
    expect((await m('تميم')).body).toEqual({ match: 'none' });
  });
});

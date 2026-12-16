import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { tx } from '../src/db/db';
import { hashToken, newToken } from '../src/invites/tokens';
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

  it('still opens a previously issued family token until its original expiry', async () => {
    const c = await verified(ctx, 'fahd');
    const token = newToken();
    await ctx.pool.query(`insert into invite (kind, inviter_account_id, invitee_display_name, token_hash, expires_at, group_id, component_id)
      select 'public', p.account_id, '', $2, now() + interval '1 day', m.group_id, p.component_id
        from person p join membership m on m.person_id = p.id where p.id = $1`, [P().fahd, hashToken(token)]);
    expect((await http().get(`/api/join/link/${token}`)).body).toEqual({ family: 'الاصطناعي', count: 7 });
    expect((await http().get('/api/family/share').set('cookie', c).expect(200)).body).toMatchObject({ suggestedSlug: expect.stringMatching(/^[A-Za-z]+$/), invite: null });
    await ctx.pool.query("update invite set expires_at = now() where token_hash = $1", [hashToken(token)]);
    await http().get(`/api/join/link/${token}`).expect(404);
  });

  it('shares all active branches of the signed-in member’s family without reaching another group', async () => {
    const c = await verified(ctx, 'fahd');
    const { rows: [own] } = await ctx.pool.query("select group_id from membership where person_id = $1 and basis = 'lineage'", [P().fahd]);
    let other = '';
    for (const [family, given] of [['فرع تجريبي', 'زيد'], ['عائلة أخرى', 'عمرو']] as const) {
      const result = await http().post('/api/join/start').send({ family, noTribe: true, newFamily: true, gender: 'm', name: { given, father: 'بكر', grandfather: 'سعيد' } }).expect(200);
      other = String(result.headers['set-cookie']).split(';')[0]!;
    }
    await ctx.pool.query(`insert into membership (person_id, group_id, basis)
      select m.person_id, $1, 'lineage' from membership m join kin_group g on g.id = m.group_id where g.name = 'فرع تجريبي'`, [own.group_id]);
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'bad name' }).expect(400);
    await http().post('/api/family/share/availability').set('cookie', c).send({ slug: 'ExampleFamily' }).expect(200, { available: true });
    const { body: shared } = await http().post('/api/family/share').set('cookie', c).send({ slug: 'ExampleFamily' }).expect(200);
    expect(shared).toMatchObject({ slug: 'ExampleFamily', link: 'https://qurba.test/f/ExampleFamily' });
    const updated = await http().post('/api/family/share').set('cookie', c).send({ slug: 'Admin' }).expect(200);
    expect(updated.body.link).toBe('https://qurba.test/f/Admin');
    expect((await http().get('/api/family/share').set('cookie', c).expect(200)).body.invite).toEqual(updated.body);
    const relative = await verified(ctx, 'noura');
    await http().post('/api/family/share').set('cookie', relative).send({ slug: 'AnotherName' }).expect(403, { error: 'family_link_edit_forbidden' });
    await http().post('/api/family/share/availability').set('cookie', other).send({ slug: 'examplefamily' }).expect(200, { available: false });
    await http().post('/api/family/share').set('cookie', other).send({ slug: 'examplefamily' }).expect(409, { error: 'family_slug_taken' });
    const token = 'family:examplefamily';
    const match = (father: string) => http().post('/api/join/match').send({ token, name: { given: father, father: 'سعيد' } }).expect(200);
    const old = (await http().get(`/api/join/link/${token}`).expect(200)).body;
    expect(old).toMatchObject({ family: 'الاصطناعي', count: 10, overview: { about: null, stats: { total: 10 } } });
    expect((await http().get('/api/join/link/family:admin').expect(200)).body).toEqual(old);
    expect((await match('بكر')).body).toEqual({ match: 'one', tier: 'possible' });
    await ctx.pool.query("update membership set status = 'inactive' where person_id = $1 and group_id = $2", [P().fahd, own.group_id]);
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'ExampleFamily' }).expect(403, { error: 'family_share_unavailable' });
  });

  it('exposes only the approved biography text and aggregate family data on the invitation', async () => {
    const c = await verified(ctx, 'fahd');
    const { rows: [own] } = await ctx.pool.query("select group_id from membership where person_id = $1 and basis = 'lineage'", [P().fahd]);
    const { rows: [tribe] } = await ctx.pool.query("insert into kin_group (kind, name) values ('tribe', 'قبيلة المثال') returning id");
    await ctx.pool.query('update kin_group set parent_group_id = $2 where id = $1', [own.group_id, tribe.id]);
    const write = (body: string) => http().put(`/api/groups/${own.group_id}/about`).set('cookie', c).send({ body, reason: 'تعديل تجريبي' }).expect(200);
    const first = await write('نبذة تجريبية عن العائلة.');
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'ExampleAbout' }).expect(200);
    const page = () => http().get('/api/join/link/family:ExampleAbout').expect(200);
    const initial = (await page()).body.overview;
    expect(initial).toEqual({ tribe: 'قبيلة المثال', about: null, stats: {
      total: 7, men: expect.any(Number), women: expect.any(Number), alive: expect.any(Number), deceased: expect.any(Number), registered: expect.any(Number),
    } });
    expect(initial.stats.men + initial.stats.women).toBe(7);
    await http().post('/api/family/share').set('cookie', c).send({ aboutRevision: first.body.about.revisionId }).expect(200);
    expect((await page()).body.overview.about).toBe('نبذة تجريبية عن العائلة.');
    await write('نص تجريبي للأعضاء فقط.');
    await http().post('/api/family/share').set('cookie', c).send({ aboutRevision: first.body.about.revisionId }).expect(409);
    expect((await page()).body.overview.about).toBe('نبذة تجريبية عن العائلة.');
    await http().post('/api/family/share').set('cookie', c).send({ aboutRevision: null }).expect(200);
    expect((await page()).body.overview.about).toBeNull();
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
      family, tribe, newFamily: true, differentFamily: true, name: { given: 'زيد', father: 'عمرو' }, gender: 'm',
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

  it('match says only one / many / none without exposing registration; deceased people are never matched', async () => {
    const fam = { family: 'الاصطناعي' };
    expect((await http().post('/api/join/match').send({ ...fam, name: salman })).body).toEqual({ match: 'one', tier: 'exact' });
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'سلمان', father: 'فهد' } })).body).toEqual({ match: 'none', tier: 'none' });
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'سعد', father: 'إبراهيم' } })).body).toEqual({ match: 'none', tier: 'none' }); // deceased
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'خالد', father: 'سعد' } })).body).toEqual({ match: 'one', tier: 'possible' }); // registered; methods remain private until verification
    expect((await http().post('/api/join/match').send({ family: 'غير موجودة', name: salman })).body).toEqual({ match: 'none', tier: 'none' });
    expect((await http().post('/api/join/match').send({ ...fam, name: { given: 'سلمان' } })).body).toEqual({ error: 'name_invalid' });
  });

  it('D-295 item 4: a family name with digits is reported as the family name, not as his own name', async () => {
    const name = { given: 'زيد', father: 'عمرو', family: 'الوادي2' };
    expect((await http().post('/api/join/start').send({ family: 'الوادي2', noTribe: true, newFamily: true, gender: 'm', name })).body).toEqual({ error: 'family_name_invalid' });
    expect((await http().post('/api/join/match').send({ family: 'الوادي2', name })).body).toEqual({ error: 'family_name_invalid' });
    // his own name still gets its own message
    expect((await http().post('/api/join/match').send({ family: 'الوادي', name: { ...name, given: 'زيد2', family: 'الوادي' } })).body).toEqual({ error: 'name_invalid' });
  });

  it('verifies against a person in the tree without a Qurba account and attaches only the matched record', async () => {
    await addSalmanRelatives();
    const claim = await openClaim();
    expect(claim.status).toBe(200);
    expect(claim.headers['set-cookie']).toBeUndefined();
    // Lead, owner ruling 2026-12-16 (D-296): a public claim needs two right answers about relatives of different kinds.
    expect(claim.body).toEqual({ state: 'question', token: expect.any(String), attempt: 0, question: 1, total: 2, passed: 0, prompt: 'ما الاسم الأول لوالدتك؟' });
    expect(JSON.stringify(claim.body)).not.toMatch(/هدى|مروان|أمل/);
    const wrong = await answer(claim.body, 'خالد');
    expect(wrong.body).toMatchObject({ state: 'question', attempt: 1, question: 1 });
    expect(wrong.headers['set-cookie']).toBeUndefined();
    const first = await answer(wrong.body, 'هُدى');
    expect(first.body).toMatchObject({ state: 'question', question: 2, passed: 1 });
    expect(first.headers['set-cookie']).toBeUndefined();
    const correct = await answer(first.body, 'مروان');
    expect(correct.body).toEqual({ state: 'verified' });
    const visitor = String(correct.headers['set-cookie']).match(/qurba_session=[^;]+/)![0];
    expect((await http().get('/api/join/status').set('cookie', visitor)).body).toMatchObject({ state: 'verified', required: 0, asked: false, hasPerson: true });
    expect((await http().get('/api/tree/focus/me').set('cookie', visitor)).body.person)
      .toMatchObject({ id: P().salman, name: 'سلمان', registered: true });
    expect((await answer(wrong.body, 'هدى')).body).toEqual({ error: 'question_expired' });
  });

  it.each([false, true].flatMap(search => [{ google: false, password: false }, { google: true, password: false },
    { google: false, password: true }, { google: true, password: true }].map(methods => ({ ...methods, search }))))(
    'handles a returning member (search $search, Google $google, password $password)', async ({ google, password, search }) => {
      await addSalmanRelatives();
      const old = await verified(ctx, 'salman');
      const member = (await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id;
      if (password) {
        await http().post('/api/auth/password').set('cookie', old)
          .send({ email: 'returning@example.test', password: 'test password long' }).expect(200);
      }
      if (google) {
        await ctx.pool.query("insert into credential (account_id, kind, provider_subject) values ($1, 'google', 'test-subject')", [member]);
      }
      const owner = await verified(ctx, 'fahd');
      await http().post('/api/family/share').set('cookie', owner).send({ slug: 'ExampleFamily' }).expect(200);
      const claimBody = { name: salman, ...(search ? { family: 'الاصطناعي' } : { token: 'family:ExampleFamily' }) };
      await http().post('/api/join/match').send(claimBody).expect(200, { match: 'one', tier: 'exact' });
      const accountCount = () => ctx.pool.query('select count(*)::int as n from account').then(r => r.rows[0].n);
      const previousCount = await accountCount();
      const q = await http().post('/api/join/claim').send(claimBody).expect(200);
      expect(q.body.state).toBe('question');
      expect(q.body.google).toBeUndefined();
      expect(q.body.password).toBeUndefined();
      const wrong = await answer(q.body, 'اسم مختلف').expect(200);
      expect(wrong.body.state).toBe('question');
      expect(wrong.headers['set-cookie']).toBeUndefined();
      // Lead, owner ruling 2026-12-16 (D-296): a public claim needs two right answers about relatives of different kinds.
      const second = await answer(wrong.body, 'هدى').expect(200);
      expect(second.body).toMatchObject({ state: 'question', passed: 1 });
      const result = await answer(second.body, 'مروان').expect(200);
      expect(await accountCount()).toBe(previousCount);
      if (google || password) {
        expect(result.body).toEqual({ state: 'sign_in', google, password });
        expect(result.headers['set-cookie']).toBeUndefined();
        await http().get('/api/auth/me').set('cookie', old).expect(200);
      } else if (search) {
        expect(result.body.state).toBe('invite');
        expect(result.headers['set-cookie']).toBeUndefined();
        await http().get('/api/auth/me').set('cookie', old).expect(200);
      } else {
        expect(result.body).toEqual({ state: 'reopened' });
        const fresh = String(result.headers['set-cookie']).split(';')[0]!;
        await http().get('/api/auth/me').set('cookie', old).expect(401);
        const focus = await http().get('/api/tree/focus/me').set('cookie', fresh).expect(200);
        expect(focus.body.person.id).toBe(P().salman);
        expect((await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id).toBe(member);
      }
      expect((await answer(wrong.body, 'هدى')).body.error).toBe('question_expired');
    },
  );

  it('does not redirect a verified search challenge to an account attached after it began', async () => {
    await addSalmanRelatives();
    const old = await verified(ctx, 'salman');
    await http().post('/api/auth/password').set('cookie', old)
      .send({ email: 'original@example.test', password: 'synthetic long password' }).expect(200);
    const q = await openClaim().expect(200);
    const other = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id;
    await ctx.pool.query('update person set account_id = null where id = $1', [P().fahd]);
    await ctx.pool.query('update person set account_id = $1 where id = $2', [other, P().salman]);
    // Lead, owner ruling 2026-12-16 (D-296): a public claim needs two right answers about relatives of different kinds.
    const first = await answer(q.body, 'هدى').expect(200);
    const result = await answer(first.body, 'مروان').expect(400);
    expect(result.body.error).toBe('question_expired');
    expect(result.headers['set-cookie']).toBeUndefined();
  });

  it('lets an account reset rejoin the same record through public registration', async () => {
    await addSalmanRelatives();
    const previous = await verified(ctx, 'salman');
    const admin = await verified(ctx, 'fahd');
    const family = (await ctx.pool.query('select group_id from membership where person_id = $1', [P().salman])).rows[0].group_id;
    const previousAccount = (await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type)
      select account_id, 'super_admin', 'global' from person where id = $1`, [P().fahd]);
    await http().post('/api/auth/password').set('cookie', admin)
      .send({ email: 'admin@example.test', password: 'synthetic admin password' }).expect(200);
    await http().post('/api/admin/step-up').set('cookie', admin).send({ password: 'synthetic admin password' }).expect(200);
    await http().post(`/api/admin/families/${family}/people/${P().salman}`).set('cookie', admin)
      .send({ action: 'reset_account', reason: 'إعادة تسجيل تجريبية', accountId: previousAccount }).expect(200);
    await http().get('/api/auth/me').set('cookie', previous).expect(401);

    const claim = await openClaim().expect(200);
    // Lead, owner ruling 2026-12-16 (D-296): a public claim needs two right answers about relatives of different kinds.
    const first = await answer(claim.body, 'هدى').expect(200);
    const correct = await answer(first.body, 'مروان').expect(200, { state: 'verified' });
    const current = String(correct.headers['set-cookie']).match(/qurba_session=[^;]+/)![0];
    const focus = await http().get('/api/tree/focus/me').set('cookie', current).expect(200);
    expect(focus.body.person).toMatchObject({ id: P().salman, registered: true });
    const account = (await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id;
    expect(account).not.toBe(previousAccount);
  });

  it('offers two attempts per question and shows only the name and relation of a registered inviter after three', async () => {
    await addSalmanRelatives();
    let q = (await openClaim()).body;
    // Lead, owner ruling 2026-12-16 (D-296): a public claim needs two right answers about relatives of different kinds. Two kinds here (mother,
    // siblings): after two wrong answers the second question alone could not verify, so the invitation comes at once.
    for (let i = 0; i < 2; i++) {
      expect(q).toMatchObject({ state: 'question', attempt: i, question: 1, total: 2 });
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

  it('reopens a challenge without a request quota and preserves its answer attempts and lifetime', async () => {
    await addSalmanRelatives();
    const starting = await openClaim().expect(200);
    const wrong = await answer(starting.body, 'اسم مختلف').expect(200);
    const { rows: [original] } = await ctx.pool.query('select expires_at from join_challenge');
    for (let i = 0; i < 22; i++) {
      const retry = await openClaim().expect(200);
      expect(retry.body).toMatchObject({ state: 'question', attempt: wrong.body.attempt });
    }
    const { rows: [current] } = await ctx.pool.query('select expires_at from join_challenge');
    expect(current.expires_at).toEqual(original.expires_at);
  });

  it('opens new verification requests even after the address exhausts its tree creation limit', async () => {
    await addSalmanRelatives();
    for (let i = 0; i < 5; i++) {
      await http().post('/api/join/start').send({ family: `عائلة ${i}`, noTribe: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } }).expect(200);
    }
    for (let i = 0; i < 7; i++) {
      const response = await openClaim().expect(200);
      expect(response.body).toMatchObject({ state: 'question', attempt: 0 });
      await ctx.pool.query('update join_challenge set expires_at = now()');
    }
  });

  it('creating a new tree is rate-limited per address', async () => {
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
    expect(await m({ given: 'بدر', father: 'محمد' })).toEqual({ match: 'many', tier: 'possible', ask: 3 }); // first the grandfather
    expect(await m(three)).toEqual({ match: 'many', tier: 'possible', ask: 4 }); // then the fourth name
    expect(await m({ ...three, ancestors: ['ناصر'] })).toEqual({ match: 'one', tier: 'exact' });
    expect(await m({ ...three, ancestors: ['سعد'] })).toEqual({ match: 'many', tier: 'possible', ask: 5 }); // A and C still share four names
    expect(await m({ ...three, ancestors: ['سعد', 'خالد'] })).toEqual({ match: 'one', tier: 'exact' });
    expect(await m({ ...three, ancestors: ['سعد', 'سلمان'] })).toEqual({ match: 'none', tier: 'none' });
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
    expect((await ctx.http().post('/api/join/match').send({ family: 'التجربة', name: { given: 'بدر', father: 'محمد', grandfather: 'عبدالله' } })).body).toEqual({ match: 'many', tier: 'possible', ask: null });
  });

  it('owner’s review: a family is named with its tribe; saved tribes are offered; same name, different tribe, different family', async () => {
    const http = () => ctx.http();
    expect((await http().post('/api/join/start').send({ family: 'الدخيل', gender: 'm', name: { given: 'زيد', father: 'عمرو' } })).body).toEqual({ error: 'tribe_required' });
    expect((await http().post('/api/join/start').send({ family: 'الدخيل', tribe: 'بني خالد', gender: 'm', name: { given: 'زيد', father: 'عمرو', grandfather: 'بكر' } })).status).toBe(200);
    expect((await http().post('/api/join/start').send({ family: 'الدخيل', tribe: 'تميم', differentFamily: true, gender: 'm', name: { given: 'بكر', father: 'عمرو' } })).status).toBe(200);
    // The second «بني خالد» is the same tribe (compared normalised), never a duplicate.
    expect((await http().post('/api/join/start').send({ family: 'آخرون', tribe: 'بنى خالد', gender: 'm', name: { given: 'سعد', father: 'عمرو' } })).status).toBe(200);
    expect((await ctx.pool.query(`select count(*)::int as n from kin_group where kind = 'tribe'`)).rows[0].n).toBe(2);
    expect((await http().get('/api/join/tribes').query({ q: 'خالد' })).body).toEqual(['بني خالد']);
    // عمرو بن بكر (زيد's father, not registered) is in الدخيل of بني خالد; looking in الدخيل of تميم does not find him.
    const m = (tribe: string) => http().post('/api/join/match').send({ family: 'الدخيل', tribe, name: { given: 'عمرو', father: 'بكر' } });
    expect((await m('بني خالد')).body).toEqual({ match: 'one', tier: 'possible' });
    expect((await m('تميم')).body).toEqual({ match: 'none', tier: 'none' });
  });
});


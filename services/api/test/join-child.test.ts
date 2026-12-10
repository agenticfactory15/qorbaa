import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner's report: his daughter, not in the family file, registered with her full name and family «الدخيل من بني خالد»
// and was left in a tree of her own. Demo family «الاصطناعي»: إبراهيم → عبدالله → فهد.
describe.skipIf(!testUrl)('joining as the daughter or son of someone in the tree (owner’s report)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const reem = { given: 'ريم', father: 'فهد', grandfather: 'عبدالله', ancestors: ['إبراهيم'] };
  const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
  /** WP3 (#234 §3.2): a new lineage claim waits for the relatives' «نعم»; her father, registered and asked first, confirms it. */
  const confirmedBy = async (cookie: string) => {
    const asks = (await http().get('/api/claims/pending').set('cookie', cookie).expect(200)).body;
    expect(asks).toHaveLength(1);
    expect((await http().post(`/api/claims/${asks[0].id}/vote`).set('cookie', cookie).send({ answer: 'yes' })).body).toEqual({ state: 'verified' });
  };

  it('adds her under her father after she names an aunt in the tree without an account', async () => {
    const fahd = await verified(ctx, 'fahd');
    expect((await http().post('/api/join/match').send({ family: 'الاصطناعي', name: reem })).body).toEqual({ match: 'parent', tier: 'none' });
    expect((await http().post('/api/join/match').send({ family: 'الاصطناعي', name: { ...reem, father: 'زيد' } })).body).toEqual({ match: 'none', tier: 'none' });
    expect((await http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: reem })).body).toEqual({ error: 'gender_required' });
    const r = await http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: reem, gender: 'f' });
    expect(r.body).toMatchObject({ state: 'question', prompt: 'ما الاسم الأول لإحدى عمّاتك؟', total: 1 });
    expect(r.headers['set-cookie']).toBeUndefined();
    expect((await http().get('/api/claims/pending').set('cookie', fahd)).body).toEqual([]);
    const result = await http().post('/api/join/answer').send({ token: r.body.token, attempt: 0, answer: 'نورة' });
    expect(result.body).toEqual({ state: 'pending_confirm' });
    const her = cookieOf(result);
    await confirmedBy(fahd);
    const kin = ctx.app.get(KinshipService);
    const tree = (await http().get('/api/tree/focus/me').set('cookie', her)).body;
    expect(tree.person).toMatchObject({ name: 'ريم', family: 'الاصطناعي' });
    expect(tree.person.nasab.map((n: { name: string }) => n.name)).toEqual(['ريم', 'فهد', 'عبدالله', 'إبراهيم']);
    expect((await kin.engineFor(P().fahd!))!.children(P().fahd!)).toContain(tree.me);
  });

  it('her own small tree started by mistake is moved under her real father after she answers', async () => {
    const fahd = await verified(ctx, 'fahd');
    const s = await http().post('/api/join/start').send({ family: 'الاصطناعي', noTribe: true, differentFamily: true, gender: 'f', name: { given: 'ريم', father: 'فهد', grandfather: 'عبدالله' } });
    const her = cookieOf(s);
    const before = (await http().get('/api/tree/focus/me').set('cookie', her)).body;
    // Her tree screen offers to look for her father in the family's tree.
    expect((await http().get('/api/join/merge-hint').set('cookie', her)).body).toEqual({ family: 'الاصطناعي', tribe: null });
    expect(before.person.alone).toBe(true);
    expect((await http().get('/api/join/merge-hint').set('cookie', fahd)).body).toEqual({});
    expect(before.fatherId).not.toBe(P().fahd); // a copy of her father, in her own tree
    // Someone else's member cannot use this to move himself.
    const salman = await verified(ctx, 'salman');
    expect((await http().post('/api/join/claim-child').set('cookie', salman).send({ family: 'الاصطناعي', name: reem, gender: 'f' })).body).toEqual({ error: 'already_member' });
    const question = await http().post('/api/join/claim-child').set('cookie', her).send({ family: 'الاصطناعي', name: reem, gender: 'f' });
    expect(question.body).toMatchObject({ state: 'question', prompt: 'ما الاسم الأول لإحدى عمّاتك؟' });
    const q = { token: question.body.token, attempt: 0, answer: 'نورة' };
    expect((await http().post('/api/join/answer').send(q)).body).toEqual({ error: 'question_expired' });
    expect((await http().post('/api/join/answer').set('cookie', her).send(q)).body).toEqual({ state: 'pending_confirm' });
    await confirmedBy(fahd);
    const after = (await http().get('/api/tree/focus/me').set('cookie', her)).body;
    expect(after.me).toBe(before.me); // the same person and account, now in the family's tree
    expect(after.fatherId).toBe(P().fahd);
    expect((await http().get('/api/join/merge-hint').set('cookie', her)).body).toEqual({});
    expect(after.person.alone).toBe(false);
    expect(after.person.nasab.map((n: { name: string }) => n.name)).toEqual(['ريم', 'فهد', 'عبدالله', 'إبراهيم']);
    expect((await ctx.pool.query(`select count(*)::int as n from role_assignment where role = 'family_moderator' and ends is null and account_id = (select account_id from person where id = $1)`, [after.me])).rows[0].n).toBe(0);
  });

  it('suggests a registered cousin when the father has no account and three questions are exhausted', async () => {
    const request = await http().post('/api/join/claim-child').send({
      family: 'الاصطناعي', name: { given: 'ريم', father: 'عبدالله', grandfather: 'إبراهيم' }, gender: 'f',
    });
    let q = request.body;
    for (let i = 0; i < 6; i++) {
      expect(q).toMatchObject({ state: 'question', question: Math.floor(i / 2) + 1, total: 3 });
      q = (await http().post('/api/join/answer').send({ token: q.token, attempt: q.attempt, answer: 'اسم مختلف' })).body;
    }
    expect(q).toEqual({ state: 'invite', guide: { name: 'خالد', relation: 'ابن عمك' } });
  });

  it('serialises concurrent approvals for the same new child', async () => {
    const claim = () => http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: reem, gender: 'f' });
    const a = await claim();
    const b = await claim();
    const answer = (token: string) => http().post('/api/join/answer').send({ token, attempt: 0, answer: 'نورة' });
    expect(b.body).toMatchObject({ state: 'question', attempt: 0 });
    expect((await answer(a.body.token)).body).toEqual({ error: 'question_expired' });
    const results = await Promise.all([answer(b.body.token), answer(b.body.token)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    expect((await ctx.pool.query("select count(*)::int as n from person_name where given = 'ريم'")).rows[0].n).toBe(1);
  });
});

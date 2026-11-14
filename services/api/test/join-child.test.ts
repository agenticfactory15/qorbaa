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

  it('not in the tree herself, her father is: «هل أنت ابنته؟»; his «نعم» adds her under him', async () => {
    const fahd = await verified(ctx, 'fahd');
    expect((await http().post('/api/join/match').send({ family: 'الاصطناعي', name: reem })).body).toEqual({ match: 'parent' });
    expect((await http().post('/api/join/match').send({ family: 'الاصطناعي', name: { ...reem, father: 'زيد' } })).body).toEqual({ match: 'none' });
    expect((await http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: reem })).body).toEqual({ error: 'gender_required' });
    const r = await http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: reem, gender: 'f' });
    expect(r.body).toMatchObject({ state: 'open', name: 'ريم بنت فهد بن عبدالله بن إبراهيم' });
    const her = cookieOf(r);
    const asks = (await http().get('/api/claims/pending').set('cookie', fahd)).body;
    expect(asks).toEqual([expect.objectContaining({ asChild: true, gender: 'f', given: 'ريم', father: 'فهد' })]);
    expect((await http().post(`/api/claims/${asks[0].id}/vote`).set('cookie', fahd).send({ answer: 'yes' })).body).toMatchObject({ state: 'verified' });
    const kin = ctx.app.get(KinshipService);
    const tree = (await http().get('/api/tree/focus/me').set('cookie', her)).body;
    expect(tree.person).toMatchObject({ name: 'ريم', family: 'الاصطناعي' });
    expect(tree.person.nasab.map((n: { name: string }) => n.name)).toEqual(['ريم', 'فهد', 'عبدالله', 'إبراهيم']);
    expect((await kin.engineFor(P().fahd!))!.children(P().fahd!)).toContain(tree.me);
  });

  it('her own small tree started by mistake is moved under her real father when he confirms', async () => {
    const fahd = await verified(ctx, 'fahd');
    const s = await http().post('/api/join/start').send({ family: 'الاصطناعي', noTribe: true, gender: 'f', name: { given: 'ريم', father: 'فهد', grandfather: 'عبدالله' } });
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
    expect((await http().post('/api/join/claim-child').set('cookie', her).send({ family: 'الاصطناعي', name: reem, gender: 'f' })).body).toMatchObject({ state: 'open' });
    const ask = (await http().get('/api/claims/pending').set('cookie', fahd)).body[0];
    await http().post(`/api/claims/${ask.id}/vote`).set('cookie', fahd).send({ answer: 'yes' });
    const after = (await http().get('/api/tree/focus/me').set('cookie', her)).body;
    expect(after.me).toBe(before.me); // the same person and account, now in the family's tree
    expect(after.fatherId).toBe(P().fahd);
    expect((await http().get('/api/join/merge-hint').set('cookie', her)).body).toEqual({});
    expect(after.person.alone).toBe(false);
    expect(after.person.nasab.map((n: { name: string }) => n.name)).toEqual(['ريم', 'فهد', 'عبدالله', 'إبراهيم']);
    expect((await ctx.pool.query(`select count(*)::int as n from role_assignment where role = 'family_moderator' and ends is null and account_id = (select account_id from person where id = $1)`, [after.me])).rows[0].n).toBe(0);
  });

  it('without her father’s own answer, two relatives verify her; «ليس هو» pauses it', async () => {
    await verified(ctx, 'fahd'); const noura = await verified(ctx, 'noura'), salman = await verified(ctx, 'salman');
    await http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: reem, gender: 'f' });
    const id = (await http().get('/api/claims/pending').set('cookie', noura)).body[0].id;
    expect((await http().post(`/api/claims/${id}/vote`).set('cookie', noura).send({ answer: 'yes' })).body).toEqual({ state: 'open' });
    expect((await http().post(`/api/claims/${id}/vote`).set('cookie', salman).send({ answer: 'not_him' })).body).toEqual({ state: 'paused' });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPerson } from '../src/persons/persons';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Add a relative from any node (FR-013) and invite from any node or in bulk (FR-094).
describe.skipIf(!testUrl)('relatives and invitations', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('adds a son under a cousin; the new person carries the family name and the engine titles him', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().post(`/api/persons/${P().khalid}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'مازن' }, alive: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'مازن', alive: true });
    const kin = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(kin.title(P().fahd!, r.body.personId)).toBe('حفيد عمك');
    const fam = await ctx.pool.query(`select g.name from membership m join kin_group g on g.id = m.group_id where m.person_id = $1`, [r.body.personId]);
    expect(fam.rows).toEqual([{ name: 'الاصطناعي' }]);
  });

  it('a brother gets both known parents; a wife only for a man; a second father is a correction, not an addition', async () => {
    const c = await verified(ctx, 'fahd');
    const b = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'brother', name: { given: 'بدر' } });
    const kin = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(kin.title(P().fahd!, b.body.personId)).toBe('أخوك');
    expect((await http().post(`/api/persons/${P().noura}/relatives`).set('cookie', c).send({ relation: 'wife', name: { given: 'س' } })).body).toEqual({ error: 'relation_invalid' });
    expect((await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'father', name: { given: 'س' } })).body).toEqual({ error: 'father_exists' });
    expect((await http().post(`/api/persons/${P().founder}/relatives`).set('cookie', c).send({ relation: 'brother', name: { given: 'س' } })).body).toEqual({ error: 'parent_missing' });
    expect((await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'uncle', name: { given: 'س' } })).body).toEqual({ error: 'relation_invalid' });
  });

  it('owner’s rule: a father may have two wives, so a child added to him gets a mother only when she is chosen', async () => {
    const c = await verified(ctx, 'fahd');
    const w = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'wife', name: { given: 'ريم', family: 'النموذجي' } });
    const s = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'daughter', name: { given: 'لمى' }, alive: true });
    const kin = () => ctx.app.get(KinshipService).engineFor(P().fahd!);
    expect((await kin())!.parents(s.body.personId)).toEqual([P().fahd]); // not assumed, even with one wife recorded
    const t = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'سعود' }, alive: true, otherParent: w.body.personId });
    expect((await kin())!.parents(t.body.personId).sort()).toEqual([P().fahd, w.body.personId].sort());
    expect((await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'خالد' }, otherParent: P().noura })).body).toEqual({ error: 'other_parent_invalid' });
  });

  it('owner, 2026-11-17: an unregistered person is removed; by whoever added him at once, otherwise after two close relatives confirm', async () => {
    const cf = await verified(ctx, 'fahd');
    const son = (await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', cf).send({ relation: 'son', name: { given: 'خطأ' } })).body.personId;
    expect((await http().post(`/api/persons/${P().fahd}/remove`).set('cookie', cf)).body).toEqual({ error: 'person_invalid' }); // not himself
    expect((await http().post(`/api/persons/${P().abdullah}/remove`).set('cookie', cf)).body).toEqual({ error: 'has_children' });
    expect((await http().post(`/api/persons/${son}/remove`).set('cookie', cf).send({ reason: 'أُضيف بالخطأ' })).body).toEqual({ state: 'applied' });
    expect((await http().get(`/api/tree/focus/${son}`).set('cookie', cf)).status).toBe(404);
    expect((await http().get(`/api/tree/focus/me`).set('cookie', cf)).body.children).toEqual([]);
    expect((await http().get(`/api/tree/search?q=${encodeURIComponent('خطأ')}`).set('cookie', cf)).body).toEqual([]);
    // someone else's addition waits for confirmation
    const added = (await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', cf).send({ relation: 'son', name: { given: 'ماجد' } })).body.personId;
    const cn = await verified(ctx, 'noura');
    expect((await http().post(`/api/persons/${added}/remove`).set('cookie', cn)).body).toEqual({ state: 'pending' });
    expect((await http().get(`/api/tree/focus/${added}`).set('cookie', cf)).status).toBe(200);
    const pend = (await http().get('/api/changes/pending').set('cookie', cf)).body;
    expect(pend).toEqual([expect.objectContaining({ kind: 'remove_person', detail: 'حذف من الشجرة: أُضيف بالخطأ' })]);
  });

  it('nobody can add to a person outside his verified family', async () => {
    const c = await verified(ctx, 'fahd');
    const x = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect((await http().post(`/api/persons/${x.personId}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'س' } })).status).toBe(404);
    expect((await http().post(`/api/persons/${x.personId}/invite`).set('cookie', c)).status).toBe(404);
  });

  it('invite from any node: personal text with the link; resend closes the older link; the invitee can verify', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().post(`/api/persons/${P().noura}/invite`).set('cookie', c);
    expect(r.status).toBe(200);
    expect(r.body.link).toMatch(/^https:\/\/qurba\.test\/i\/[A-Za-z0-9_-]{43}$/);
    expect(r.body.text).toBe(`أختي نورة، السلام عليكم، أدعوك إلى «قُربى» لنبقى على صلة ونعرف أخبار العائلة أولًا بأول. هذا رابطك الخاص: ${r.body.link} — فهد`);
    const again = await http().post(`/api/persons/${P().noura}/invite`).set('cookie', c);
    const first = r.body.link.split('/').pop(), second = again.body.link.split('/').pop();
    expect((await http().get(`/api/invites/${first}`)).body.state).toBe('expired');
    const joined = await http().post(`/api/invites/${second}/verify`).send({ fatherName: 'عبدالله' });
    expect(joined.body.verified).toBe(true);
    // D-092: joined for good only once she saves her sign-in; until then she can be invited again.
    expect((await http().post(`/api/persons/${P().noura}/invite`).set('cookie', c)).status).toBe(200);
    const cn = String(joined.headers['set-cookie']).split(';')[0]!;
    await http().post('/api/auth/password').set('cookie', cn).send({ email: 'noura@example.test', password: 'long password' });
    expect((await http().post(`/api/persons/${P().noura}/invite`).set('cookie', c)).body).toMatchObject({ error: 'already_joined' });
  });

  it('deceased persons cannot be invited (FR-094)', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().post(`/api/persons/${P().saad}/invite`).set('cookie', c)).body).toMatchObject({ error: 'deceased' });
  });

  it('bulk: the invitable list is closest first; up to 20 at once; at most 50 a day', async () => {
    const c = await verified(ctx, 'fahd');
    const list = (await http().get('/api/persons/invitable').set('cookie', c)).body;
    expect(list.map((x: { name: string; title: string }) => [x.name, x.title])).toEqual([['عبدالله', 'أبوك'], ['نورة', 'أختك'], ['خالد', 'ابن عمك'], ['سلمان', 'حفيد عمك']]);
    // خالد joined (the demo inviter) but never saved his sign-in, so he is offered again (D-092).
    const many = await http().post('/api/persons/invite').set('cookie', c).send({ personIds: list.map((x: { personId: string }) => x.personId) });
    expect(many.body.map((x: { name: string }) => x.name)).toEqual(['عبدالله', 'نورة', 'خالد', 'سلمان']);
    // Owner's review: the message opens with the relation, in the first person; distant cousins on the father's side
    // are «ابن عمي» however far.
    expect(many.body.map((x: { text: string }) => x.text.split('، السلام')[0])).toEqual(['أبي عبدالله', 'أختي نورة', 'ابن عمي خالد', 'ابن عمي سلمان']);
    expect((await http().post('/api/persons/invite').set('cookie', c).send({ personIds: Array.from({ length: 21 }, (_, i) => `id${i}`) })).body).toEqual({ error: 'too_many_selected' });
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id;
    const rec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().salman])).rows[0].id;
    for (let i = 0; i < 46; i++) await ctx.pool.query(`insert into invite (kind, person_record_id, inviter_account_id, invitee_display_name, token_hash, expires_at) values ('personal', $1, $2, 'x', $3, now())`, [rec, acc, `h${i}`]);
    expect((await http().post(`/api/persons/${P().salman}/invite`).set('cookie', c)).status).toBe(429);
  });
});

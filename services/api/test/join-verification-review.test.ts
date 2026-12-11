import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvitesService } from '../src/invites/invites.service';
import { SessionsService } from '../src/identity/sessions.service';
import { tx } from '../src/db/db';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { addKin, resetDb, startApp, testUrl, type Ctx } from './helpers';

// WP3 review fixes (D-101, D-272, D-276, D-278, D-279): what the independent review asked for beyond W3-01…W3-26.
// Demo family «الاصطناعي»: إبراهيم → سعد → خالد → سلمان; إبراهيم → عبدالله → فهد, نورة. Synthetic names only (D-057).
describe.skipIf(!testUrl)('WP3 review: privacy of claims, pending scope, public family card', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = (sql: string, p: unknown[] = []) => ctx.pool.query(sql, p);
  const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
  const login = async (accountId: string) => `qurba_session=${await ctx.app.get(SessionsService).create(accountId, 'test')}`;
  const record = async (c: { query: typeof ctx.pool.query }, personId: string) => (await c.query('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0].id as string;
  const register = async (personId: string) => {
    const accountId = (await q('select account_id from person where id = $1', [personId])).rows[0].account_id ?? (await q('insert into account default values returning id')).rows[0].id;
    await q('update person set account_id = $1 where id = $2', [accountId, personId]);
    return { accountId: accountId as string, cookie: await login(accountId) };
  };
  const moderator = (accountId: string) => q(`insert into role_assignment (account_id, role, scope_id, scope_type)
    select $1, 'family_moderator', m.group_id, 'group' from membership m where m.person_id = $2 and m.basis = 'lineage'`, [accountId, P().fahd]);
  const claim = async (given: string, gender: 'm' | 'f', extra: Record<string, unknown> = {}) => {
    const question = (await http().post('/api/join/claim-child').send({ family: 'الاصطناعي', name: { given, father: 'فهد', grandfather: 'عبدالله', ancestors: ['إبراهيم'] }, gender, ...extra })).body;
    const res = await http().post('/api/join/answer').send({ token: question.token, attempt: 0, answer: 'نورة' });
    expect(res.body).toEqual({ state: 'pending_confirm' });
    return cookieOf(res);
  };
  const caseId = async () => (await q(`select id from verification_case where method in ('child_of', 'invite_confirm') order by opened_at desc limit 1`)).rows[0].id as string;

  it('the moderators’ queue shows a woman claimant’s name only to a moderator allowed to see it; others read «كريمة»', async () => {
    const noura = await register(P().noura!);
    const khalid = await register(P().khalid!); // the cousin: not her mahram
    await moderator(khalid.accountId);
    await claim('ريم', 'f');
    const id = await caseId();
    expect((await http().post(`/api/claims/${id}/vote`).set('cookie', noura.cookie).send({ answer: 'info_incorrect' })).body).toEqual({ state: 'disputed' });
    const shown = (await http().get('/api/claims/disputes').set('cookie', khalid.cookie).expect(200)).body;
    expect(shown).toEqual([expect.objectContaining({ id, nasab: 'كريمة', relation: 'ابنة', state: 'disputed' })]);
    expect(JSON.stringify(shown)).not.toContain('ريم بنت'); // «كريمة» itself contains the letters
    const fahd = await register(P().fahd!); // her claimed father: a mahram
    await q(`update role_assignment set ends = now() where account_id = $1 and role = 'family_moderator'`, [khalid.accountId]); // one moderator per family
    await moderator(fahd.accountId);
    expect((await http().get('/api/claims/disputes').set('cookie', fahd.cookie).expect(200)).body[0].nasab).toContain('ريم');
  });

  it('a family link carries no relation of whoever shared it; a personal invite never names the relation of a hidden woman inviter', async () => {
    const noura = await register(P().noura!);
    await http().post('/api/family/share').set('cookie', noura.cookie).send({ slug: 'FamilyNoura' }).expect(200);
    await register(P().khalid!);
    const her = await claim('سالم', 'm', { family: undefined, token: 'family:FamilyNoura' });
    const context = (await http().get('/api/join/status').set('cookie', her).expect(200)).body.inviteContext;
    expect(context).toEqual({ via: 'family_link', inviterRelation: 'أحد أفراد العائلة' });
    expect(JSON.stringify(context)).not.toMatch(/عمت|عمك|أخ|جد/);

    // منال: daughter of خالد's sister, with no father, husband or child recorded: no safe question, so the relatives confirm.
    const manal = await tx(ctx.pool, async c => {
      const group = (await c.query(`select group_id from membership where person_id = $1`, [P().khalid])).rows[0].group_id;
      const sister = await createPerson(c, { name: { given: 'هيا', family: 'الاصطناعي' }, gender: 'f', life: 'deceased', createdBy: null, groupId: group });
      await addRelation(c, 'PARENT_OF', await record(c, P().saad!), sister.recordId, 'confirmed', null, await changeSet(c, null, 'test.aunt', {}));
      const m = await createPerson(c, { name: { given: 'منال' }, gender: 'f', life: 'alive', createdBy: null, groupId: null });
      await addRelation(c, 'PARENT_OF', sister.recordId, m.recordId, 'confirmed', null, await changeSet(c, null, 'test.niece', {}));
      await refreshAll(c);
      return m.personId;
    });
    const token = await ctx.app.get(InvitesService).createPersonal(noura.accountId, manal, 'منال');
    expect((await http().get(`/api/invites/${token}`).expect(200)).body).toMatchObject({ fallback: 'relatives_confirm' });
    await http().post(`/api/invites/${token}/relatives-confirm`).expect(200);
    const khalid = await login((await q('select account_id from person where id = $1', [P().khalid])).rows[0].account_id);
    const id = await caseId();
    const asks = (await http().get('/api/claims/pending').set('cookie', khalid).expect(200)).body.filter((a: { id: string }) => a.id === id); // her maternal uncle: asked
    expect(asks).toHaveLength(1);
    expect(asks[0].inviteContext).toEqual({ via: 'personal_invite', inviterRelation: 'أحد أفراد العائلة' }); // نورة is hidden from him (D-101, U-7 generic wording)
  });

  it('while pending, the profile and relatives write paths outside the spouse and children are refused (D-272)', async () => {
    await register(P().noura!);
    const cookie = await claim('سالم', 'm');
    const me = (await http().get('/api/tree/focus/me').set('cookie', cookie).expect(200)).body.me as string;
    const kin = (kind: string) => addKin(http(), cookie, { kind, name: { given: 'اسم' }, alive: true });
    for (const kind of ['mother', 'milk_mother', 'maternal_uncle']) expect([(await kin(kind)).status, (await kin(kind)).body], kind).toEqual([403, { error: 'pending_scope' }]);
    expect((await kin('spouse')).status).toBe(200);
    const wifeId = (await q(`select person_id from person_name where given = 'اسم'`)).rows[0].person_id as string;
    expect((await http().put(`/api/persons/${me}/milk-mother`).set('cookie', cookie).send({ personId: wifeId })).body).toEqual({ error: 'pending_scope' });
    expect((await http().put(`/api/persons/${me}/mother`).set('cookie', cookie).send({ personId: wifeId })).body).toEqual({ error: 'pending_scope' });
  });

  it('an ask is answered only while its wave lasts', async () => {
    const noura = await register(P().noura!);
    await claim('سالم', 'm');
    const id = await caseId();
    await q(`update verification_case set expires_at = now() - interval '1 minute' where id = $1`, [id]);
    expect((await http().post(`/api/claims/${id}/vote`).set('cookie', noura.cookie).send({ answer: 'yes' }))).toMatchObject({ status: 409, body: { error: 'ask_expired' } });
  });

  it('the same-name list shows only what a family already publishes; the check never asks a name the invite shows (D-276, D-279)', async () => {
    const body = { family: 'الاصطناعي', noTribe: true, gender: 'm', name: { given: 'زيد', father: 'بكر', grandfather: 'سعيد' } };
    expect((await http().post('/api/join/start').send(body)).body.families).toEqual([{ ref: expect.any(String), name: 'الاصطناعي', tribe: null, trees: 1, card: {} }]);
    const noura = await register(P().noura!);
    await http().post('/api/family/share').set('cookie', noura.cookie).send({ slug: 'FamilyNoura' }).expect(200);
    const listed = (await http().post('/api/join/start').send(body)).body.families[0];
    expect(Object.keys(listed.card).sort()).toEqual(['about', 'stats']);
    // The inviter typed «فهد بن عبدالله» as the name on the invite: the father's name is shown, so the grandfather is asked.
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, P().fahd!, 'فهد بن عبدالله');
    expect((await http().get(`/api/invites/${token}`).expect(200)).body).toMatchObject({ checkWith: 'grandfather' });
  });
});

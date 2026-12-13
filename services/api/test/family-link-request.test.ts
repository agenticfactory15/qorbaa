import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { InvitesService } from '../src/invites/invites.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-293 (owner, 2026-12-13): «الربط بين عائلتين يستوجب قبول من الجهتين». A husband who knows his wife's full name adds
// her; she is protected by D-101 in her family's tree. Her record is added in his tree and a link request goes to her
// side: herself when registered, else her registered mahrams there, else the family's moderator. Synthetic data (D-057).
describe.skipIf(!testUrl)('link requests between two families (D-293)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  /** Her family: حمد → زيد → (لانا، سعود) and حمد → بكر → ماجد (her cousin: not a mahram). */
  async function herFamily() {
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','المثال') returning id");
    const make = (given: string, gender: 'm' | 'f') => createPerson(ctx.pool, { name: { given, family: 'المثال' }, gender, life: 'alive', createdBy: null, groupId: g!.id });
    const grand = await make('حمد', 'm'), father = await make('زيد', 'm'), uncle = await make('بكر', 'm');
    const wife = await make('لانا', 'f'), brother = await make('سعود', 'm'), cousin = await make('ماجد', 'm');
    for (const [p, c] of [[grand, father], [grand, uncle], [father, wife], [father, brother], [uncle, cousin]] as const) {
      await addRelation(ctx.pool, 'PARENT_OF', p.recordId, c.recordId, 'confirmed', null, null);
    }
    return { group: g!.id, father: father.personId, wife: wife.personId, brother: brother.personId, cousin: cousin.personId };
  }
  async function join(personId: string, fatherName: string) {
    const t = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, personId, 'x');
    const r = await http().post(`/api/invites/${t}/verify`).send({ fatherName });
    expect(r.body.verified).toBe(true);
    return String(r.headers['set-cookie']).split(';')[0]!;
  }
  const path = () => `/api/persons/${P().fahd}/relatives`;
  const wifeBody = (group: string, given = 'لانا') => ({ relation: 'wife', name: { given, family: 'المثال', father: 'زيد', grandfather: 'حمد' }, alive: true, options: { match: 'search', familyId: group } });
  async function ask(c: string, body: object) {
    const pv = await http().post(`${path()}/preview`).set('cookie', c).send(body).expect(200);
    const saved = await http().post(path()).set('cookie', c).send({ ...body, confirm: true, fingerprint: pv.body.fingerprint }).expect(200);
    return { pv: pv.body, saved: saved.body };
  }
  const toVerify = async (c: string) => (await http().get('/api/persons/link-requests/to-verify').set('cookie', c).expect(200)).body as Array<Record<string, unknown>>;
  const inbox = async (c: string) => (await http().get('/api/inbox').set('cookie', c).expect(200)).body.items as { kind: string; text: string }[];
  const requestOf = async (person: string) => (await ctx.pool.query('select id, candidate_id, state, family_id from family_link_request where person_id = $1', [person])).rows[0];

  it('the owner\'s case: a protected wife is asked for, and absent or protected give the same answer', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    const protectedCase = await ask(fahd, wifeBody(her.group));
    const absentCase = await http().post(`${path()}/preview`).set('cookie', fahd).send(wifeBody(her.group, 'غيداء')).expect(200);
    expect(protectedCase.pv.outcome).toBe('will_request_link');
    expect({ ...absentCase.body, fingerprint: 0 }).toEqual({ ...protectedCase.pv, fingerprint: 0 });
    // Her record is in his tree as his wife; nothing names or links her record in her family's tree yet.
    expect(protectedCase.saved).toMatchObject({ linkRequest: true, matched: false, limited: false });
    expect(JSON.stringify(protectedCase.saved)).not.toContain(her.wife);
    const local = protectedCase.saved.personId as string;
    expect(local).not.toBe(her.wife);
    expect((await requestOf(local))).toMatchObject({ candidate_id: her.wife, state: 'pending', family_id: her.group });
    expect((await ctx.pool.query('select count(*)::int n from person_family_link where person_id = $1', [local])).rows[0].n).toBe(0);
    await http().get(`/api/tree/family-focus/${her.wife}`).set('cookie', fahd).expect(404);
    // His own view lists the request by the name he typed, never whether a match exists.
    const mine = (await http().get('/api/persons/link-requests/mine').set('cookie', fahd).expect(200)).body;
    expect(mine).toEqual([expect.objectContaining({ personId: local, family: 'المثال', name: 'لانا', state: 'pending' })]);
    expect(JSON.stringify(mine)).not.toMatch(/candidate|matched/);
  });

  it('her registered mahrams verify (not a cousin, not him); her father accepts and the link is made', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    const father = await join(her.father, 'حمد');
    const cousin = await join(her.cousin, 'بكر');
    const { saved } = await ask(fahd, wifeBody(her.group));
    const req = await requestOf(saved.personId);
    expect(await toVerify(cousin)).toEqual([]);
    expect(await toVerify(fahd)).toEqual([]);
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', cousin).send({ answer: 'yes' }).expect(404);
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', fahd).send({ answer: 'yes' }).expect(404);
    const list = await toVerify(father);
    expect(list).toEqual([expect.objectContaining({ id: req.id, family: 'المثال', relation: 'زوجته', matched: true, self: false,
      typed: 'لانا بنت زيد بن حمد المثال', candidate: expect.objectContaining({ id: her.wife }) })]);
    expect(String(list[0]!.author)).toMatch(/^فهد/);
    expect((await inbox(father)).map(i => i.kind)).toContain('family_link_request');
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', father).send({ answer: 'yes' }).expect(200, { state: 'linked' });
    expect((await ctx.pool.query('select matched_person_id, family_id from person_family_link where person_id = $1', [saved.personId])).rows)
      .toEqual([{ matched_person_id: her.wife, family_id: her.group }]);
    expect((await inbox(fahd)).find(i => i.kind === 'family_link_result')?.text).toMatch(/تحققت عائلة المثال من طلبك/);
    expect((await inbox(father)).map(i => i.kind)).not.toContain('family_link_request');
    // Answered once: a second answer changes nothing.
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', father).send({ answer: 'no' }).expect(200, { state: 'linked' });
  });

  it('a registered wife answers herself; declining leaves his record as it was and tells him without a reason', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    const father = await join(her.father, 'حمد');
    const wife = await join(her.wife, 'زيد');
    const { saved } = await ask(fahd, wifeBody(her.group));
    const req = await requestOf(saved.personId);
    expect(await toVerify(father)).toEqual([]);
    expect(await toVerify(wife)).toEqual([expect.objectContaining({ id: req.id, self: true })]);
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', wife).send({ answer: 'no' }).expect(200, { state: 'declined' });
    expect((await ctx.pool.query('select count(*)::int n from person_family_link where person_id = $1', [saved.personId])).rows[0].n).toBe(0);
    expect((await ctx.pool.query('select removed_at from person where id = $1', [saved.personId])).rows[0].removed_at).toBeNull();
    expect((await inbox(fahd)).find(i => i.kind === 'family_link_result')?.text).toMatch(/لم يُؤكَّد ربط لانا بعائلة المثال/);
  });

  it('with nobody of hers registered, the family moderator verifies; the asker can withdraw', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman');
    const her = await herFamily();
    const mod = (await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id;
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)", [mod, her.group]);
    const { saved } = await ask(fahd, wifeBody(her.group));
    const req = await requestOf(saved.personId);
    const list = await toVerify(salman);
    expect(list).toEqual([expect.objectContaining({ id: req.id, matched: true })]);
    // D-101 holds for the verifier: a moderator who is not her mahram is not shown her record.
    expect(list[0]!.candidate).toBeNull();
    await http().post(`/api/persons/link-requests/${req.id}/withdraw`).set('cookie', salman).send({}).expect(404);
    await http().post(`/api/persons/link-requests/${req.id}/withdraw`).set('cookie', fahd).send({}).expect(200, { state: 'withdrawn' });
    expect(await toVerify(salman)).toEqual([]);
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', salman).send({ answer: 'yes' }).expect(200, { state: 'withdrawn' });
  });

  it('a request without a match waits; once her family records her, the request finds her', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    const father = await join(her.father, 'حمد');
    const mod = (await ctx.pool.query('select account_id from person where id = $1', [her.father])).rows[0].account_id;
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)", [mod, her.group]);
    const { saved } = await ask(fahd, wifeBody(her.group, 'هند'));
    const req = await requestOf(saved.personId);
    expect(req.candidate_id).toBeNull();
    expect(await toVerify(father)).toEqual([expect.objectContaining({ id: req.id, matched: false, candidate: null })]);
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', father).send({ answer: 'yes' }).expect(409, { error: 'link_candidate_missing' });
    const hind = await createPerson(ctx.pool, { name: { given: 'هند', family: 'المثال' }, gender: 'f', life: 'alive', createdBy: null, groupId: her.group });
    const fatherRecord = (await ctx.pool.query('select id from person_record where person_id = $1', [her.father])).rows[0].id;
    await addRelation(ctx.pool, 'PARENT_OF', fatherRecord, hind.recordId, 'confirmed', null, null);
    expect(await toVerify(father)).toEqual([expect.objectContaining({ id: req.id, matched: true, candidate: expect.objectContaining({ id: hind.personId }) })]);
    await http().post(`/api/persons/link-requests/${req.id}/answer`).set('cookie', father).send({ answer: 'yes' }).expect(200, { state: 'linked' });
  });
});

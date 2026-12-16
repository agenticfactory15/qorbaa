import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { InvitesService } from '../src/invites/invites.service';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Add a relative from any node (FR-013) and invite from any node or in bulk (FR-094).
describe.skipIf(!testUrl)('relatives and invitations', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('uses paternal membership, records a unique affinal match without opening the other tree, and supports undo', async () => {
    const c = await verified(ctx, 'fahd');
    const path = `/api/persons/${P().fahd}/relatives`;
    const add = (body: object) => addRelative(http(), c, path, body);
    const son = await add({ relation: 'son', name: { given: 'مازن', family: 'أسرة أخرى' }, options: { match: 'search' } }).expect(200);
    expect((await ctx.pool.query('select family from person_name where person_id = $1', [son.body.personId])).rows[0].family).toBe('الاصطناعي');
    const { rows: [group] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    const father = await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: group!.id });
    const wife = await createPerson(ctx.pool, { name: { given: 'ريم' }, gender: 'f', life: 'alive', createdBy: null, groupId: group!.id });
    const brother = await createPerson(ctx.pool, { name: { given: 'عمرو' }, gender: 'm', life: 'alive', createdBy: null, groupId: group!.id });
    await addRelation(ctx.pool, 'PARENT_OF', father.recordId, wife.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', father.recordId, brother.recordId, 'confirmed', null, null);
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'ExampleLineage' }).expect(200);
    await ctx.pool.query(`insert into membership (person_id, group_id, basis)
       select $1, group_id, 'marriage' from membership where person_id = $2 and basis = 'lineage' limit 1`, [wife.personId, P().fahd]);
    await http().post('/api/join/match').send({
      token: 'family:ExampleLineage', name: { given: 'ريم', father: 'زيد' },
    }).expect(200, { match: 'none', tier: 'none' });
    const choices = await http().post(`/api/persons/${P().fahd}/relative-families`).set('cookie', c).send({ name: 'عائلة المثال' }).expect(200);
    expect(choices.body).toEqual([{ id: group!.id, name: 'عائلة المثال', tribe: null, about: null, home: false }]);
    const body = { relation: 'wife', name: { given: 'ريم', family: 'عائلة المثال', father: 'زيد' }, options: { familyId: group!.id, match: 'search' } };
    await add({ ...body, name: { given: 'ريم', family: 'عائلة المثال' } }).expect(409, { error: 'relative_ask_name', ask: 2 });
    // Lead, owner ruling 2026-12-13 (D-293): a link into another family's tree is asked, never made directly; absent and
    // protected records answer the same (REC-15). The preview offers a link request and names no record.
    const pv = await http().post(`${path}/preview`).set('cookie', c).send(body).expect(200);
    expect(pv.body.outcome).toBe('will_request_link');
    expect(JSON.stringify(pv.body)).not.toContain(wife.personId);
    const husband = (await ctx.pool.query('select p.account_id, r.id from person p join person_record r on r.person_id = p.id where p.id = $1', [P().fahd])).rows[0]!;
    const cs = await changeSet(ctx.pool, husband.account_id, 'relative.add_wife', { node: P().fahd, matched: wife.personId, limited: true });
    await addRelation(ctx.pool, 'SPOUSE_OF', husband.id, wife.recordId, 'confirmed', husband.account_id, cs, true);
    expect(await ctx.app.get(KinshipService).connected(P().fahd!, wife.personId)).toBe(false);
    await http().get(`/api/tree/focus/${wife.personId}`).set('cookie', c).expect(404);
    const restrictedWife = await http().get(`/api/tree/family-focus/${wife.personId}`).set('cookie', c).expect(200);
    expect(restrictedWife.body).toMatchObject({
      fatherId: father.personId,
      fatherGeneration: [{ id: father.personId, title: 'والد زوجتك', relationshipTitle: 'أبوك', restricted: true }],
      person: { spouses: [{ id: P().fahd, title: 'أنت', relationshipTitle: 'زوجك' }] },
    });
    const hisFocus = await http().get('/api/tree/focus/me').set('cookie', c).expect(200);
    expect(hisFocus.body.person.spouses).toEqual([expect.objectContaining({ id: wife.personId, restricted: true })]);
    const hisKin = (await http().get('/api/tree/kin/me').set('cookie', c).expect(200)).body;
    expect(hisKin.spouses.list).toContainEqual(expect.objectContaining({ id: wife.personId, restricted: true }));
    expect(hisKin.inLaws.list).toContainEqual(expect.objectContaining({ id: father.personId, title: 'والد زوجتك', restricted: true }));
    const herKin = (await http().get(`/api/tree/kin/${wife.personId}`).set('cookie', c).expect(200)).body;
    expect(herKin.parents.list).toContainEqual(expect.objectContaining({ id: father.personId, title: 'أبوك', restricted: true }));
    expect(herKin.brothers.count).toBe(0); // Her brother is outside the viewer's D-047 scope.
    const scope = () => http().get('/api/persons/limited-relatives').set('cookie', c).expect(200);
    const projected = (await scope()).body;
    expect(projected.relatives.map((p: { name: string }) => p.name).sort()).toEqual(['ريم', 'زيد'].sort());
    await http().post(`/api/persons/${wife.personId}/invite`).set('cookie', c).send({}).expect(200);
    await http().post(`/api/persons/${brother.personId}/invite`).set('cookie', c).send({}).expect(404);
    await http().post(`/api/persons/limited-relatives/${projected.changes[0].id}/undo`).set('cookie', c).send({}).expect(200);
    expect((await scope()).body.relatives).toEqual([]);
  });

  it('refuses to create a substitute for a missing match in an explicitly selected family', async () => {
    const c = await verified(ctx, 'fahd');
    const path = `/api/persons/${P().fahd}/relatives`;
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    const input = { relation: 'wife', name: { given: 'ريم', father: 'زيد', family: 'عائلة المثال' } };
    // Lead, owner ruling 2026-12-13 (D-293): a link into another family's tree is asked, never made directly; absent and
    // protected records answer the same (REC-15). 
    // The search now offers a link request; forcing a substitute record for that family is still refused.
    const pv = await http().post(`${path}/preview`).set('cookie', c).send({ ...input, options: { match: 'search', familyId: g!.id } }).expect(200);
    expect(pv.body.outcome).toBe('will_request_link');
    const count = async () => (await ctx.pool.query('select (select count(*) from person) people, (select count(*) from relation) links')).rows[0];
    const before = await count();
    await addRelative(http(), c, path, { ...input, options: { match: 'new', familyId: g!.id } }).expect(409, { error: 'relative_match_missing' });
    expect(await count()).toEqual(before);

  });

  it('preserves an existing authorized grandmother link, household and original record', async () => {
    const father = await verified(ctx, 'abdullah', 'إبراهيم');
    const grandson = await verified(ctx, 'fahd');
    const saved = await addRelative(http(), father, `/api/persons/${P().founder}/relatives`, { relation: 'wife', name: { given: 'ريم' }, options: { children: [P().saad, P().abdullah] } }).expect(200);
    const person = saved.body.personId as string;
    const facts = `/api/persons/${person}/facts`;
    const connection = `/api/persons/${person}/family-connection`;
    expect((await http().get(facts).set('cookie', grandson).expect(200)).body.familyConnection)
      .toMatchObject({ node: person, linkedFamily: null });
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    const remote = await createPerson(ctx.pool, { name: { given: 'ريم', father: 'زيد' }, gender: 'f', life: 'alive', createdBy: null, groupId: g!.id });
    const remoteFather = await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    await addRelation(ctx.pool, 'PARENT_OF', remoteFather.recordId, remote.recordId, 'confirmed', null, null);
    const otherBranch = await createPerson(ctx.pool, { name: { given: 'هند' }, gender: 'f', life: 'alive', createdBy: null, groupId: g!.id });
    const distant = await createPerson(ctx.pool, { name: { given: 'مثال' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    await addRelation(ctx.pool, 'PARENT_OF', remoteFather.recordId, otherBranch.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', otherBranch.recordId, distant.recordId, 'confirmed', null, null);
    const sourceRecord = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [person])).rows[0]!;
    const links = () => ctx.pool.query('select id, from_record, to_record, limited_family_link from relation where from_record = $1 or to_record = $1 order by id', [sourceRecord.id]);
    const original = (await links()).rows;
    const input = { familyName: 'عائلة المثال', familyId: g!.id, ancestors: ['زيد'] };

    // Lead, owner ruling 2026-12-13 (D-293): a link into another family's tree is asked, never made directly; absent and
    // protected records answer the same (REC-15). 
    // A wrong name and the right one both send a request (matched privately); nothing is linked before acceptance.
    const requests = () => ctx.pool.query('select candidate_id, state from family_link_request where person_id = $1', [person]);
    await http().post(connection).set('cookie', grandson).send({ ...input, ancestors: ['بكر'], link: true }).expect(200, { matched: false, linkRequest: true });
    expect((await requests()).rows).toEqual([{ candidate_id: null, state: 'pending' }]);
    await http().post(connection).set('cookie', grandson).send({ ...input, link: false }).expect(200, { matched: false });
    expect((await http().get(facts).set('cookie', grandson).expect(200)).body.familyConnection.linkedFamily).toBeNull();
    await http().post(connection).set('cookie', grandson).send({ ...input, link: true }).expect(200, { matched: false, linkRequest: true });
    expect((await requests()).rows).toEqual([{ candidate_id: remote.personId, state: 'pending' }]);
    expect((await http().get(facts).set('cookie', grandson).expect(200)).body.familyConnection.linkedFamily).toBeNull();
    // A family reference made before D-293 (or after acceptance) keeps working as before.
    const account = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0]!.account_id;
    const cs = await changeSet(ctx.pool, account, 'relative.family_reference', { person, family: g!.id, matched: remote.personId, limited: true });
    await ctx.pool.query('insert into person_family_link(person_id,family_id,matched_person_id,change_set_id) values ($1,$2,$3,$4)',
      [person, g!.id, remote.personId, cs]);
    expect((await links()).rows).toEqual(original);
    expect((await ctx.pool.query('select person_id from person_record where id = $1', [sourceRecord.id])).rows[0].person_id).toBe(person);
    expect((await http().get(facts).set('cookie', grandson).expect(200)).body.familyConnection)
      .toMatchObject({ linkedFamily: 'عائلة المثال', matchedRecord: true });
    const view = (await http().get('/api/persons/limited-relatives').set('cookie', grandson).expect(200)).body;
    expect(view.relatives).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: remote.personId, invitable: false }),
      expect.objectContaining({ id: remoteFather.personId, name: 'زيد' }),
    ]));
    const current = await http().get(`/api/tree/focus/${person}`).set('cookie', grandson).expect(200);
    expect(current.body).toMatchObject({
      fatherId: remoteFather.personId,
      fatherGeneration: [expect.objectContaining({ id: remoteFather.personId, restricted: true })],
    });
    expect(JSON.stringify(current.body)).not.toContain(distant.personId);
    const remoteFocus = await http().get(`/api/tree/family-focus/${remoteFather.personId}`).set('cookie', grandson).expect(200);
    expect(remoteFocus.body).toMatchObject({ restricted: true, person: { id: remoteFather.personId, familyId: null } });
    // Owner's note 2026-11-24: the one-person view titles are the viewer's; the focused person's relation is relationshipTitle.
    expect(remoteFocus.body.children).toContainEqual(expect.objectContaining({ id: remote.personId, title: 'جدتك لأبيك', relationshipTitle: 'ابنتك' }));
    expect(JSON.stringify(remoteFocus.body)).not.toContain(distant.personId);
    await http().get(`/api/tree/family-focus/${distant.personId}`).set('cookie', grandson).expect(404);
    await http().get(`/api/tree/branch/${remoteFather.personId}`).set('cookie', grandson).expect(404);
    const blockedBy = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!;
    await ctx.pool.query('update person set account_id = $1 where id = $2', [blockedBy.id, remoteFather.personId]);
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) select $1, account_id from person where id = $2',
      [blockedBy.id, P().fahd]);
    await http().get(`/api/tree/family-focus/${remoteFather.personId}`).set('cookie', grandson).expect(404);
    const afterBlock = await http().get(`/api/tree/focus/${person}`).set('cookie', grandson).expect(200);
    expect(afterBlock.body.fatherGeneration).toEqual([]);
    await ctx.pool.query('delete from block where blocker_account_id = $1', [blockedBy.id]);
    await http().get(`/api/tree/focus/${remote.personId}`).set('cookie', grandson).expect(404);
    await http().post(`/api/persons/limited-relatives/${view.changes[0].id}/undo`).set('cookie', grandson).send({}).expect(200);
    expect((await http().get(facts).set('cookie', grandson).expect(200)).body.familyConnection.linkedFamily).toBeNull();
    await http().get(`/api/tree/family-focus/${remoteFather.personId}`).set('cookie', grandson).expect(404);
    expect((await links()).rows).toEqual(original);
  });

  it('links an imported relative to a selected family with no matching record or extra approval', async () => {
    const cookie = await verified(ctx, 'fahd');
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    const person = await createPerson(ctx.pool, { name: { given: 'ريم' }, gender: 'f', life: 'alive', createdBy: null, source: 'gedcom' });
    const child = await createPerson(ctx.pool, { name: { given: 'مثال' }, gender: 'm', life: 'alive', createdBy: null });
    const husband = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd])).rows[0]!;
    await addRelation(ctx.pool, 'SPOUSE_OF', husband.id, person.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', person.recordId, child.recordId, 'confirmed', null, null);
    const path = `/api/persons/${person.personId}/family-connection`;
    const body = { familyName: 'عائلة المثال', familyId: g!.id, familyOnly: true, link: true };
    await http().post(path).send(body).expect(401);
    await http().post(path).set('cookie', cookie).send(body).expect(200, { matched: false });
    await http().post(path).set('cookie', cookie).send(body).expect(200, { matched: false });
    const ref = (await ctx.pool.query('select family_id, matched_person_id from person_family_link where person_id = $1', [person.personId])).rows[0];
    expect(ref).toEqual({ family_id: g!.id, matched_person_id: null });
    expect(await ctx.app.get(KinshipService).connected(P().fahd!, child.personId)).toBe(true);
    expect((await ctx.pool.query('select 1 from membership where person_id = $1', [person.personId])).rowCount).toBe(0);
    const view = (await http().get('/api/persons/limited-relatives').set('cookie', cookie).expect(200)).body;
    expect(view).toMatchObject({ relatives: [], changes: [expect.objectContaining({ id: expect.any(String) })] });

    const { rows: [other] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة ثانية') returning id");
    await createPerson(ctx.pool, { name: { given: 'سعد' }, gender: 'm', life: 'alive', createdBy: null, groupId: other!.id });
    await http().post(path).set('cookie', cookie).send({ ...body, familyName: 'عائلة ثانية', familyId: other!.id }).expect(200);
    const current = (await http().get('/api/persons/limited-relatives').set('cookie', cookie).expect(200)).body;
    expect(current.changes).toHaveLength(1);
    expect(current.changes[0].id).not.toBe(view.changes[0].id);
    await http().post(`/api/persons/limited-relatives/${current.changes[0].id}/undo`).set('cookie', cookie).send({}).expect(200);
    const facts = await http().get(`/api/persons/${person.personId}/facts`).set('cookie', cookie).expect(200);
    expect(facts.body.familyConnection).toMatchObject({ linkedFamily: 'عائلة المثال', matchedRecord: false });
  });

  it('rejects family associations for records already in a family or outside edit permissions', async () => {
    const cookie = await verified(ctx, 'fahd');
    const outsider = await createPerson(ctx.pool, { name: { given: 'مثال' }, gender: 'm', life: 'alive', createdBy: null });
    const body = { familyName: 'عائلة المثال', familyOnly: true, link: true };
    await http().post(`/api/persons/${outsider.personId}/family-connection`).set('cookie', cookie).send(body).expect(404);
    await http().post(`/api/persons/${P().abdullah}/family-connection`).set('cookie', cookie).send(body)
      .expect(403, { error: 'relative_family_unavailable' });
  });

  it('keeps a wife on her existing account and person when she starts her own family after a private invitation', async () => {
    const inviter = await verified(ctx, 'fahd');
    const added = await addRelative(http(), inviter, `/api/persons/${P().fahd}/relatives`, {
      relation: 'wife', name: { given: 'ريم', father: 'زيد', family: 'عائلة المثال' }, options: { match: 'new' },
    }).expect(200);
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, added.body.personId, 'ريم');
    const verifiedInvite = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'زيد' }).expect(200);
    expect(verifiedInvite.body).toMatchObject({ verified: true, canStartFamily: true });
    const session = String(verifiedInvite.headers['set-cookie']).split(';')[0]!;
    const account = (await ctx.pool.query('select account_id from person where id = $1', [added.body.personId])).rows[0].account_id;
    await http().post('/api/join/start').set('cookie', session).send({
      ownFamily: true, newFamily: true, noTribe: true, family: 'عائلة المثال', gender: 'f', name: { given: 'ريم', father: 'زيد' },
    }).expect(200);
    expect((await ctx.pool.query('select account_id from person where id = $1', [added.body.personId])).rows[0].account_id).toBe(account);
    expect(await ctx.app.get(KinshipService).connected(P().fahd!, added.body.personId)).toBe(false);
    const view = await http().get('/api/persons/limited-relatives').set('cookie', session).expect(200);
    expect(view.body.relatives).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'فهد' })]));
  });

  it('matches a personally invited member into an existing family with the same account and record', async () => {
    const inviter = await verified(ctx, 'fahd');
    const local = await addRelative(http(), inviter, `/api/persons/${P().fahd}/relatives`, {
      relation: 'wife', name: { given: 'ريم', father: 'زيد', family: 'عائلة المثال' }, options: { match: 'new' },
    }).expect(200);
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, local.body.personId, 'ريم');
    const opened = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'زيد' }).expect(200);
    const session = String(opened.headers['set-cookie']).split(';')[0]!;
    const account = (await ctx.pool.query('select account_id from person where id = $1', [local.body.personId])).rows[0].account_id;
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    const parent = (given: string, gender: 'm' | 'f') =>
      createPerson(ctx.pool, { name: { given }, gender, life: 'alive', createdBy: null, groupId: g!.id });
    const father = await parent('زيد', 'm');
    const mother = await parent('هند', 'f');
    const person = await parent('ريم', 'f');
    await addRelation(ctx.pool, 'PARENT_OF', father.recordId, person.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', mother.recordId, person.recordId, 'confirmed', null, null);
    // Lead, owner ruling 2026-12-16 (D-296): a public claim needs two relatives of different kinds; her brother is the second.
    await addRelation(ctx.pool, 'PARENT_OF', father.recordId, (await parent('سامي', 'm')).recordId, 'confirmed', null, null);
    const claim = await http().post('/api/join/claim').set('cookie', session).send({
      ownFamily: true, family: 'عائلة المثال', name: { given: 'ريم', father: 'زيد' },
    }).expect(200);
    expect(claim.body.state).toBe('question');
    const next = await http().post('/api/join/answer').set('cookie', session).send({ token: claim.body.token, attempt: 0, answer: 'هند' }).expect(200);
    await http().post('/api/join/answer').set('cookie', session).send({ token: next.body.token, attempt: next.body.attempt, answer: 'سامي' })
      .expect(200, { state: 'verified' });
    const member = await ctx.pool.query('select p.account_id, m.group_id from person p join membership m on m.person_id = p.id where p.id = $1', [local.body.personId]);
    expect(member.rows).toContainEqual({ account_id: account, group_id: g!.id });
    expect(await ctx.app.get(KinshipService).connected(P().fahd!, local.body.personId)).toBe(false);
  });

  it('adds a son under a cousin; the new person carries the family name and the engine titles him', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await addRelative(http(), c, `/api/persons/${P().khalid}/relatives`, { relation: 'son', name: { given: 'مازن' }, alive: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'مازن', alive: true });
    const kin = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(kin.title(P().fahd!, r.body.personId)).toBe('حفيد عمك');
    const fam = await ctx.pool.query(`select g.name from membership m join kin_group g on g.id = m.group_id where m.person_id = $1`, [r.body.personId]);
    expect(fam.rows).toEqual([{ name: 'الاصطناعي' }]);
  });

  it('a brother gets both known parents; a wife only for a man; a second father is a correction, not an addition', async () => {
    const c = await verified(ctx, 'fahd');
    const b = await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'brother', name: { given: 'بدر' } });
    const kin = (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
    expect(kin.title(P().fahd!, b.body.personId)).toBe('أخوك');
    expect((await addRelative(http(), c, `/api/persons/${P().noura}/relatives`, { relation: 'wife', name: { given: 'س' } })).body).toEqual({ error: 'relation_invalid' });
    expect((await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'father', name: { given: 'س' } })).body).toEqual({ error: 'father_exists' });
    expect((await addRelative(http(), c, `/api/persons/${P().founder}/relatives`, { relation: 'brother', name: { given: 'س' } })).body).toEqual({ error: 'parent_missing' });
    expect((await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'uncle', name: { given: 'س' } })).body).toEqual({ error: 'relation_invalid' });
  });

  it('owner’s rule: a father may have two wives, so a child added to him gets a mother only when she is chosen', async () => {
    const c = await verified(ctx, 'fahd');
    const w = await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'ريم', family: 'النموذجي' } });
    const s = await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'daughter', name: { given: 'لمى' }, alive: true });
    const kin = () => ctx.app.get(KinshipService).engineFor(P().fahd!);
    expect((await kin())!.parents(s.body.personId)).toEqual([P().fahd]); // not assumed, even with one wife recorded
    const t = await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'سعود' }, alive: true, otherParent: w.body.personId });
    expect((await kin())!.parents(t.body.personId).sort()).toEqual([P().fahd, w.body.personId].sort());
    expect((await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'خالد' }, otherParent: P().noura })).body).toEqual({ error: 'other_parent_invalid' });
  });

  it('owner, 2026-11-17: an unregistered person is removed; by whoever added him at once, otherwise after two close relatives confirm', async () => {
    const cf = await verified(ctx, 'fahd');
    const son = (await addRelative(http(), cf, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'خطأ' } })).body.personId;
    expect((await http().post(`/api/persons/${P().fahd}/remove`).set('cookie', cf)).body).toEqual({ error: 'person_invalid' }); // not himself
    expect((await http().post(`/api/persons/${P().abdullah}/remove`).set('cookie', cf)).body).toEqual({ error: 'has_children' });
    expect((await http().post(`/api/persons/${son}/remove`).set('cookie', cf).send({ reason: 'أُضيف بالخطأ' })).body).toEqual({ state: 'applied' });
    expect((await http().get(`/api/tree/focus/${son}`).set('cookie', cf)).status).toBe(404);
    expect((await http().get(`/api/tree/focus/me`).set('cookie', cf)).body.children).toEqual([]);
    expect((await http().get(`/api/tree/search?q=${encodeURIComponent('خطأ')}`).set('cookie', cf)).body).toEqual([]);
    // someone else's addition waits for confirmation
    const added = (await addRelative(http(), cf, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'ماجد' } })).body.personId;
    const cn = await verified(ctx, 'noura');
    // #152: under the family's rule («مرنة»: two relatives), as a governance request
    expect((await http().post(`/api/persons/${added}/remove`).set('cookie', cn)).body).toMatchObject({ state: 'pending', pending: { category: 'remove', approval: 'TWO_RELATIVES' } });
    expect((await http().get(`/api/tree/focus/${added}`).set('cookie', cf)).status).toBe(200);
    const pend = (await http().get('/api/governance/requests/approvals').set('cookie', cf)).body;
    expect(pend).toEqual([expect.objectContaining({ category: 'remove', summary: expect.objectContaining({ action: 'remove', reason: 'أُضيف بالخطأ' }) })]);
  });

  it('nobody can add to a person outside his verified family', async () => {
    const c = await verified(ctx, 'fahd');
    const x = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect((await addRelative(http(), c, `/api/persons/${x.personId}/relatives`, { relation: 'son', name: { given: 'س' } })).status).toBe(404);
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

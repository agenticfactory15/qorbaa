import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { InvitesService } from '../src/invites/invites.service';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Owner's reports (2026-11-24), synthetic families only (D-057):
// 1. «لم يظهر لي ان زوجتي انضمت عندما سجلت في عائلتها.»
// 2. «نشرت زوجتي ومع ذلك لم يظهر لدي في الخط الزمني»
describe.skipIf(!testUrl)('a wife who joins through her own family', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  /** Her family: حمد → زيد → ريم, and حمد → بكر → ماجد (her paternal cousin: close, not a mahram). */
  async function herFamily() {
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','المثال') returning id");
    const make = (given: string, gender: 'm' | 'f') => createPerson(ctx.pool, { name: { given, family: 'المثال' }, gender, life: 'alive', createdBy: null, groupId: g!.id });
    const grand = await make('حمد', 'm'), father = await make('زيد', 'm'), uncle = await make('بكر', 'm');
    const wife = await make('ريم', 'f'), cousin = await make('ماجد', 'm');
    await addRelation(ctx.pool, 'PARENT_OF', grand.recordId, father.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', grand.recordId, uncle.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', father.recordId, wife.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', uncle.recordId, cousin.recordId, 'confirmed', null, null);
    return { group: g!.id, father: father.personId, wife: wife.personId, cousin: cousin.personId };
  }
  /** Joins through her own family's personal invitation (her father's name checked). */
  async function join(personId: string, fatherName: string) {
    const t = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, personId, 'x');
    const r = await http().post(`/api/invites/${t}/verify`).send({ fatherName });
    expect(r.body.verified).toBe(true);
    return String(r.headers['set-cookie']).split(';')[0]!;
  }
  const inbox = async (c: string) => (await http().get('/api/inbox').set('cookie', c).expect(200)).body.items as { kind: string; text: string; href: string }[];
  const connections = async (c: string) => (await http().get('/api/persons/limited-relatives').set('cookie', c).expect(200)).body;
  const feed = async (c: string, scope?: string) =>
    ((await http().get(`/api/feed${scope ? `?scope=${scope}` : ''}`).set('cookie', c).expect(200)).body as { body: string; author: { title: string | null } }[]);
  const bodies = async (c: string, scope?: string) => (await feed(c, scope)).map(p => p.body).sort();

  // Start downstream scenarios from a relationship authorized before the R1 deferral.
  async function existingBridge(remote: string, local?: string, family?: string) {
    const account = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0]!.account_id;
    const cs = await changeSet(ctx.pool, account, local ? 'relative.family_reference' : 'relative.add_wife',
      { person: local, matched: remote, limited: true });
    if (local) {
      await ctx.pool.query('insert into person_family_link(person_id,family_id,matched_person_id,change_set_id) values ($1,$2,$3,$4)',
        [local, family, remote, cs]);
    } else {
      const record = async (person: string) => (await ctx.pool.query('select id from person_record where person_id = $1', [person])).rows[0]!.id;
      await addRelation(ctx.pool, 'SPOUSE_OF', await record(P().fahd!), await record(remote), 'confirmed', account, cs, true);
    }
  }

  /** He recorded his wife himself (her family not yet in Qurba); she then joins through her own family; he answers «نعم». */
  async function linkedCouple() {
    const fahd = await verified(ctx, 'fahd');
    const added = await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'ريم', family: 'المثال' }, alive: true }).expect(200);
    const her = await herFamily();
    const wife = await join(her.wife, 'زيد');
    await existingBridge(her.wife, added.body.personId, her.group);
    return { ...her, herId: her.wife, fahd, wife, local: added.body.personId as string };
  }

  it('does not suggest a first link to a protected record when she joins through her family', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman');
    const added = await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'ريم', family: 'المثال' }, alive: true }).expect(200);
    const local = added.body.personId as string;
    const her = await herFamily();
    const before = (await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body;
    expect(before.person.registered).toBe(false);

    await join(her.wife, 'زيد');

    // First-time matching of a protected record is deferred, including the notice.
    for (const viewer of [fahd, salman]) {
      expect((await inbox(viewer)).map(i => i.kind)).not.toContain('family_link_suggestion');
      expect((await connections(viewer)).suggestions).toEqual([]);
    }
    expect((await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body.person.registered).toBe(false);
    expect((await ctx.pool.query('select count(*)::int as n from person_family_link')).rows[0].n).toBe(0);
  });

  it('one card per person: the linked wife\'s card gathers her own family, her father\'s line and her details, with no second card', async () => {
    const { fahd, local, herId } = await linkedCouple();
    const card = (await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body;
    expect(card.restricted).toBeUndefined();
    expect(card.person).toMatchObject({ id: local, name: 'ريم', title: 'زوجتك', family: 'المثال', registered: true, linked: herId });
    expect(card.person.nasab.map((n: { name: string }) => n.name)).toEqual(['ريم', 'زيد']); // only the line this viewer is allowed to see: her grandfather is not offered to him
    // her phone is hers to share: «verified» by default reaches her husband through the same card's profile
    await ctx.pool.query("update person set phone_e164 = '+966500000001' where id = $1", [herId]);
    const profile = (await http().get(`/api/persons/${local}/profile`).set('cookie', fahd).expect(200)).body;
    expect(profile).toMatchObject({ personId: local, registered: true, phone: '+966500000001', canBlock: false });
    // «self» on the phone hides it, server-side
    await ctx.pool.query('insert into privacy_setting (person_id) values ($1) on conflict do nothing', [herId]);
    await ctx.pool.query("update privacy_setting set phone_audience = 'self' where person_id = $1", [herId]);
    expect((await http().get(`/api/persons/${local}/profile`).set('cookie', fahd).expect(200)).body.phone).toBeNull();
  });

  it('suggests neither a protected match nor a different name', async () => {
    const fahd = await verified(ctx, 'fahd');
    await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'هند', family: 'المثال' }, alive: true }).expect(200);
    await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'ريم', family: 'المثال' }, alive: true, options: { sameNameOk: true } }).expect(200);
    const her = await herFamily();
    await join(her.wife, 'زيد');
    expect((await connections(fahd)).suggestions).toEqual([]);
    expect((await ctx.pool.query('select count(*)::int as n from person_family_link')).rows[0].n).toBe(0);
  });

  it('tells the husband when the wife he already linked in her family joins, and his card shows her as joined', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    await existingBridge(her.wife);
    const spouse = async () => (await http().get('/api/tree/focus/me').set('cookie', fahd).expect(200)).body.person.spouses[0];
    expect(await spouse()).toMatchObject({ id: her.wife, restricted: true, registered: false, alive: true });
    await join(her.wife, 'زيد');
    expect(await inbox(fahd)).toContainEqual(expect.objectContaining({ kind: 'linked_relative_joined', text: 'انضمّت ريم إلى قُربى.' }));
    expect(await spouse()).toMatchObject({ id: her.wife, restricted: true, registered: true });
    const restricted = (await http().get(`/api/tree/family-focus/${her.wife}`).set('cookie', fahd).expect(200)).body;
    expect(restricted.person).toMatchObject({ registered: true });
    await ctx.pool.query(`insert into block (blocker_account_id, blocked_account_id)
      select w.account_id, h.account_id from person w, person h where w.id = $1 and h.id = $2`, [her.wife, P().fahd]);
    expect((await inbox(fahd)).map(i => i.kind)).not.toContain('linked_relative_joined');
  });

  it('asks the husband when the wife who joined links him from her own tree and he had recorded her himself', async () => {
    const fahd = await verified(ctx, 'fahd');
    const added = await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'ريم' }, alive: true }).expect(200); // no family name typed
    const her = await herFamily();
    const wife = await join(her.wife, 'زيد');
    expect((await connections(fahd)).suggestions).toEqual([]); // no family name: nothing to go on yet
    const { rows: [home] } = await ctx.pool.query<{ group_id: string }>("select group_id from membership where person_id = $1 and basis = 'lineage'", [P().fahd]);
    await addRelative(http(), wife, `/api/persons/${her.wife}/relatives`, { relation: 'husband', name: { given: 'فهد', family: 'الاصطناعي', father: 'عبدالله' }, options: { familyId: home!.group_id, match: 'link' } }).expect(200);
    // Lead, owner ruling 2026-12-13 (D-293): her link to him is a request that he, the registered person, accepts; the
    // question about the wife he recorded himself comes once the link exists.
    expect((await connections(fahd)).suggestions).toEqual([]);
    const asked = (await http().get('/api/persons/link-requests/to-verify').set('cookie', fahd).expect(200)).body;
    expect(asked).toEqual([expect.objectContaining({ self: true, matched: true, relation: 'زوجها' })]);
    await http().post(`/api/persons/link-requests/${asked[0].id}/answer`).set('cookie', fahd).send({ answer: 'yes' }).expect(200, { state: 'linked' });
    expect((await connections(fahd)).suggestions).toEqual([expect.objectContaining({ node: added.body.personId, family: 'المثال' })]);
  });

  it('a linked wife’s posts reach her husband by their audience, and nobody unrelated', async () => {
    const { fahd, wife, cousin, herId } = await linkedCouple();
    const father = await verified(ctx, 'abdullah', 'إبراهيم'); // her father-in-law: close, a mahram
    const noura = await verified(ctx, 'noura'); // his sister: not close to her (D-047)
    const salman = await verified(ctx, 'salman'); // his distant cousin
    const cousinCookie = await join(cousin, 'بكر'); // her cousin: close, not a mahram
    const post = (c: string, body: string, audience?: string) =>
      http().post('/api/posts').set('cookie', c).send({ kind: 'text', body, ...(audience ? { audience } : {}) }).expect(200);
    await post(wife, 'للجميع', 'verified');
    await post(wife, 'للمقربين', 'close');
    const women = (await post(wife, 'للمحارم والنساء', 'mahrams_women')).body.id as string;

    // FB-AC01 / D-275 / U-5(c): cross-family close relatives receive 'close' and 'mahrams_women' items only, never 'verified' across family boundaries.
    expect(await bodies(fahd)).toEqual(['للمحارم والنساء', 'للمقربين'].sort());
    expect((await feed(fahd)).every(p => p.author.title === 'زوجتك')).toBe(true);
    expect(await bodies(father)).toEqual(['للمحارم والنساء', 'للمقربين'].sort());
    expect(await bodies(cousinCookie)).toEqual(['للجميع', 'للمقربين'].sort()); // same family, not a mahram
    expect(await bodies(noura)).toEqual([]);
    expect(await bodies(salman)).toEqual([]);
    // The filters: «المقرّبون» keeps her close/mahram items, «عائلتي» is his own family only.
    expect(await bodies(fahd, 'close')).toHaveLength(2);
    expect(await bodies(fahd, 'family')).toEqual([]);
    // The post page, comments and likes follow the same rule.
    await http().get(`/api/posts/${women}`).set('cookie', fahd).expect(200);
    await http().get(`/api/posts/${women}`).set('cookie', salman).expect(404);
    await http().get(`/api/posts/${women}`).set('cookie', cousinCookie).expect(404);
    await http().post(`/api/posts/${women}/comments`).set('cookie', fahd).send({ body: 'بارك الله فيك' }).expect(200);
    await http().post(`/api/posts/${women}/comments`).set('cookie', salman).send({ body: 'x' }).expect(404);
    const shown = (await http().get(`/api/posts/${women}`).set('cookie', wife).expect(200)).body;
    expect(shown.commentList).toEqual([expect.objectContaining({ author: 'فهد', authorTitle: 'زوجك' })]);

    // His posts reach her the same way.
    await post(fahd, 'من الزوج', 'close');
    expect(await bodies(wife)).toContain('من الزوج');
    expect((await feed(wife)).find(p => p.body === 'من الزوج')!.author.title).toBe('زوجك');

    // A block either way stops it.
    await ctx.pool.query(`insert into block (blocker_account_id, blocked_account_id)
       select w.account_id, h.account_id from person w, person h where w.id = $1 and h.id = $2`, [herId, P().fahd]);
    expect(await bodies(fahd)).toEqual(['من الزوج']); // only his own
    expect(await bodies(wife)).not.toContain('من الزوج');
  });

  it('a wife he linked directly in her family: her post reaches him (feed regression)', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman');
    const her = await herFamily();
    await existingBridge(her.wife);
    const wife = await join(her.wife, 'زيد');
    await http().post('/api/posts').set('cookie', wife).send({ kind: 'text', body: 'خبر من ريم', audience: 'mahrams_women' }).expect(200);
    expect(await feed(fahd)).toEqual([expect.objectContaining({ body: 'خبر من ريم', author: expect.objectContaining({ name: 'ريم', title: 'زوجتك' }) })]);
    expect(await bodies(salman)).toEqual([]);
  });

  it('posts stop reaching him when the link is undone', async () => {
    const { fahd, wife } = await linkedCouple();
    await http().post('/api/posts').set('cookie', wife).send({ kind: 'text', body: 'السلام عليكم', audience: 'close' }).expect(200);
    expect(await bodies(fahd)).toEqual(['السلام عليكم']);
    const change = (await connections(fahd)).changes[0].id;
    await http().post(`/api/persons/limited-relatives/${change}/undo`).set('cookie', fahd).send({}).expect(200);
    expect(await bodies(fahd)).toEqual([]);
  });

  // Review of the cross-family linking work (D-169–D-175), 2026-11-24.
  it('linking the same record twice is refused, not listed as a second «صلة» to undo', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    const body = { relation: 'wife', name: { given: 'ريم', family: 'المثال', father: 'زيد' }, options: { familyId: her.group, match: 'link' } };
    await existingBridge(her.wife);
    // D-306: the refusal names her, so the app opens her card instead of a bare «مسجّلة من قبل».
    const linked = { error: 'relative_already_linked', personId: her.wife, restricted: true };
    await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, body).expect(409, linked);
    expect((await connections(fahd)).changes).toEqual([expect.objectContaining({ relation: 'زوجتك', name: 'ريم' })]);
    // Nor is a local copy of her added under «أضف شخصًا آخر بهذا الاسم».
    await addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { ...body, options: { ...body.options, match: 'new' } }).expect(409, linked);
    expect((await ctx.pool.query("select count(*)::int as n from person_name where given = 'ريم'")).rows[0].n).toBe(1);
  });

  it('the matching flow asks before adding a second wife with the same name (D-133), and adds on «شخص آخر»', async () => {
    const fahd = await verified(ctx, 'fahd');
    const add = (options: object) => addRelative(http(), fahd, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'هند' }, alive: true, options });
    const first = await add({ match: 'search' }).expect(200);
    const again = await add({ match: 'search' }).expect(409);
    expect(again.body).toMatchObject({ error: 'same_name', personId: first.body.personId });
    await add({ match: 'new' }).expect(409);
    await add({ match: 'new', sameNameOk: true }).expect(200);
    expect((await ctx.pool.query("select count(*)::int as n from person_name where given = 'هند'")).rows[0].n).toBe(2);
  });
});

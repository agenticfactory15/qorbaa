import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { InvitesService } from '../src/invites/invites.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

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

  /** He recorded his wife himself (her family not yet in Qurba); she then joins through her own family; he answers «نعم». */
  async function linkedCouple() {
    const fahd = await verified(ctx, 'fahd');
    const added = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'ريم', family: 'المثال' }, alive: true }).expect(200);
    const her = await herFamily();
    const wife = await join(her.wife, 'زيد');
    const [suggestion] = (await connections(fahd)).suggestions;
    await http().post(`/api/persons/link-suggestions/${suggestion.id}`).set('cookie', fahd).send({ answer: 'yes' }).expect(200, { linked: true });
    return { ...her, herId: her.wife, fahd, wife, local: added.body.personId as string };
  }

  it('tells the husband and asks once when the wife he recorded joins through her family; «نعم» shows her as joined', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman');
    const added = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'ريم', family: 'المثال' }, alive: true }).expect(200);
    const local = added.body.personId as string;
    const her = await herFamily();
    const before = (await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body;
    expect(before.person.registered).toBe(false);

    await join(her.wife, 'زيد');

    // The notice in his inbox, with the question; nobody unrelated is asked.
    const items = await inbox(fahd);
    expect(items).toContainEqual(expect.objectContaining({ kind: 'family_link_suggestion', href: '/tree/family-connections',
      text: 'انضمّت ريم من عائلة المثال إلى قُربى. هل هي زوجتك ريم في شجرتك؟' }));
    expect((await inbox(salman)).map(i => i.kind)).not.toContain('family_link_suggestion');
    expect((await connections(salman)).suggestions).toEqual([]);
    const { suggestions } = await connections(fahd);
    expect(suggestions).toEqual([expect.objectContaining({ node: local, name: 'ريم', family: 'المثال', title: 'زوجتك' })]);
    // Nothing is linked before he answers (D-042).
    expect((await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body.person.registered).toBe(false);
    // Someone else cannot answer his question.
    await http().post(`/api/persons/link-suggestions/${suggestions[0].id}`).set('cookie', salman).send({ answer: 'yes' }).expect(404);
    await http().post(`/api/persons/link-suggestions/${suggestions[0].id}`).set('cookie', fahd).send({ answer: 'maybe' }).expect(400);

    await http().post(`/api/persons/link-suggestions/${suggestions[0].id}`).set('cookie', fahd).send({ answer: 'yes' }).expect(200, { linked: true });
    // Answered once: a repeat is refused and the question leaves the inbox and the page.
    await http().post(`/api/persons/link-suggestions/${suggestions[0].id}`).set('cookie', fahd).send({ answer: 'yes' }).expect(404);
    expect((await connections(fahd)).suggestions).toEqual([]);
    expect((await inbox(fahd)).map(i => i.kind)).not.toContain('family_link_suggestion');

    // Her card in his tree, and his card's spouse link, now show her as joined; her own record was not moved.
    const card = (await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body;
    expect(card.person).toMatchObject({ id: local, registered: true, linked: her.wife });
    const mine = (await http().get('/api/tree/focus/me').set('cookie', fahd).expect(200)).body;
    expect(mine.person.spouses).toEqual([expect.objectContaining({ id: local, registered: true, linked: her.wife })]);
    expect((await ctx.pool.query('select removed_at, account_id is not null as joined from person where id = $1', [local])).rows[0])
      .toEqual({ removed_at: null, joined: false });

    // The link can be undone from the same page.
    const change = (await connections(fahd)).changes[0].id;
    await http().post(`/api/persons/limited-relatives/${change}/undo`).set('cookie', fahd).send({}).expect(200);
    expect((await http().get(`/api/tree/focus/${local}`).set('cookie', fahd).expect(200)).body.person.registered).toBe(false);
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

  it('«لا» closes the question without linking, and a different name is never suggested', async () => {
    const fahd = await verified(ctx, 'fahd');
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'هند', family: 'المثال' }, alive: true }).expect(200);
    const added = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'ريم', family: 'المثال' }, alive: true, options: { sameNameOk: true } }).expect(200);
    const her = await herFamily();
    await join(her.wife, 'زيد');
    const { suggestions } = await connections(fahd);
    expect(suggestions.map((s: { node: string }) => s.node)).toEqual([added.body.personId]);
    await http().post(`/api/persons/link-suggestions/${suggestions[0].id}`).set('cookie', fahd).send({ answer: 'no' }).expect(200, { linked: false });
    expect((await connections(fahd)).suggestions).toEqual([]);
    expect((await ctx.pool.query('select count(*)::int as n from person_family_link')).rows[0].n).toBe(0);
  });

  it('tells the husband when the wife he already linked in her family joins, and his card shows her as joined', async () => {
    const fahd = await verified(ctx, 'fahd');
    const her = await herFamily();
    const body = { relation: 'wife', name: { given: 'ريم', family: 'المثال', father: 'زيد' }, options: { familyId: her.group, match: 'link' } };
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd).send(body).expect(200);
    const spouse = async () => (await http().get('/api/tree/focus/me').set('cookie', fahd).expect(200)).body.person.spouses[0];
    expect(await spouse()).toMatchObject({ id: her.wife, restricted: true, registered: false, alive: true });
    await join(her.wife, 'زيد');
    expect(await inbox(fahd)).toContainEqual(expect.objectContaining({ kind: 'linked_relative_joined', text: 'انضمّت ريم إلى قُربى.' }));
    expect(await spouse()).toMatchObject({ id: her.wife, restricted: true, registered: true });
    const restricted = (await http().get(`/api/tree/family-focus/${her.wife}`).set('cookie', fahd).expect(200)).body;
    expect(restricted.person).toMatchObject({ registered: true });
  });

  it('asks the husband when the wife who joined links him from her own tree and he had recorded her himself', async () => {
    const fahd = await verified(ctx, 'fahd');
    const added = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'ريم' }, alive: true }).expect(200); // no family name typed
    const her = await herFamily();
    const wife = await join(her.wife, 'زيد');
    expect((await connections(fahd)).suggestions).toEqual([]); // no family name: nothing to go on yet
    const { rows: [home] } = await ctx.pool.query<{ group_id: string }>("select group_id from membership where person_id = $1 and basis = 'lineage'", [P().fahd]);
    await http().post(`/api/persons/${her.wife}/relatives`).set('cookie', wife)
      .send({ relation: 'husband', name: { given: 'فهد', family: 'الاصطناعي', father: 'عبدالله' }, options: { familyId: home!.group_id, match: 'link' } }).expect(200);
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

    expect(await bodies(fahd)).toEqual(['للجميع', 'للمحارم والنساء', 'للمقربين'].sort());
    expect((await feed(fahd)).every(p => p.author.title === 'زوجتك')).toBe(true);
    expect(await bodies(father)).toEqual(['للجميع', 'للمحارم والنساء', 'للمقربين'].sort());
    expect(await bodies(cousinCookie)).toEqual(['للجميع', 'للمقربين'].sort()); // same family, not a mahram
    expect(await bodies(noura)).toEqual([]);
    expect(await bodies(salman)).toEqual([]);
    // The filters: «المقرّبون» keeps her, «عائلتي» is his own family only.
    expect(await bodies(fahd, 'close')).toHaveLength(3);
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
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'ريم', family: 'المثال', father: 'زيد' }, options: { familyId: her.group, match: 'link' } }).expect(200);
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
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd).send(body).expect(200);
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd).send(body).expect(409, { error: 'relative_already_linked' });
    expect((await connections(fahd)).changes).toEqual([expect.objectContaining({ relation: 'زوجتك', name: 'ريم' })]);
    // Nor is a local copy of her added under «أضف شخصًا آخر بهذا الاسم».
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ ...body, options: { ...body.options, match: 'new' } }).expect(409, { error: 'relative_already_linked' });
    expect((await ctx.pool.query("select count(*)::int as n from person_name where given = 'ريم'")).rows[0].n).toBe(1);
  });

  it('the matching flow asks before adding a second wife with the same name (D-133), and adds on «شخص آخر»', async () => {
    const fahd = await verified(ctx, 'fahd');
    const add = (options: object) => http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', fahd)
      .send({ relation: 'wife', name: { given: 'هند' }, alive: true, options });
    const first = await add({ match: 'search' }).expect(200);
    const again = await add({ match: 'search' }).expect(409);
    expect(again.body).toMatchObject({ error: 'same_name', personId: first.body.personId });
    await add({ match: 'new' }).expect(409);
    await add({ match: 'new', sameNameOk: true }).expect(200);
    expect((await ctx.pool.query("select count(*)::int as n from person_name where given = 'هند'")).rows[0].n).toBe(2);
  });
});

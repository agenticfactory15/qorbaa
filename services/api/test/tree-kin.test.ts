import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// #83: «أقاربه» on a person's page, from Qorbaa's links; D-101 applied. Synthetic family from seed-demo (D-057):
// إبراهيم → سعد → خالد → سلمان ; إبراهيم → عبدالله → فهد، نورة.
describe.skipIf(!testUrl)('a person\'s relatives', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const names = (g: { list: { name: string }[] }) => g.list.map(x => x.name);

  it('brothers and sisters, paternal and maternal uncles and aunts, each once; names masked by D-154 where appropriate', async () => {
    const cf = await verified(ctx, 'fahd');
    // His mother, her brother and sister (added in the app): أخوال وخالات.
    const mom = (await addRelative(http(), cf, `/api/persons/${P().fahd}/relatives`, { relation: 'mother', name: { given: 'هيا', family: 'المثال' }, alive: true })).body.personId;
    await addRelative(http(), cf, `/api/persons/${mom}/relatives`, { relation: 'father', name: { given: 'سالم' }, alive: false }); // her father first
    await addRelative(http(), cf, `/api/persons/${mom}/relatives`, { relation: 'brother', name: { given: 'ناصر' }, alive: true });
    await addRelative(http(), cf, `/api/persons/${mom}/relatives`, { relation: 'sister', name: { given: 'منى' }, alive: true });
    // A half brother through the father.
    await addRelative(http(), cf, `/api/persons/${P().abdullah}/relatives`, { relation: 'son', name: { given: 'بدر' }, alive: true, options: { sameNameOk: true } });
    const k = (await http().get(`/api/tree/kin/${P().fahd}`).set('cookie', cf)).body;
    expect(names(k.parents)).toEqual(expect.arrayContaining(['عبدالله', 'هيا']));
    expect(names(k.grandparents)).toEqual(expect.arrayContaining(['إبراهيم', 'سالم']));
    const saa = (await http().get(`/api/tree/kin/${P().saad}`).set('cookie', cf).expect(200)).body;
    expect(names(saa.sons)).toContain('خالد');
    expect(names(saa.grandchildren)).toContain('سلمان');
    expect(names(k.sisters)).toEqual(['نورة']);
    expect(k.brothers.list).toEqual([expect.objectContaining({ name: 'بدر' })]);
    expect(names(k.paternalUncles)).toEqual(['سعد']);
    expect(k.paternalAunts.count).toBe(0);
    expect(names(k.maternalUncles)).toEqual(['ناصر']);
    expect(names(k.maternalAunts)).toEqual(['منى']);
    // سلمان sees her tree record with the substitute name.
    const cs = await verified(ctx, 'salman', 'خالد');
    const k2 = (await http().get(`/api/tree/kin/${P().fahd}`).set('cookie', cs)).body;
    expect(k2.sisters).toMatchObject({ count: 1, hidden: 0, list: [expect.objectContaining({ id: P().noura, name: 'كريمة', veiled: true })] });
    expect(JSON.stringify(k2)).not.toMatch(/نورة|هيا|منى/);
    expect((await http().get(`/api/tree/kin/00000000-0000-0000-0000-000000000000`).set('cookie', cf)).status).toBe(404);
  });

  it('includes a maternal uncle across a matched family without duplicating the mother or opening a distant card', async () => {
    const c = await verified(ctx, 'fahd');
    const add = (id: string, body: object) => addRelative(http(), c, `/api/persons/${id}/relatives`, body);
    const mother = await add(P().fahd!, { relation: 'mother', name: { given: 'هيا', father: 'سالم' } }).expect(200);
    const localMother = mother.body.personId as string;
    const { rows: [group] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    const member = (given: string, gender: 'm' | 'f', father?: string) => createPerson(ctx.pool, {
      name: { given, father }, gender, life: 'alive', createdBy: null, groupId: group!.id,
    });
    const remoteMother = await member('هيا', 'f', 'سالم');
    const grandfather = await member('سالم', 'm');
    const uncle = await member('ناصر', 'm');
    const aunt = await member('منى', 'f');
    const cousin = await member('يحيى', 'm');
    const distant = await member('عيسى', 'm');
    for (const child of [remoteMother, uncle, aunt]) {
      await addRelation(ctx.pool, 'PARENT_OF', grandfather.recordId, child.recordId, 'confirmed', null, null);
    }
    await addRelation(ctx.pool, 'PARENT_OF', uncle.recordId, cousin.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', cousin.recordId, distant.recordId, 'confirmed', null, null);
    await http().post(`/api/persons/${localMother}/family-connection`).set('cookie', c)
      .send({ familyName: 'عائلة المثال', familyId: group!.id, ancestors: ['سالم'], link: true })
      // Lead, owner ruling 2026-12-13 (D-293): the protected mother is asked for by a link request (never linked directly).
      .expect(200, { matched: false, linkRequest: true });
    expect((await ctx.pool.query('select candidate_id from family_link_request where person_id = $1', [localMother])).rows).toEqual([{ candidate_id: remoteMother.personId }]);
    const fahdAccountId = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0]!.account_id;
    const cs = await changeSet(ctx.pool, fahdAccountId, 'relative.family_reference',
      { person: localMother, family: group!.id, matched: remoteMother.personId, limited: true });
    await ctx.pool.query('insert into person_family_link(person_id,family_id,matched_person_id,change_set_id) values ($1,$2,$3,$4)',
      [localMother, group!.id, remoteMother.personId, cs]);

    const focus = (await http().get('/api/tree/focus/me').set('cookie', c).expect(200)).body;
    expect(focus.person.mother.id).toBe(localMother);
    // Owner's note 2026-11-24: maternal uncles and aunts are not placed in the one-person view; «أقاربه» keeps them (below).
    expect(focus).not.toHaveProperty('maternalGeneration');
    expect(JSON.stringify(focus)).not.toContain(uncle.personId);
    expect(JSON.stringify(focus)).not.toContain(aunt.personId);
    const k = (await http().get('/api/tree/kin/me').set('cookie', c).expect(200)).body;
    expect(k.parents.list).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: P().abdullah }),
      expect.objectContaining({ id: remoteMother.personId, title: 'أمك', restricted: true }),
    ]));
    expect(k.parents.list).not.toContainEqual(expect.objectContaining({ id: localMother }));
    expect(k.maternalUncles.list).toEqual([expect.objectContaining({ id: uncle.personId, name: 'ناصر', title: 'خالك', restricted: true })]);
    expect(k.maternalAunts.list).toEqual([expect.objectContaining({ id: aunt.personId, title: 'خالتك', restricted: true })]);
    expect(k.cousins.list).toContainEqual(expect.objectContaining({ id: cousin.personId, restricted: true }));
    expect(JSON.stringify(k)).not.toContain(distant.personId);
    const remoteKin = (await http().get(`/api/tree/kin/${uncle.personId}`).set('cookie', c).expect(200)).body;
    expect(remoteKin.niecesNephews.list).toContainEqual(expect.objectContaining({ id: P().fahd, title: 'ابن أختك' }));
    expect(remoteKin.grandchildren.count).toBe(0);
    await http().get(`/api/tree/kin/${distant.personId}`).set('cookie', c).expect(404);
    await http().get(`/api/tree/branch/${uncle.personId}`).set('cookie', c).expect(404);
    const { rows: [account] } = await ctx.pool.query<{ id: string }>('insert into account default values returning id');
    await ctx.pool.query('update person set account_id = $1 where id = $2', [account!.id, uncle.personId]);
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) select $1, account_id from person where id = $2',
      [account!.id, P().fahd]);
    const blocked = await http().get('/api/tree/kin/me').set('cookie', c).expect(200);
    expect(blocked.body.maternalUncles.count).toBe(0);
    await http().get(`/api/tree/kin/${uncle.personId}`).set('cookie', c).expect(404);
  });

  it('keeps a woman’s own children under descendants and only includes the agreed in-laws', async () => {
    const c = await verified(ctx, 'noura');
    const { rows: [noura] } = await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().noura]);
    const { rows: [brother] } = await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd]);
    const member = (given: string, gender: 'm' | 'f') => createPerson(ctx.pool, {
      name: { given }, gender, life: 'alive', createdBy: null,
    });
    const husband = await member('معاذ', 'm');
    const husbandFather = await member('مروان', 'm');
    const husbandSister = await member('هند', 'f');
    const daughter = await member('خولة', 'f');
    const son = await member('باسل', 'm');
    const stepdaughter = await member('غادة', 'f');
    const brotherWife = await member('سعاد', 'f');
    const daughterHusband = await member('جواد', 'm');
    const fatherSister = await member('وفاء', 'f');
    const auntHusband = await member('رائد', 'm');
    const { rows: [grandfather] } = await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().founder]);

    const parent = (parentId: string, childId: string) => addRelation(ctx.pool, 'PARENT_OF', parentId, childId, 'confirmed', null, null);
    const marry = (husbandId: string, wifeId: string) => addRelation(ctx.pool, 'SPOUSE_OF', husbandId, wifeId, 'confirmed', null, null);
    await marry(husband.recordId, noura!.id);
    await parent(husbandFather.recordId, husband.recordId);
    await parent(husbandFather.recordId, husbandSister.recordId);
    await parent(husband.recordId, daughter.recordId);
    await parent(husband.recordId, son.recordId);
    await parent(noura!.id, daughter.recordId);
    await parent(noura!.id, son.recordId);
    await parent(husband.recordId, stepdaughter.recordId);
    await marry(brother!.id, brotherWife.recordId);
    await marry(daughterHusband.recordId, daughter.recordId);
    await parent(grandfather!.id, fatherSister.recordId);
    await marry(auntHusband.recordId, fatherSister.recordId);

    const kin = (await http().get('/api/tree/kin/me').set('cookie', c).expect(200)).body;
    expect(kin.daughters.list).toEqual([expect.objectContaining({ id: daughter.personId, title: 'ابنتك' })]);
    expect(kin.sons.list).toEqual([expect.objectContaining({ id: son.personId, title: 'ابنك' })]);
    const expected = new Map([
      [husbandFather.personId, 'والد زوجك'],
      [husbandSister.personId, 'أخت زوجك'],
      [brotherWife.personId, 'زوجة أخيك'],
      [daughterHusband.personId, 'زوج ابنتك'],
    ]);
    expect(new Map(kin.inLaws.list.map((person: { id: string; title: string }) => [person.id, person.title]))).toEqual(expected);
    expect(kin).not.toHaveProperty('otherRelatives');
    const step = (await http().get(`/api/tree/focus/${stepdaughter.personId}`).set('cookie', c).expect(200)).body;
    expect(step.person.title).toBe('بنت زوجك');
  });
});

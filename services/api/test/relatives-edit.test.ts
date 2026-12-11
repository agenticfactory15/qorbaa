import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Owner, 2026-11-24 (synthetic data only, D-057):
// 1. «عند اضافة زوجة لابد يسألني من هي امه من ابنائي…»: the other parent and the children are asked, never assumed.
// 2. «اجعل المشرف على العائلة يحذف بدون موافقات او تأكيد»: the family moderator removes at once, audited.
describe.skipIf(!testUrl)('adding relatives asks about the other parent; the moderator removes directly', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const kin = async () => (await ctx.app.get(KinshipService).engineFor(P().fahd!))!;
  const add = (c: string, node: string, body: object) => addRelative(http(), c, `/api/persons/${node}/relatives`, body);
  const smart = (relation: string, given: string, options: object = {}) => ({ relation, name: { given }, alive: true, options: { match: 'new', ...options } });

  describe('item 1: which children, which parent', () => {
    it('a new wife is asked which of his children she is the mother of; only the ticked ones are linked', async () => {
      const c = await verified(ctx, 'fahd');
      const ali = (await add(c, P().fahd!, smart('son', 'علي')).expect(200)).body.personId;
      const omar = (await add(c, P().fahd!, smart('son', 'عمر')).expect(200)).body.personId;
      const opts = (await http().get(`/api/persons/${P().fahd}/add-options`).set('cookie', c).expect(200)).body;
      expect(opts.motherlessChildren.map((x: { name: string }) => x.name).sort()).toEqual(['علي', 'عمر']);
      expect(opts.childrenWithOtherParent).toBe(0);
      const hind = (await add(c, P().fahd!, smart('wife', 'هند', { children: [ali] })).expect(200)).body.personId;
      let k = await kin();
      expect(k.parents(ali)).toContain(hind);
      expect(k.parents(omar)).not.toContain(hind);
      // A second wife with nothing ticked takes no child (a father may have several wives, D-112).
      const muna = (await add(c, P().fahd!, smart('wife', 'منى')).expect(200)).body.personId;
      k = await kin();
      expect(k.children(muna)).toEqual([]);
      const after = (await http().get(`/api/persons/${P().fahd}/add-options`).set('cookie', c).expect(200)).body;
      expect(after.motherlessChildren.map((x: { name: string }) => x.name)).toEqual(['عمر']);
      expect(after.childrenWithOtherParent).toBe(1);
      expect(after.spouses.map((x: { name: string }) => x.name).sort()).toEqual(['منى', 'هند']);
      // A child whose mother is recorded cannot be given another one here.
      await add(c, P().fahd!, smart('wife', 'لمى', { children: [ali] })).expect(400, { error: 'child_invalid' });
    });

    it('a new husband is asked which of her children he is the father of', async () => {
      const c = await verified(ctx, 'fahd');
      const kid1 = (await add(c, P().noura!, smart('son', 'بدر')).expect(200)).body.personId;
      const kid2 = (await add(c, P().noura!, smart('daughter', 'دانة')).expect(200)).body.personId;
      const opts = (await http().get(`/api/persons/${P().noura}/add-options`).set('cookie', c).expect(200)).body;
      expect(opts.fatherlessChildren.map((x: { name: string }) => x.name).sort()).toEqual(['بدر', 'دانة']);
      expect(opts.motherlessChildren).toEqual([]);
      const husband = (await add(c, P().noura!, smart('husband', 'سالم', { children: [kid1] })).expect(200)).body.personId;
      const k = await kin();
      expect(k.marriages(P().noura!).map(m => m.spouse)).toContain(husband);
      expect(k.parents(kid1).sort()).toEqual([P().noura, husband].sort());
      expect(k.parents(kid2)).toEqual([P().noura]);
      // Not a child of hers, or one whose father is recorded: refused.
      await add(c, P().noura!, smart('husband', 'ماجد', { children: [kid1] })).expect(400, { error: 'child_invalid' });
      await add(c, P().noura!, smart('husband', 'ماجد', { children: [P().salman] })).expect(400, { error: 'child_invalid' });
      // A wife cannot be given her husband's children through the husband relation and vice versa.
      await add(c, P().fahd!, smart('husband', 'س')).expect(400, { error: 'relation_invalid' });
    });

    it('a new mother is asked whether she is the recorded father\'s wife; the answer is required and respected', async () => {
      const c = await verified(ctx, 'fahd');
      const opts = (await http().get(`/api/persons/${P().fahd}/add-options`).set('cookie', c).expect(200)).body;
      expect(opts.father).toMatchObject({ personId: P().abdullah, name: 'عبدالله' });
      expect(opts.otherWivesOfFather).toEqual([]);
      // No answer: nothing is assumed, nothing is added.
      await add(c, P().fahd!, smart('mother', 'هيا')).expect(400, { error: 'pair_unanswered' });
      expect((await kin()).parents(P().fahd!)).toEqual([P().abdullah]);
      const haya = (await add(c, P().fahd!, smart('mother', 'هيا', { spouseOfParent: true })).expect(200)).body.personId;
      expect((await kin()).marriages(P().abdullah!).map(m => m.spouse)).toContain(haya);
      // His sister is then offered the father's wife as her mother, and choosing her adds no one.
      const sister = (await http().get(`/api/persons/${P().noura}/add-options`).set('cookie', c).expect(200)).body;
      expect(sister.otherWivesOfFather).toEqual([{ personId: haya, name: 'هيا' }]);
      await http().put(`/api/persons/${P().noura}/mother`).set('cookie', c).send({ personId: haya }).expect(200);
      expect((await kin()).parents(P().noura!).sort()).toEqual([P().abdullah, haya].sort());
      // «لا»: she is recorded as the mother only.
      const other = (await add(c, P().salman!, smart('mother', 'سارة', { spouseOfParent: false })).expect(200)).body.personId;
      const k = await kin();
      expect(k.parents(P().salman!)).toContain(other);
      expect(k.marriages(P().khalid!).map(m => m.spouse)).not.toContain(other);
    });

    it('a new father is asked whether he is the recorded mother\'s husband', async () => {
      const c = await verified(ctx, 'fahd');
      const kid = (await add(c, P().noura!, smart('son', 'بدر')).expect(200)).body.personId;
      const kid2 = (await add(c, P().noura!, smart('son', 'نايف')).expect(200)).body.personId;
      const opts = (await http().get(`/api/persons/${kid}/add-options`).set('cookie', c).expect(200)).body;
      expect(opts.mother).toMatchObject({ personId: P().noura, name: 'نورة' });
      await add(c, kid, smart('father', 'سالم')).expect(400, { error: 'pair_unanswered' });
      const father = (await add(c, kid, smart('father', 'سالم', { spouseOfParent: true })).expect(200)).body.personId;
      expect((await kin()).marriages(P().noura!).map(m => m.spouse)).toContain(father);
      const notHusband = (await add(c, kid2, smart('father', 'ماجد', { spouseOfParent: false })).expect(200)).body.personId;
      expect((await kin()).marriages(P().noura!).map(m => m.spouse)).not.toContain(notHusband);
      // With no mother recorded nothing is asked.
      const grand = (await add(c, P().founder!, smart('father', 'سليمان')).expect(200)).body.personId;
      expect((await kin()).parents(P().founder!)).toEqual([grand]);
    });

    it('a son added to a man takes the mother chosen among his wives, never assumed', async () => {
      const c = await verified(ctx, 'fahd');
      const hind = (await add(c, P().fahd!, smart('wife', 'هند')).expect(200)).body.personId;
      const plain = (await add(c, P().fahd!, smart('son', 'علي')).expect(200)).body.personId;
      expect((await kin()).parents(plain)).toEqual([P().fahd]);
      const chosen = (await add(c, P().fahd!, { ...smart('son', 'عمر'), otherParent: hind }).expect(200)).body.personId;
      expect((await kin()).parents(chosen).sort()).toEqual([P().fahd, hind].sort());
    });
  });

  describe('item 2: the family moderator removes without approvals', () => {
    const accountOf = async (person: string) => (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [person])).rows[0]!.account_id;
    const familyOf = async (person: string) => (await ctx.pool.query<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage'`, [person])).rows[0]!.group_id;
    const makeModerator = async (person: string, group: string) => {
      await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator' and scope_id = $1 and ends is null`, [group]);
      await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accountOf(person), group]);
    };
    const removed = async (person: string) => (await ctx.pool.query<{ removed_at: Date | null }>('select removed_at from person where id = $1', [person])).rows[0]!.removed_at !== null;
    const remove = (c: string, person: string) => http().post(`/api/persons/${person}/remove`).set('cookie', c).send({ reason: 'ليس من العائلة' });

    it('a member who is not the moderator still waits for the confirmations', async () => {
      const c = await verified(ctx, 'fahd');
      expect((await http().get(`/api/persons/${P().noura}/removal`).set('cookie', c).expect(200)).body).toEqual({ mode: 'confirm', blocked: null });
      expect((await remove(c, P().noura!).expect(200)).body).toMatchObject({ state: 'pending' });
      expect(await removed(P().noura!)).toBe(false);
      // #152: the waiting removal is a governance request under the family's rule
      expect((await ctx.pool.query(`select 1 from gov_request where category = 'remove' and target_person_id = $1 and state = 'pending'`, [P().noura])).rowCount).toBe(1);
    });

    it('the moderator of the person\'s family removes at once; the removal is audited with its links and settles a waiting proposal', async () => {
      const c = await verified(ctx, 'fahd');
      await remove(c, P().noura!).expect(200); // a proposal waits first
      await makeModerator(P().fahd!, await familyOf(P().fahd!));
      expect((await http().get(`/api/persons/${P().noura}/removal`).set('cookie', c).expect(200)).body).toEqual({ mode: 'moderator', blocked: null });
      expect((await remove(c, P().noura!).expect(200)).body).toEqual({ state: 'applied', moderator: true });
      expect(await removed(P().noura!)).toBe(true);
      const audit = (await ctx.pool.query<{ actor_account_id: string; detail: { reason: string; relations: number } }>(
        `select actor_account_id, detail from audit_log where action = 'moderator.person_remove' and object_ref = $1`, [`person:${P().noura}`])).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_account_id: await accountOf(P().fahd!), detail: { reason: 'ليس من العائلة', relations: 1 } });
      const change = (await ctx.pool.query<{ payload_json: { moderator: boolean; relations: unknown[] } }>(
        `select payload_json from change_set where kind = 'person.remove' and target_person_id = $1`, [P().noura])).rows[0]!;
      expect(change.payload_json.moderator).toBe(true);
      expect(change.payload_json.relations).toHaveLength(1); // kept so the link can be restored
      expect((await ctx.pool.query(`select 1 from change_set where kind = 'remove_person' and target_person_id = $1 and state = 'pending'`, [P().noura])).rowCount).toBe(0);
      // Repeating the removal does not remove again.
      await remove(c, P().noura!).expect(404);
    });

    it('also removes a wife married into his family who has no family of her own', async () => {
      const c = await verified(ctx, 'fahd');
      const wife = await createPerson(ctx.pool, { name: { given: 'ريم' }, gender: 'f', life: 'alive', createdBy: null });
      const fahdRec = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd])).rows[0]!.id;
      await addRelation(ctx.pool, 'SPOUSE_OF', fahdRec, wife.recordId, 'confirmed', null, null);
      await makeModerator(P().fahd!, await familyOf(P().fahd!));
      expect((await remove(c, wife.personId).expect(200)).body).toEqual({ state: 'applied', moderator: true });
    });

    it('never outside his family, never a registered member, never one with children', async () => {
      const c = await verified(ctx, 'fahd');
      // Moderator of another family only.
      const { rows: [other] } = await ctx.pool.query<{ id: string }>("insert into kin_group (kind, name) values ('family', 'عائلة أخرى') returning id");
      await makeModerator(P().fahd!, other!.id);
      expect((await remove(c, P().noura!).expect(200)).body).toMatchObject({ state: 'pending' });
      expect(await removed(P().noura!)).toBe(false);
      // A person of another family married to one of his: still not his to remove.
      const outsider = await createPerson(ctx.pool, { name: { given: 'مها' }, gender: 'f', life: 'alive', createdBy: null, groupId: other!.id });
      await ctx.pool.query(`update role_assignment set ends = now() where scope_id = $1`, [other!.id]);
      await makeModerator(P().fahd!, await familyOf(P().fahd!));
      const fahdRec = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd])).rows[0]!.id;
      await addRelation(ctx.pool, 'SPOUSE_OF', fahdRec, outsider.recordId, 'confirmed', null, null);
      expect((await http().get(`/api/persons/${outsider.personId}/removal`).set('cookie', c).expect(200)).body.mode).toBe('confirm');
      // His family, but a registered member (خالد) or a father of recorded children (سعد).
      await remove(c, P().khalid!).expect(403, { error: 'registered' });
      await remove(c, P().saad!).expect(409, { error: 'has_children' });
      expect((await http().get(`/api/persons/${P().saad}/removal`).set('cookie', c).expect(200)).body).toEqual({ mode: 'moderator', blocked: 'has_children' });
      expect(await removed(P().khalid!)).toBe(false);
      expect(await removed(P().saad!)).toBe(false);
      // An ended role grants nothing.
      await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator' and account_id = $1`, [await accountOf(P().fahd!)]);
      expect((await remove(c, P().noura!).expect(200)).body).toMatchObject({ state: 'pending' });
    });
  });
});

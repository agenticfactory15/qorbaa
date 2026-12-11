import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccessService } from '../src/access/access.service';
import { migrate, migrationsDir } from '../src/db/db';
import { InvitesService } from '../src/invites/invites.service';
import { addRelation, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// Independent WP0-access Stage 1 Acceptance Tests (D-273, D-275, #223, FB-AC01, C0.2).
// Synthetic data only (D-057).
describe.skipIf(!testUrl)('WP0-access Stage 1 matrix & family_id migration (#223, D-275)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  const access = () => ctx.app.get(AccessService);
  const P = () => ctx.demo.persons;

  async function recordOf(personId: string): Promise<string> {
    const r = await ctx.pool.query<{ id: string }>(
      'select id from person_record where person_id = $1 order by created_at limit 1',
      [personId],
    );
    return r.rows[0]!.id;
  }

  async function joinPerson(personId: string, fatherName: string): Promise<{ personId: string; accountId: string; cookie: string }> {
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, personId, 'عضو');
    const info = (await ctx.http().get(`/api/invites/${token}`)).body as { checkWith?: string };
    // D-279: when inviter (خالد) is the person's father, verification checks grandfather (سعد) instead.
    const answer = info.checkWith === 'grandfather' && fatherName === 'خالد' ? 'سعد' : fatherName;
    const res = await ctx.http().post(`/api/invites/${token}/verify`).send({ fatherName: answer });
    if (!res.body.verified) throw new Error(`could not verify person ${personId} with answer ${answer}`);
    const row = await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [personId]);
    return {
      personId,
      accountId: row.rows[0]!.account_id,
      cookie: String(res.headers['set-cookie']).split(';')[0]!,
    };
  }

  async function setupMergedFamilies() {
    const familyAId = (await ctx.pool.query<{ id: string }>(
      `select id from kin_group where kind = 'family' and name = $1 limit 1`,
      [ctx.demo.family],
    )).rows[0]!.id;

    // Extend Family A (الاصطناعي) with a sister for noura (female in-scope relative) and a distant branch (degree 5).
    const abdullahRec = await recordOf(P().abdullah!);
    const founderRec = await recordOf(P().founder!);
    const nouraRec = await recordOf(P().noura!);
    const fahdRec = await recordOf(P().fahd!);

    const layla = await createPerson(ctx.pool, {
      name: { given: 'ليلى', family: ctx.demo.family }, gender: 'f', life: 'alive', createdBy: null, groupId: familyAId,
    });
    await addRelation(ctx.pool, 'PARENT_OF', abdullahRec, layla.recordId, 'confirmed', null, null);

    const greatFounder = await createPerson(ctx.pool, {
      name: { given: 'راشد', family: ctx.demo.family }, gender: 'm', life: 'deceased', createdBy: null, groupId: familyAId,
    });
    await addRelation(ctx.pool, 'PARENT_OF', greatFounder.recordId, founderRec, 'confirmed', null, null);
    const aUncle = await createPerson(ctx.pool, {
      name: { given: 'منصور', family: ctx.demo.family }, gender: 'm', life: 'alive', createdBy: null, groupId: familyAId,
    });
    await addRelation(ctx.pool, 'PARENT_OF', greatFounder.recordId, aUncle.recordId, 'confirmed', null, null);
    const aDistantCousin = await createPerson(ctx.pool, {
      name: { given: 'تركي', family: ctx.demo.family }, gender: 'm', life: 'alive', createdBy: null, groupId: familyAId,
    });
    await addRelation(ctx.pool, 'PARENT_OF', aUncle.recordId, aDistantCousin.recordId, 'confirmed', null, null);

    // Create Family B (آل مثالي) and merge it into the SAME component_id via marriage & mother links (limited = false).
    const familyBId = (await ctx.pool.query<{ id: string }>(
      `insert into kin_group (kind, name) values ('family', 'آل مثالي') returning id`,
    )).rows[0]!.id;

    const addB = (given: string, gender: 'm' | 'f', life: 'alive' | 'deceased' = 'alive') =>
      createPerson(ctx.pool, { name: { given, family: 'آل مثالي' }, gender, life, createdBy: null, groupId: familyBId });

    const bGrandfather = await addB('حمد', 'm', 'deceased');
    const bFather = await addB('زيد', 'm', 'alive');
    const bUncle = await addB('ناصر', 'm', 'alive');
    const bDistantCousin = await addB('عمر', 'm', 'alive');
    const bHusband = await addB('سعيد', 'm', 'alive');
    const nouraChild = await addB('علي', 'm', 'alive');
    const bStepFather = await addB('بندر', 'm', 'alive');
    const maternalHalfBro = await addB('يوسف', 'm', 'alive');

    await addRelation(ctx.pool, 'PARENT_OF', bGrandfather.recordId, bFather.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', bGrandfather.recordId, bUncle.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', bGrandfather.recordId, bStepFather.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', bUncle.recordId, bDistantCousin.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'PARENT_OF', bFather.recordId, bHusband.recordId, 'confirmed', null, null);

    // Marriage link merging Family B into Family A's component_id (simulating pre-049/legacy cross-family merge).
    await addRelation(ctx.pool, 'SPOUSE_OF', bHusband.recordId, nouraRec, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', bHusband.recordId, nouraChild.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', nouraRec, nouraChild.recordId, 'confirmed', null, null, false);

    // Mother link creating a maternal half-brother in Family B within the same component_id.
    const maternalMother = await createPerson(ctx.pool, {
      name: { given: 'هند' }, gender: 'f', life: 'alive', createdBy: null,
    });
    await addRelation(ctx.pool, 'PARENT_OF', maternalMother.recordId, fahdRec, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', maternalMother.recordId, nouraRec, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'SPOUSE_OF', bStepFather.recordId, maternalMother.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', bStepFather.recordId, maternalHalfBro.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', maternalMother.recordId, maternalHalfBro.recordId, 'confirmed', null, null, false);

    // Verify all members of Family A and Family B now share one connected component_id.
    const comps = await ctx.pool.query<{ id: string; component_id: string }>(
      'select id, component_id from person where id = any($1::uuid[])',
      [[P().fahd, P().noura, bHusband.personId, nouraChild.personId, maternalHalfBro.personId, bDistantCousin.personId, aDistantCousin.personId]],
    );
    const distinctComps = new Set(comps.rows.map(r => r.component_id));
    expect(distinctComps.size).toBe(1);

    // Join accounts so every subject/viewer is registered and active.
    const abdullah = await joinPerson(P().abdullah!, 'إبراهيم');
    const fahd = await joinPerson(P().fahd!, 'عبدالله');
    const noura = await joinPerson(P().noura!, 'عبدالله');
    const laylaJoined = await joinPerson(layla.personId, 'عبدالله');
    const salman = await joinPerson(P().salman!, 'خالد');
    const aDistant = await joinPerson(aDistantCousin.personId, 'منصور');
    const bFatherJoined = await joinPerson(bFather.personId, 'حمد');
    const bHusbandJoined = await joinPerson(bHusband.personId, 'زيد');
    const nouraChildJoined = await joinPerson(nouraChild.personId, 'سعيد');
    const maternalHalfBroJoined = await joinPerson(maternalHalfBro.personId, 'بندر');
    const bDistant = await joinPerson(bDistantCousin.personId, 'ناصر');

    return {
      familyAId,
      familyBId,
      sharedComponentId: comps.rows[0]!.component_id,
      khalid: { personId: P().khalid!, accountId: ctx.demo.inviterAccountId },
      abdullah,
      fahd,
      noura,
      layla: laylaJoined,
      salman,
      aDistant,
      bFather: bFatherJoined,
      bUncleId: bUncle.personId,
      bHusband: bHusbandJoined,
      nouraChild: nouraChildJoined,
      maternalHalfBro: maternalHalfBroJoined,
      bDistant,
      maternalMotherId: maternalMother.personId,
    };
  }

  it('C0.2 kinship & inScope: connected across merged component, but inScope excludes distant cross-family relatives', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    // Kinship confirms connected=true across the merged component even for distant cross-family relatives.
    expect((await svc.kinship(f.fahd.personId, f.bDistant.personId)).connected).toBe(true);
    expect((await svc.kinship(f.noura.personId, f.bDistant.personId)).connected).toBe(true);

    // An unrelated isolated person is not connected.
    const stranger = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect((await svc.kinship(f.fahd.personId, stranger.personId)).connected).toBe(false);

    // inScope: true for same-lineage relatives (close and distant in Family A).
    expect(await svc.inScope(f.fahd.personId, f.khalid.personId)).toBe(true);
    expect(await svc.inScope(f.fahd.personId, f.salman.personId)).toBe(true);
    expect(await svc.inScope(f.fahd.personId, f.aDistant.personId)).toBe(true);

    // inScope: true for close non-lineage relatives (D-047: spouse, daughter's child, maternal half-brother).
    expect(await svc.inScope(f.noura.personId, f.bHusband.personId)).toBe(true);
    expect(await svc.inScope(f.noura.personId, f.nouraChild.personId)).toBe(true);
    expect(await svc.inScope(f.abdullah.personId, f.bHusband.personId)).toBe(true);
    expect(await svc.inScope(f.abdullah.personId, f.nouraChild.personId)).toBe(true);
    expect(await svc.inScope(f.fahd.personId, f.nouraChild.personId)).toBe(true);
    expect(await svc.inScope(f.fahd.personId, f.maternalHalfBro.personId)).toBe(true);

    // inScope: false for distant non-lineage relative in Family B despite sharing component_id.
    expect(await svc.inScope(f.fahd.personId, f.bDistant.personId)).toBe(false);
    expect(await svc.inScope(f.fahd.personId, f.bUncleId)).toBe(false);
    expect(await svc.inScope(f.noura.personId, f.bDistant.personId)).toBe(false);
    expect(await svc.inScope(f.bDistant.personId, f.fahd.personId)).toBe(false);
  });

  it('C0.2 seePerson: empty Set when out of scope (even lineage), enforces D-101 mahrams_women default & bidirectional block', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    // Out-of-scope cross-family distant relative: empty Set even for 'lineage'.
    const outOfScope1 = await svc.seePerson(f.fahd.personId, f.bDistant.personId, ['lineage', 'phone', 'city']);
    expect([...outOfScope1]).toEqual([]);
    const outOfScope2 = await svc.seePerson(f.bDistant.personId, f.noura.personId, ['lineage', 'phone', 'city']);
    expect([...outOfScope2]).toEqual([]);

    // In-scope D-101 default for women (noura has no explicit privacy_setting -> mahrams_women):
    // Brother (mahram), spouse, and woman in scope see lineage + phone + city.
    const byBrother = await svc.seePerson(f.fahd.personId, f.noura.personId, ['lineage', 'phone', 'city']);
    expect(byBrother).toEqual(new Set(['lineage', 'phone', 'city']));

    const byHusband = await svc.seePerson(f.bHusband.personId, f.noura.personId, ['lineage', 'phone', 'city']);
    expect(byHusband).toEqual(new Set(['lineage', 'phone', 'city']));

    const bySister = await svc.seePerson(f.layla.personId, f.noura.personId, ['lineage', 'phone', 'city']);
    expect(bySister).toEqual(new Set(['lineage', 'phone', 'city']));

    // Male paternal cousin (same lineage, in-scope, NOT mahram): sees lineage only, NOT phone/city.
    const byCousin = await svc.seePerson(f.khalid.personId, f.noura.personId, ['lineage', 'phone', 'city']);
    expect(byCousin).toEqual(new Set(['lineage']));

    // Bidirectional block when inScope is true: hides phone and city in both directions, leaving only lineage.
    await ctx.pool.query(
      'insert into block (blocker_account_id, blocked_account_id) values ($1, $2)',
      [f.fahd.accountId, f.noura.accountId],
    );
    expect(await svc.seePerson(f.fahd.personId, f.noura.personId, ['lineage', 'phone', 'city'])).toEqual(new Set(['lineage']));
    expect(await svc.seePerson(f.noura.personId, f.fahd.personId, ['lineage', 'phone', 'city'])).toEqual(new Set(['lineage']));

    // Reverse block direction (owner blocks close non-lineage spouse).
    await ctx.pool.query(
      'insert into block (blocker_account_id, blocked_account_id) values ($1, $2)',
      [f.noura.accountId, f.bHusband.accountId],
    );
    expect(await svc.seePerson(f.bHusband.personId, f.noura.personId, ['lineage', 'phone', 'city'])).toEqual(new Set(['lineage']));
    expect(await svc.seePerson(f.noura.personId, f.bHusband.personId, ['lineage', 'phone', 'city'])).toEqual(new Set(['lineage']));
  });

  it('C0.2 lineageMember: true only for active basis=lineage members of that kin_group', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    expect(await svc.lineageMember(f.abdullah.personId, f.familyAId)).toBe(true);
    expect(await svc.lineageMember(f.fahd.personId, f.familyAId)).toBe(true);
    expect(await svc.lineageMember(f.noura.personId, f.familyAId)).toBe(true);
    expect(await svc.lineageMember(f.salman.personId, f.familyAId)).toBe(true);

    // Non-lineage / other-family members in the same component_id are false for Family A.
    expect(await svc.lineageMember(f.bHusband.personId, f.familyAId)).toBe(false);
    expect(await svc.lineageMember(f.nouraChild.personId, f.familyAId)).toBe(false);
    expect(await svc.lineageMember(f.maternalHalfBro.personId, f.familyAId)).toBe(false);
    expect(await svc.lineageMember(f.bDistant.personId, f.familyAId)).toBe(false);

    // Explicit marriage-basis membership in Family A must also return false.
    const marriageOnly = await createPerson(ctx.pool, { name: { given: 'مها' }, gender: 'f', life: 'alive', createdBy: null });
    await ctx.pool.query(
      `insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')`,
      [marriageOnly.personId, f.familyAId],
    );
    expect(await svc.lineageMember(marriageOnly.personId, f.familyAId)).toBe(false);

    // Inactive lineage membership returns false.
    await ctx.pool.query(
      `update membership set status = 'inactive' where person_id = $1 and group_id = $2`,
      [f.salman.personId, f.familyAId],
    );
    expect(await svc.lineageMember(f.salman.personId, f.familyAId)).toBe(false);
  });

  it('C0.2 / FB-AC01 familyService: verified requires lineage membership; close allows D-047 close non-lineage unless blocked or out-of-scope', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    const verifiedItem = { authorAccountId: f.noura.accountId, authorPersonId: f.noura.personId, audience: 'verified' as const };
    expect(await svc.familyService(f.fahd.accountId, f.familyAId, verifiedItem)).toBe(true);
    expect(await svc.familyService(f.salman.accountId, f.familyAId, verifiedItem)).toBe(true);
    expect(await svc.familyService(f.bHusband.accountId, f.familyAId, verifiedItem)).toBe(false);
    expect(await svc.familyService(f.nouraChild.accountId, f.familyAId, verifiedItem)).toBe(false);
    expect(await svc.familyService(f.maternalHalfBro.accountId, f.familyAId, verifiedItem)).toBe(false);
    expect(await svc.familyService(f.bDistant.accountId, f.familyAId, verifiedItem)).toBe(false);

    const closeItem = { authorAccountId: f.noura.accountId, authorPersonId: f.noura.personId, audience: 'close' as const };
    // Family A close relatives (brother fahd, first cousin khalid) allowed; degree-5 salman denied.
    expect(await svc.familyService(f.fahd.accountId, f.familyAId, closeItem)).toBe(true);
    expect(await svc.familyService(f.khalid.accountId, f.familyAId, closeItem)).toBe(true);
    expect(await svc.familyService(f.salman.accountId, f.familyAId, closeItem)).toBe(false);

    // In-scope non-lineage close relatives (spouse, daughter's child, maternal half-brother) allowed for audience='close'.
    expect(await svc.familyService(f.bHusband.accountId, f.familyAId, closeItem)).toBe(true);
    expect(await svc.familyService(f.nouraChild.accountId, f.familyAId, closeItem)).toBe(true);
    expect(await svc.familyService(f.maternalHalfBro.accountId, f.familyAId, closeItem)).toBe(true);

    // Out-of-scope distant cross-family relative denied.
    expect(await svc.familyService(f.bDistant.accountId, f.familyAId, closeItem)).toBe(false);

    // Blocked close relative denied in both directions.
    await ctx.pool.query(
      'insert into block (blocker_account_id, blocked_account_id) values ($1, $2)',
      [f.bHusband.accountId, f.noura.accountId],
    );
    expect(await svc.familyService(f.bHusband.accountId, f.familyAId, closeItem)).toBe(false);

    await ctx.pool.query(
      'insert into block (blocker_account_id, blocked_account_id) values ($1, $2)',
      [f.noura.accountId, f.fahd.accountId],
    );
    expect(await svc.familyService(f.fahd.accountId, f.familyAId, closeItem)).toBe(false);
    expect(await svc.familyService(f.fahd.accountId, f.familyAId, verifiedItem)).toBe(false);
  });

  it('C0.2 adminOf: true only for Family A active family_moderator who is a Family A lineage member', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    // Assign abdullah as active moderator of Family A, and bFather as active moderator of Family B.
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values
         ($1, 'family_moderator', 'group', $2),
         ($3, 'family_moderator', 'group', $4)`,
      [f.abdullah.accountId, f.familyAId, f.bFather.accountId, f.familyBId],
    );

    expect(await svc.adminOf(f.abdullah.accountId, f.familyAId, 'moderator')).toBe(true);
    expect(await svc.adminOf(f.abdullah.accountId, f.familyBId, 'moderator')).toBe(false);
    expect(await svc.adminOf(f.bFather.accountId, f.familyAId, 'moderator')).toBe(false);
    expect(await svc.adminOf(f.bFather.accountId, f.familyBId, 'moderator')).toBe(true);
    expect(await svc.adminOf(f.fahd.accountId, f.familyAId, 'moderator')).toBe(false);

    // Ended assignment is denied; non-lineage moderator on Family A is also denied.
    await ctx.pool.query(
      `update role_assignment set ends = now() - interval '1 minute' where account_id = $1 and scope_id = $2`,
      [f.abdullah.accountId, f.familyAId],
    );
    expect(await svc.adminOf(f.abdullah.accountId, f.familyAId, 'moderator')).toBe(false);

    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`,
      [f.bHusband.accountId, f.familyAId],
    );
    expect(await svc.adminOf(f.bHusband.accountId, f.familyAId, 'moderator')).toBe(false);
  });

  it('C0.2 appEligible: returns Family A for lineage members, excludes spouses/non-lineage, and flags cyclic parent_group_id', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    const fahdRes = await svc.appEligible(f.fahd.personId);
    expect(fahdRes.hierarchy_corrupt).toBe(false);
    expect(fahdRes.groups.map((g: { id: string }) => g.id)).toContain(f.familyAId);
    expect(fahdRes.groups.map((g: { id: string }) => g.id)).not.toContain(f.familyBId);

    const nouraRes = await svc.appEligible(f.noura.personId);
    expect(nouraRes.hierarchy_corrupt).toBe(false);
    expect(nouraRes.groups.map((g: { id: string }) => g.id)).toContain(f.familyAId);
    expect(nouraRes.groups.map((g: { id: string }) => g.id)).not.toContain(f.familyBId);

    // Spouse and daughter's child belong to Family B, never Family A.
    const husbandRes = await svc.appEligible(f.bHusband.personId);
    expect(husbandRes.hierarchy_corrupt).toBe(false);
    expect(husbandRes.groups.map((g: { id: string }) => g.id)).not.toContain(f.familyAId);

    const childRes = await svc.appEligible(f.nouraChild.personId);
    expect(childRes.hierarchy_corrupt).toBe(false);
    expect(childRes.groups.map((g: { id: string }) => g.id)).not.toContain(f.familyAId);

    // Marriage-only member on Family A has no eligible app.
    const marriageOnly = await createPerson(ctx.pool, { name: { given: 'سلمى' }, gender: 'f', life: 'alive', createdBy: null });
    await ctx.pool.query(
      `insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')`,
      [marriageOnly.personId, f.familyAId],
    );
    const marriageRes = await svc.appEligible(marriageOnly.personId);
    expect(marriageRes.hierarchy_corrupt).toBe(false);
    expect(marriageRes.groups).toEqual([]);

    // Cyclic parent_group_id hierarchy: must terminate without throwing or looping and flag hierarchy_corrupt = true.
    const fakhdhCycle = (await ctx.pool.query<{ id: string }>(
      `insert into kin_group (kind, name) values ('fakhdh', 'فخذ دوري') returning id`,
    )).rows[0]!.id;
    const tribeCycle = (await ctx.pool.query<{ id: string }>(
      `insert into kin_group (kind, name, parent_group_id) values ('tribe', 'قبيلة دورية', $1) returning id`,
      [fakhdhCycle],
    )).rows[0]!.id;
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [tribeCycle, fakhdhCycle]);
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [fakhdhCycle, f.familyAId]);

    const cyclicRes = await svc.appEligible(f.fahd.personId);
    expect(cyclicRes.hierarchy_corrupt).toBe(true);
    expect(cyclicRes.groups.map((g: { id: string }) => g.id)).not.toContain(fakhdhCycle);
    expect(cyclicRes.groups.map((g: { id: string }) => g.id)).not.toContain(tribeCycle);
  });

  it('Stage 1 067_wp0_access_family_id.sql: adds nullable uuid family_id on post, gathering, direct_help, timeline_share and backfills safely without mutating person.component_id or relation', async () => {
    // 1. Verify migrated schema columns via information_schema.columns.
    const cols = await ctx.pool.query<{ table_name: string; column_name: string; is_nullable: string; data_type: string }>(
      `select table_name, column_name, is_nullable, data_type
         from information_schema.columns
        where table_schema = 'public'
          and table_name = any($1::text[])
          and column_name = 'family_id'
        order by table_name`,
      [['post', 'gathering', 'direct_help', 'timeline_share']],
    );
    expect(cols.rows).toEqual([
      { table_name: 'direct_help', column_name: 'family_id', is_nullable: 'YES', data_type: 'uuid' },
      { table_name: 'gathering', column_name: 'family_id', is_nullable: 'YES', data_type: 'uuid' },
      { table_name: 'post', column_name: 'family_id', is_nullable: 'YES', data_type: 'uuid' },
      { table_name: 'timeline_share', column_name: 'family_id', is_nullable: 'YES', data_type: 'uuid' },
    ]);

    // 2. Test pre-067 -> 067 backfill on seeded rows (lineage author vs no-family author sharing the same component_id).
    const migDir = migrationsDir();
    const allMigrations = readdirSync(migDir).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort();
    expect(allMigrations).toContain('067_wp0_access_family_id.sql');

    const pre067Dir = mkdtempSync(join(tmpdir(), 'wp0-pre067-'));
    try {
      for (const name of allMigrations.filter(f => f < '067_')) {
        copyFileSync(join(migDir, name), join(pre067Dir, name));
      }

      await ctx.pool.query('drop schema public cascade; create schema public;');
      await migrate(ctx.pool, pre067Dir);

      // Re-seed two-family merged graph + a no-family author sharing the same component_id.
      const { seedDemo } = await import('../src/dev/seed-demo');
      const demo = await seedDemo(ctx.pool);
      const familyAId = (await ctx.pool.query<{ id: string }>(
        `select id from kin_group where kind = 'family' and name = $1 limit 1`,
        [demo.family],
      )).rows[0]!.id;

      const fahdAcc = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      await ctx.pool.query('update person set account_id = $1 where id = $2', [fahdAcc, demo.persons.fahd]);
      const fahdRec = await recordOf(demo.persons.fahd!);

      const noFamilyAuthor = await createPerson(ctx.pool, {
        name: { given: 'سلمى' }, gender: 'f', life: 'alive', createdBy: null,
      });
      const noFamilyAcc = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      await ctx.pool.query('update person set account_id = $1 where id = $2', [noFamilyAcc, noFamilyAuthor.personId]);
      await addRelation(ctx.pool, 'SPOUSE_OF', fahdRec, noFamilyAuthor.recordId, 'confirmed', null, null, false);

      const compId = (await ctx.pool.query<{ component_id: string }>(
        'select component_id from person where id = $1',
        [demo.persons.fahd],
      )).rows[0]!.component_id;

      // Seed rows in all 4 tables before 067 runs.
      const lineagePostId = (await ctx.pool.query<{ id: string }>(
        `insert into post (author_account_id, author_person_id, component_id, kind, body, audience, state, published_at)
         values ($1, $2, $3, 'text', 'خبر من آل الاصطناعي', 'verified', 'published', now()) returning id`,
        [fahdAcc, demo.persons.fahd, compId],
      )).rows[0]!.id;
      const noFamPostId = (await ctx.pool.query<{ id: string }>(
        `insert into post (author_account_id, author_person_id, component_id, kind, body, audience, state, published_at)
         values ($1, $2, $3, 'text', 'خبر بدون عائلة', 'verified', 'published', now()) returning id`,
        [noFamilyAcc, noFamilyAuthor.personId, compId],
      )).rows[0]!.id;

      const lineageGathId = (await ctx.pool.query<{ id: string }>(
        `insert into gathering (component_id, organizer_account_id, organizer_person_id, kind, title, target)
         values ($1, $2, $3, 'gathering', 'لقاء العائلة', '{}'::jsonb) returning id`,
        [compId, fahdAcc, demo.persons.fahd],
      )).rows[0]!.id;
      const noFamGathId = (await ctx.pool.query<{ id: string }>(
        `insert into gathering (component_id, organizer_account_id, organizer_person_id, kind, title, target)
         values ($1, $2, $3, 'gathering', 'لقاء عام', '{}'::jsonb) returning id`,
        [compId, noFamilyAcc, noFamilyAuthor.personId],
      )).rows[0]!.id;

      const lineageHelpId = (await ctx.pool.query<{ id: string }>(
        `insert into direct_help (component_id, requester_account_id, requester_person_id, biller, ref_ct, ref_iv, ref_tag, amount_sar, audience)
         values ($1, $2, $3, 'كهرباء', decode('01', 'hex'), decode('02', 'hex'), decode('03', 'hex'), 150.00, 'verified') returning id`,
        [compId, fahdAcc, demo.persons.fahd],
      )).rows[0]!.id;
      const noFamHelpId = (await ctx.pool.query<{ id: string }>(
        `insert into direct_help (component_id, requester_account_id, requester_person_id, biller, ref_ct, ref_iv, ref_tag, amount_sar, audience)
         values ($1, $2, $3, 'مياه', decode('01', 'hex'), decode('02', 'hex'), decode('03', 'hex'), 90.00, 'verified') returning id`,
        [compId, noFamilyAcc, noFamilyAuthor.personId],
      )).rows[0]!.id;

      const lineageShareId = (await ctx.pool.query<{ id: string }>(
        `insert into timeline_share (source_kind, source_id, author_account_id, component_id, audience)
         values ('gathering', $1, $2, $3, 'verified') returning id`,
        [lineageGathId, fahdAcc, compId],
      )).rows[0]!.id;
      const noFamShareId = (await ctx.pool.query<{ id: string }>(
        `insert into timeline_share (source_kind, source_id, author_account_id, component_id, audience)
         values ('gathering', $1, $2, $3, 'verified') returning id`,
        [noFamGathId, noFamilyAcc, compId],
      )).rows[0]!.id;

      // Snapshot person.component_id and relation rows prior to 067.
      const beforePersons = (await ctx.pool.query('select id, component_id from person order by id')).rows;
      const beforeRelations = (await ctx.pool.query('select id, type, from_record, to_record, status from relation order by id')).rows;

      // Apply 067_wp0_access_family_id.sql.
      const applied = await migrate(ctx.pool);
      expect(applied).toContain('067_wp0_access_family_id.sql');

      // Lineage author rows are backfilled to familyAId; no-family author rows remain NULL.
      const checkFamily = async (table: string, lineageRowId: string, noFamRowId: string) => {
        const lRow = await ctx.pool.query<{ family_id: string | null }>(`select family_id from ${table} where id = $1`, [lineageRowId]);
        const nRow = await ctx.pool.query<{ family_id: string | null }>(`select family_id from ${table} where id = $1`, [noFamRowId]);
        expect(lRow.rows[0]!.family_id, `${table} lineage row`).toBe(familyAId);
        expect(nRow.rows[0]!.family_id, `${table} no-family row`).toBeNull();
      };
      await checkFamily('post', lineagePostId, noFamPostId);
      await checkFamily('gathering', lineageGathId, noFamGathId);
      await checkFamily('direct_help', lineageHelpId, noFamHelpId);
      await checkFamily('timeline_share', lineageShareId, noFamShareId);

      // Nullable integrity: inserting new rows with family_id = null still succeeds.
      await ctx.pool.query(
        `insert into post (author_account_id, author_person_id, component_id, family_id, kind, body, audience, state, published_at)
         values ($1, $2, $3, null, 'text', 'منشور جديد بدون عائلة', 'verified', 'published', now())`,
        [noFamilyAcc, noFamilyAuthor.personId, compId],
      );

      // Graph integrity: zero mutation to person.component_id or relation rows.
      const afterPersons = (await ctx.pool.query('select id, component_id from person order by id')).rows;
      const afterRelations = (await ctx.pool.query('select id, type, from_record, to_record, status from relation order by id')).rows;
      expect(afterPersons).toEqual(beforePersons);
      expect(afterRelations).toEqual(beforeRelations);
    } finally {
      rmSync(pre067Dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('Stage 1 review regressions: mahrams_women ignores profile_audience, null familyId checks author lineage, treasurer/super_admin adminOf, E3 father guards', async () => {
    const f = await setupMergedFamilies();
    const svc = access();

    // Critical fix #1: even if noura sets profile_audience='verified', an item with audience='mahrams_women' must still deny non-mahram cousin khalid!
    await ctx.pool.query(
      `insert into privacy_setting (person_id, profile_audience) values ($1, 'verified')
       on conflict (person_id) do update set profile_audience = 'verified'`,
      [f.noura.personId],
    );
    const womenItem = { authorAccountId: f.noura.accountId, authorPersonId: f.noura.personId, audience: 'mahrams_women' as const };
    expect(await svc.familyService(f.fahd.accountId, f.familyAId, womenItem)).toBe(true); // brother
    expect(await svc.familyService(f.bHusband.accountId, f.familyAId, womenItem)).toBe(true); // husband
    expect(await svc.familyService(f.layla.accountId, f.familyAId, womenItem)).toBe(true); // sister
    expect(await svc.familyService(f.khalid.accountId, f.familyAId, womenItem)).toBe(false); // male cousin denied!

    // High fix #2: verified item with null familyId from non-lineage bHusband cannot be read as Family A even by Family A lineage member!
    expect(await svc.familyService(f.fahd.accountId, f.familyAId, { authorAccountId: f.bHusband.accountId, authorPersonId: f.bHusband.personId, audience: 'verified', familyId: null })).toBe(false);

    // High fix #4: treasurer uses fund.group_id = familyGroupId.
    const fundId = (await ctx.pool.query<{ id: string }>(
      `insert into fund (group_id, legal_name, status) values ($1, 'صندوق العائلة', 'draft') returning id`,
      [f.familyAId],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'fund_treasurer', 'fund', $2)`,
      [f.fahd.accountId, fundId],
    );
    expect(await svc.adminOf(f.fahd.accountId, f.familyAId, 'treasurer')).toBe(true);
    expect(await svc.adminOf(f.fahd.accountId, f.familyBId, 'treasurer')).toBe(false);

    // High fix #5: E3 unconfirmed paternal link blocks appEligible even with lineage membership.
    const pendingSon = await createPerson(ctx.pool, {
      name: { given: 'وليد', family: ctx.demo.family }, gender: 'm', life: 'alive', createdBy: null, groupId: f.familyAId,
    });
    const fahdRec = await recordOf(f.fahd.personId);
    await addRelation(ctx.pool, 'PARENT_OF', fahdRec, pendingSon.recordId, 'unconfirmed', null, null);
    const pendElig = await svc.appEligible(pendingSon.personId);
    expect(pendElig.groups).toEqual([]);
  });
});

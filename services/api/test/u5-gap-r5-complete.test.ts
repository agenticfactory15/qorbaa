import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccessService } from '../src/access/access.service';
import { migrate, migrationsDir } from '../src/db/db';
import { FamilyAppsService } from '../src/family-apps/family-apps.service';
import { InvitesService } from '../src/invites/invites.service';
import { KinshipService } from '../src/kinship/kinship.service';
import { addRelation, createPerson } from '../src/persons/persons';
import { hiddenFrom, seesWoman } from '../src/policy/presence';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Independent D-273 Acceptance-Test-First suite for Owner Decision U-5:
// - U-5(a) Protected identity (no same_name / add-options ID or existence leak for hidden living women)
// - U-5(b) Cross-family privacy (presence.ts hiddenFrom/seesWoman + AccessService cross-family bridge)
// - U-5(c) Complete GAP-R5 / #223 centralized access control + E3 consolidation + static guardrails.
// Synthetic data only (D-057).

const SRC_ROOT = join(__dirname, '..', 'src');
const WEB_ROOT = join(__dirname, '..', '..', '..', 'apps', 'web', 'src');

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('U-5 static guardrails & contracts (no DB)', () => {
  it('U-5(a) TreeActions / AddRelativeSheet does not rely on hidden personId or same.hidden for same_name', () => {
    const src = readFileSync(join(WEB_ROOT, 'tree', 'TreeActions.tsx'), 'utf8');
    expect(src).not.toMatch(/err\.detail\.hidden/);
    expect(src).not.toMatch(/same\.hidden/);
    expect(src).not.toContain('ولا تظهر لك حسب إعداد خصوصيتها');
  });

  it('U-5(c) E3 consolidation: FamilyAppsService & PushService delegate to AccessService.appEligible without duplicate CTE', () => {
    const src = readFileSync(join(SRC_ROOT, 'family-apps', 'family-apps.service.ts'), 'utf8');
    expect(src).toMatch(/appEligible\s*\(/);
    expect(src).not.toMatch(/with\s+recursive\s+base_fam/i);
    expect(src).not.toMatch(/from\s+verification_case/i);

    const pushSrc = readFileSync(join(SRC_ROOT, 'push', 'push.service.ts'), 'utf8');
    expect(pushSrc).toMatch(/this\.access\.appEligible\s*\(/);
    expect(pushSrc).not.toMatch(/with\s+recursive\s+base_fam/i);
  });

  it('U-5(c) GAP-R5 static guardrail: zero component_id / componentOf in protected service modules', () => {
    const forbiddenDirs = [
      'feed',
      'messages',
      'gatherings',
      'ihsan',
      'games',
      'timeline',
      'policy',
      'moderation',
      'catalog',
      'changes',
      'relatives',
      'family-apps',
      'tree',
    ];
    const violations: string[] = [];
    for (const dir of forbiddenDirs) {
      for (const file of collectTsFiles(join(SRC_ROOT, dir))) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (/\b(component_id|componentOf)\b/.test(line)) {
            violations.push(`${file.replace(SRC_ROOT, 'src')}:${idx + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(violations).toEqual([]);
  });
});

describe.skipIf(!testUrl)('U-5 Protected identity, Cross-family privacy & GAP-R5 completion (D-273)', () => {
  const ctx = {} as Ctx;
  let prevFamilyAppsEnabled: string | undefined;
  let prevAppOrigin: string | undefined;

  beforeAll(async () => {
    prevFamilyAppsEnabled = process.env.FAMILY_APPS_ENABLED;
    prevAppOrigin = process.env.APP_ORIGIN;
    process.env.FAMILY_APPS_ENABLED = '1';
    process.env.APP_ORIGIN = 'https://qurba.test';
    Object.assign(ctx, await startApp());
  });

  afterAll(async () => {
    await ctx.app?.close();
    if (prevFamilyAppsEnabled === undefined) delete process.env.FAMILY_APPS_ENABLED;
    else process.env.FAMILY_APPS_ENABLED = prevFamilyAppsEnabled;
    if (prevAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevAppOrigin;
  });

  beforeEach(async () => {
    ctx.demo = await resetDb(ctx.pool);
  });

  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const access = () => ctx.app.get(AccessService);
  const kinshipSvc = () => ctx.app.get(KinshipService);
  const familyAppsSvc = () => ctx.app.get(FamilyAppsService);

  async function recordOf(personId: string): Promise<string> {
    const r = await ctx.pool.query<{ id: string }>(
      'select id from person_record where person_id = $1 order by created_at limit 1',
      [personId],
    );
    return r.rows[0]!.id;
  }

  async function joinPerson(personId: string, fatherName: string): Promise<{ personId: string; accountId: string; cookie: string }> {
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, personId, 'عضو');
    const info = (await http().get(`/api/invites/${token}`)).body as { checkWith?: string };
    // D-279: if inviter (خالد) is the person's father (e.g. salman), the check asks for the grandfather (سعد).
    const answer = info.checkWith === 'grandfather' && fatherName === 'خالد' ? 'سعد' : fatherName;
    const res = await http().post(`/api/invites/${token}/verify`).send({ fatherName: answer });
    if (!res.body.verified) throw new Error(`could not verify person ${personId} with answer ${answer}`);
    const row = await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [personId]);
    return {
      personId,
      accountId: row.rows[0]!.account_id,
      cookie: String(res.headers['set-cookie']).split(';')[0]!,
    };
  }

  async function addViaFlow(cookie: string, targetPersonId: string, body: Record<string, unknown>) {
    const pv = await http().post(`/api/persons/${targetPersonId}/relatives/preview`).set('cookie', cookie).send(body);
    expect(pv.status).toBe(200);
    expect(typeof pv.body.fingerprint).toBe('string');
    return http()
      .post(`/api/persons/${targetPersonId}/relatives`)
      .set('cookie', cookie)
      .send({ ...body, confirm: true, fingerprint: pv.body.fingerprint });
  }

  async function setupMergedFamilies() {
    const familyAId = (await ctx.pool.query<{ id: string }>(
      `select id from kin_group where kind = 'family' and name = $1 limit 1`,
      [ctx.demo.family],
    )).rows[0]!.id;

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

    // Marriage & child bridge merging Family B into Family A's component_id (limited = false).
    await addRelation(ctx.pool, 'SPOUSE_OF', bHusband.recordId, nouraRec, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', bHusband.recordId, nouraChild.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', nouraRec, nouraChild.recordId, 'confirmed', null, null, false);

    // Mother link creating maternal half-brother in Family B within the same component_id.
    const maternalMother = await createPerson(ctx.pool, {
      name: { given: 'هند' }, gender: 'f', life: 'alive', createdBy: null,
    });
    await addRelation(ctx.pool, 'PARENT_OF', maternalMother.recordId, fahdRec, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', maternalMother.recordId, nouraRec, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'SPOUSE_OF', bStepFather.recordId, maternalMother.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', bStepFather.recordId, maternalHalfBro.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', maternalMother.recordId, maternalHalfBro.recordId, 'confirmed', null, null, false);

    const comps = await ctx.pool.query<{ id: string; component_id: string }>(
      'select id, component_id from person where id = any($1::uuid[])',
      [[P().fahd, P().noura, bHusband.personId, nouraChild.personId, maternalHalfBro.personId, bDistantCousin.personId, aDistantCousin.personId]],
    );
    expect(new Set(comps.rows.map(r => r.component_id)).size).toBe(1);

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
      bHusband: bHusbandJoined,
      nouraChild: nouraChildJoined,
      maternalHalfBro: maternalHalfBroJoined,
      bDistant,
    };
  }

  // ────────────── U-5(a): Protected identity ──────────────

  it('U-5(a): same_name matching a hidden living woman does not leak same_name, personId, or hidden:true on preview or save; visible match still triggers same_name', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman', 'خالد');

    // 1. Salman (non-mahram cousin, not creator) cannot see Noura's name via hiddenFrom.
    // Adding daughter 'نورة' to Abdullah MUST NOT return same_name, P().noura, or hidden: true.
    const daughterPayload = { relation: 'daughter', name: { given: 'نورة' }, alive: true, options: { match: 'search' } };
    const pv = await http().post(`/api/persons/${P().abdullah}/relatives/preview`).set('cookie', salman).send(daughterPayload);
    expect(pv.status).toBe(200);
    expect(pv.body.outcome).toBe('will_create');
    expect(typeof pv.body.fingerprint).toBe('string');
    expect(pv.body.personId).toBeUndefined();
    expect(JSON.stringify(pv.body)).not.toContain('same_name');
    expect(JSON.stringify(pv.body)).not.toContain(P().noura!);
    expect(JSON.stringify(pv.body)).not.toContain('"hidden":true');

    const saved = await http()
      .post(`/api/persons/${P().abdullah}/relatives`)
      .set('cookie', salman)
      .send({ ...daughterPayload, confirm: true, fingerprint: pv.body.fingerprint });
    expect(saved.status).toBe(200);
    expect(typeof saved.body.personId).toBe('string');
    expect(saved.body.personId).not.toBe(P().noura);
    expect(JSON.stringify(saved.body)).not.toContain('same_name');
    expect(JSON.stringify(saved.body)).not.toContain(P().noura!);

    // 2. Fahd adds a living wife 'مريم' to Abdullah (not created by Salman, hidden from Salman).
    const addMaryam = await addViaFlow(fahd, P().abdullah!, {
      relation: 'wife', name: { given: 'مريم' }, alive: true, options: { match: 'new' },
    });
    expect(addMaryam.status).toBe(200);
    const maryamId = addMaryam.body.personId as string;

    // Salman adding wife 'مريم' to Abdullah MUST NOT leak Maryam's existence or personId.
    const wifePayload = { relation: 'wife', name: { given: 'مريم' }, alive: true, options: { match: 'search' } };
    const wifePv = await http().post(`/api/persons/${P().abdullah}/relatives/preview`).set('cookie', salman).send(wifePayload);
    expect(wifePv.status).toBe(200);
    expect(wifePv.body.outcome).toBe('will_create');
    expect(typeof wifePv.body.fingerprint).toBe('string');
    expect(JSON.stringify(wifePv.body)).not.toContain('same_name');
    expect(JSON.stringify(wifePv.body)).not.toContain(maryamId);
    expect(JSON.stringify(wifePv.body)).not.toContain('"hidden":true');

    const wifeSaved = await http()
      .post(`/api/persons/${P().abdullah}/relatives`)
      .set('cookie', salman)
      .send({ ...wifePayload, confirm: true, fingerprint: wifePv.body.fingerprint });
    expect(wifeSaved.status).toBe(200);
    expect(wifeSaved.body.personId).not.toBe(maryamId);

    // 3. Visible same-name match: Fahd (Noura's brother, can see her) adding daughter 'نورة' to Abdullah STILL triggers same_name.
    const visiblePv = await http().post(`/api/persons/${P().abdullah}/relatives/preview`).set('cookie', fahd).send(daughterPayload);
    expect(visiblePv.status).toBe(200);
    expect(visiblePv.body.outcome).toBe('already_linked');
    expect(visiblePv.body.reason).toMatchObject({ error: 'same_name', personId: P().noura, hidden: false });
  });

  it('U-5(a): GET /api/persons/:id/add-options does not leak hidden mother.personId or hidden woman count', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman', 'خالد');

    // Fahd adds living wife 'سارة' to Abdullah and sets her as Fahd's mother, plus second wife 'هند'.
    const saraRes = await addViaFlow(fahd, P().abdullah!, {
      relation: 'wife', name: { given: 'سارة' }, alive: true, options: { match: 'new' },
    });
    expect(saraRes.status).toBe(200);
    const saraId = saraRes.body.personId as string;
    await http().put(`/api/persons/${P().fahd}/mother`).set('cookie', fahd).send({ personId: saraId }).expect(200);

    const hindRes = await addViaFlow(fahd, P().abdullah!, {
      relation: 'wife', name: { given: 'هند' }, alive: true, options: { match: 'new' },
    });
    expect(hindRes.status).toBe(200);
    const hindId = hindRes.body.personId as string;

    // Non-mahram Salman inspects Fahd's add-options: MUST NOT leak saraId, hindId, or hidden count > 0.
    const fahdOptsSalman = await http().get(`/api/persons/${P().fahd}/add-options`).set('cookie', salman).expect(200);
    expect(fahdOptsSalman.body.mother?.personId).not.toBe(saraId);
    expect(fahdOptsSalman.body.hidden ?? 0).toBe(0);
    expect(fahdOptsSalman.body.otherWivesOfFather ?? []).toEqual([]);
    expect(JSON.stringify(fahdOptsSalman.body)).not.toContain(saraId);
    expect(JSON.stringify(fahdOptsSalman.body)).not.toContain(hindId);

    // Non-mahram Salman inspects Abdullah's add-options: MUST NOT leak Noura or hidden count > 0.
    const abdOptsSalman = await http().get(`/api/persons/${P().abdullah}/add-options`).set('cookie', salman).expect(200);
    expect(abdOptsSalman.body.hidden ?? 0).toBe(0);
    expect(JSON.stringify(abdOptsSalman.body.existingByCategory?.daughter ?? [])).not.toContain(P().noura!);
    expect(JSON.stringify(abdOptsSalman.body)).not.toContain(P().noura!);
    expect(JSON.stringify(abdOptsSalman.body)).not.toContain('نورة');

    // Mahram Fahd still sees his mother and father's other wife properly.
    const fahdOptsFahd = await http().get(`/api/persons/${P().fahd}/add-options`).set('cookie', fahd).expect(200);
    expect(fahdOptsFahd.body.mother).toEqual({ personId: saraId, name: 'سارة' });
    expect(fahdOptsFahd.body.otherWivesOfFather).toEqual([{ personId: hindId, name: 'هند' }]);
  });

  // ────────────── U-5(b): Cross-family privacy ──────────────

  it('U-5(b): hiddenFrom and seesWoman treat unrelated cross-family women as hidden even with presence=verified and female viewer; bridged cross-family access preserved', async () => {
    await verified(ctx, 'fahd');
    await verified(ctx, 'noura');

    const familyBId = (await ctx.pool.query<{ id: string }>(
      `insert into kin_group (kind, name) values ('family', 'آل مثال') returning id`,
    )).rows[0]!.id;

    // Two unrelated living women in Family B: one with default mahrams_women, one with explicit verified presence.
    const crossWomanDefault = await createPerson(ctx.pool, {
      name: { given: 'زينب', family: 'آل مثال' }, gender: 'f', life: 'alive', createdBy: null, groupId: familyBId,
    });
    const crossWomanVerified = await createPerson(ctx.pool, {
      name: { given: 'أمل', family: 'آل مثال' }, gender: 'f', life: 'alive', createdBy: null, groupId: familyBId,
    });
    await ctx.pool.query(
      `insert into privacy_setting (person_id, presence_audience) values ($1, 'verified')
       on conflict (person_id) do update set presence_audience = 'verified'`,
      [crossWomanVerified.personId],
    );

    const fahdKin = (await kinshipSvc().engineFor(P().fahd!))!;
    const nouraKin = (await kinshipSvc().engineFor(P().noura!))!;

    // hiddenFrom MUST mark disconnected cross-family women as hidden even with presence='verified' and female viewer!
    const hiddenForFahd = await hiddenFrom(ctx.pool, fahdKin, P().fahd!, [
      crossWomanDefault.personId,
      crossWomanVerified.personId,
    ]);
    expect(hiddenForFahd.has(crossWomanDefault.personId)).toBe(true);
    expect(hiddenForFahd.has(crossWomanVerified.personId)).toBe(true);

    const hiddenForNoura = await hiddenFrom(ctx.pool, nouraKin, P().noura!, [
      crossWomanDefault.personId,
      crossWomanVerified.personId,
    ]);
    expect(hiddenForNoura.has(crossWomanDefault.personId)).toBe(true);
    expect(hiddenForNoura.has(crossWomanVerified.personId)).toBe(true);

    // seesWoman MUST return false for disconnected/missing women across all audiences, even for female viewer!
    expect(seesWoman(nouraKin, P().noura!, crossWomanVerified.personId, 'verified')).toBe(false);
    expect(seesWoman(nouraKin, P().noura!, crossWomanDefault.personId, 'mahrams_women')).toBe(false);
    expect(seesWoman(nouraKin, P().noura!, crossWomanVerified.personId, 'close')).toBe(false);
    expect(seesWoman(fahdKin, P().fahd!, crossWomanVerified.personId, 'verified')).toBe(false);
    expect(seesWoman(fahdKin, P().fahd!, crossWomanDefault.personId, 'mahrams_women')).toBe(false);

    // Legitimate cross-family close/mahram bridge (limited = true, distinct component_ids) preserves authorized access.
    const bFather = await createPerson(ctx.pool, {
      name: { given: 'زيد', family: 'آل مثال' }, gender: 'm', life: 'alive', createdBy: null, groupId: familyBId,
    });
    const bHusband = await createPerson(ctx.pool, {
      name: { given: 'سعيد', family: 'آل مثال' }, gender: 'm', life: 'alive', createdBy: null, groupId: familyBId,
    });
    const nouraChild = await createPerson(ctx.pool, {
      name: { given: 'علي', family: 'آل مثال' }, gender: 'm', life: 'alive', createdBy: null, groupId: familyBId,
    });
    await addRelation(ctx.pool, 'PARENT_OF', bFather.recordId, bHusband.recordId, 'confirmed', null, null);
    await addRelation(ctx.pool, 'SPOUSE_OF', bHusband.recordId, await recordOf(P().noura!), 'confirmed', null, null, true);
    await addRelation(ctx.pool, 'PARENT_OF', bHusband.recordId, nouraChild.recordId, 'confirmed', null, null, false);
    await addRelation(ctx.pool, 'PARENT_OF', await recordOf(P().noura!), nouraChild.recordId, 'confirmed', null, null, true);

    const bHusbandJoined = await joinPerson(bHusband.personId, 'زيد');
    await joinPerson(nouraChild.personId, 'سعيد');

    const svc = access();
    expect(await svc.inScope(bHusbandJoined.personId, P().noura!)).toBe(true);
    expect(await svc.inScope(P().noura!, bHusbandJoined.personId)).toBe(true);
    expect(await svc.inScope(P().fahd!, nouraChild.personId)).toBe(true);
    expect(await svc.seePerson(bHusbandJoined.personId, P().noura!, ['lineage', 'phone', 'city'])).toEqual(
      new Set(['lineage', 'phone', 'city']),
    );
    expect(await svc.inScope(P().noura!, crossWomanVerified.personId)).toBe(false);
    expect([...(await svc.seePerson(crossWomanVerified.personId, P().noura!, ['lineage', 'phone', 'city']))]).toEqual([]);
  });

  // ────────────── U-5(c): E3 runtime consolidation ──────────────

  it('U-5(c) E3 runtime: FamilyAppsService.eligibility matches AccessService.appEligible on eligible, non-lineage, and cyclic hierarchies', async () => {
    const f = await setupMergedFamilies();

    const fakhdhId = (await ctx.pool.query<{ id: string }>(
      `insert into kin_group (kind, name) values ('fakhdh', 'فخذ الاختبار') returning id`,
    )).rows[0]!.id;
    const tribeId = (await ctx.pool.query<{ id: string }>(
      `insert into kin_group (kind, name) values ('tribe', 'قبيلة الاختبار') returning id`,
    )).rows[0]!.id;
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [tribeId, fakhdhId]);
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [fakhdhId, f.familyAId]);

    await ctx.pool.query(
      `insert into family_app (kin_group_id, subdomain_label, status, entitlement_state, branding) values
         ($1, 'u5-fam-a', 'published', 'active', '{}'::jsonb),
         ($2, 'u5-tribe', 'published', 'active', '{}'::jsonb)`,
      [f.familyAId, tribeId],
    );

    const checkParity = async (personId: string, accountId: string) => {
      const aRes = await access().appEligible(personId);
      const fRes = await familyAppsSvc().eligibility(accountId);
      expect(fRes.hierarchyCorrupt).toBe(aRes.hierarchy_corrupt);
      expect(fRes.apps.map(a => a.kinGroupId).sort()).toEqual(
        aRes.groups.filter(g => g.id === f.familyAId || g.id === tribeId).map(g => g.id).sort(),
      );
    };

    await checkParity(f.fahd.personId, f.fahd.accountId);
    await checkParity(f.bHusband.personId, f.bHusband.accountId);

    // Introduce cycle above fakhdh -> both must flag hierarchyCorrupt=true and drop cyclic ancestor apps.
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [fakhdhId, tribeId]);
    await checkParity(f.fahd.personId, f.fahd.accountId);
  });

  // ────────────── U-5(c): Merged-component cross-family isolation matrix ──────────────

  it('U-5(c) feed & messages/needs: cross-family isolation despite shared component_id, preserving bridged close/mahram access', async () => {
    const f = await setupMergedFamilies();

    // Feed: Family A verified post by Fahd; close & mahrams_women posts by Noura.
    const famAPost = (await http().post('/api/posts').set('cookie', f.fahd.cookie).send({
      kind: 'text', body: 'خبر عائلة الاصطناعي فقط', audience: 'verified',
    }).expect(200)).body;
    const nouraClosePost = (await http().post('/api/posts').set('cookie', f.noura.cookie).send({
      kind: 'text', body: 'منشور للمقربين من نورة', audience: 'close',
    }).expect(200)).body;
    const nouraWomenPost = (await http().post('/api/posts').set('cookie', f.noura.cookie).send({
      kind: 'text', body: 'منشور للمحارم والنساء', audience: 'mahrams_women',
    }).expect(200)).body;

    // Family B distant cousin sees NONE of them (neither in feed nor GET /api/posts/:id).
    const bDistantFeed = (await http().get('/api/feed').set('cookie', f.bDistant.cookie).expect(200)).body as { id: string }[];
    expect(bDistantFeed.map(p => p.id)).toEqual([]);
    await http().get(`/api/posts/${famAPost.id}`).set('cookie', f.bDistant.cookie).expect(404);
    await http().get(`/api/posts/${nouraClosePost.id}`).set('cookie', f.bDistant.cookie).expect(404);
    await http().get(`/api/posts/${nouraWomenPost.id}`).set('cookie', f.bDistant.cookie).expect(404);

    // Bridged husband and son in Family B: MUST NOT see Family A verified post, MUST see Noura's close & mahrams_women posts.
    for (const bridged of [f.bHusband, f.nouraChild]) {
      const feedIds = ((await http().get('/api/feed').set('cookie', bridged.cookie).expect(200)).body as { id: string }[]).map(p => p.id);
      expect(feedIds).not.toContain(famAPost.id);
      expect(feedIds).toContain(nouraClosePost.id);
      expect(feedIds).toContain(nouraWomenPost.id);
      await http().get(`/api/posts/${famAPost.id}`).set('cookie', bridged.cookie).expect(404);
      await http().get(`/api/posts/${nouraClosePost.id}`).set('cookie', bridged.cookie).expect(200);
      await http().get(`/api/posts/${nouraWomenPost.id}`).set('cookie', bridged.cookie).expect(200);
    }

    // Family A lineage member Salman (degree 5 from Noura): sees Family A verified post, NOT Noura's close/women posts.
    const salmanFeedIds = ((await http().get('/api/feed').set('cookie', f.salman.cookie).expect(200)).body as { id: string }[]).map(p => p.id);
    expect(salmanFeedIds).toContain(famAPost.id);
    expect(salmanFeedIds).not.toContain(nouraClosePost.id);
    expect(salmanFeedIds).not.toContain(nouraWomenPost.id);

    // Messages/Needs: Family A verified need by Fahd vs close need by Noura.
    const famANeed = (await http().post('/api/needs').set('cookie', f.fahd.cookie).send({
      kind: 'loan', title: 'حاجة في آل الاصطناعي', audience: 'verified', showName: true,
    }).expect(200)).body;
    const nouraCloseNeed = (await http().post('/api/needs').set('cookie', f.noura.cookie).send({
      kind: 'other', title: 'حاجة خاصة لنورة', audience: 'close', showName: true,
    }).expect(200)).body;

    // Family B distant cousin: sees neither and cannot open threads.
    expect((await http().get('/api/needs').set('cookie', f.bDistant.cookie).expect(200)).body).toEqual([]);
    await http().post('/api/threads').set('cookie', f.bDistant.cookie).send({ context: 'need', id: famANeed.id }).expect(404);
    await http().post('/api/threads').set('cookie', f.bDistant.cookie).send({ context: 'need', id: nouraCloseNeed.id }).expect(404);

    // Bridged husband in Family B: blocked from Family A verified need, sees & opens thread for Noura's close need.
    const husbandNeedIds = ((await http().get('/api/needs').set('cookie', f.bHusband.cookie).expect(200)).body as { id: string }[]).map(n => n.id);
    expect(husbandNeedIds).not.toContain(famANeed.id);
    expect(husbandNeedIds).toContain(nouraCloseNeed.id);
    await http().post('/api/threads').set('cookie', f.bHusband.cookie).send({ context: 'need', id: famANeed.id }).expect(404);
    await http().post('/api/threads').set('cookie', f.bHusband.cookie).send({ context: 'need', id: nouraCloseNeed.id }).expect(200);

    // Family A lineage member Salman: sees Family A verified need, NOT Noura's close need.
    const salmanNeedIds = ((await http().get('/api/needs').set('cookie', f.salman.cookie).expect(200)).body as { id: string }[]).map(n => n.id);
    expect(salmanNeedIds).toContain(famANeed.id);
    expect(salmanNeedIds).not.toContain(nouraCloseNeed.id);
  });

  it('U-5(c) migration 072: adds need_request.family_id and backfills unambiguously without mutating graph', async () => {
    const cols = await ctx.pool.query<{ column_name: string; is_nullable: string; data_type: string }>(
      `select column_name, is_nullable, data_type
         from information_schema.columns
        where table_schema = 'public' and table_name = 'need_request' and column_name = 'family_id'`,
    );
    expect(cols.rows).toEqual([{ column_name: 'family_id', is_nullable: 'YES', data_type: 'uuid' }]);

    const migDir = migrationsDir();
    const allMigrations = readdirSync(migDir).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort();
    const mig072 = allMigrations.find(f => f.startsWith('072_'));
    expect(mig072).toBeDefined();

    const pre072Dir = mkdtempSync(join(tmpdir(), 'u5-pre072-'));
    try {
      for (const name of allMigrations.filter(f => f < '072_')) {
        copyFileSync(join(migDir, name), join(pre072Dir, name));
      }

      await ctx.pool.query('drop schema public cascade; create schema public;');
      await migrate(ctx.pool, pre072Dir);

      const { seedDemo } = await import('../src/dev/seed-demo');
      const demo = await seedDemo(ctx.pool);
      const familyAId = (await ctx.pool.query<{ id: string }>(
        `select id from kin_group where kind = 'family' and name = $1 limit 1`,
        [demo.family],
      )).rows[0]!.id;

      const fahdAcc = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      await ctx.pool.query('update person set account_id = $1 where id = $2', [fahdAcc, demo.persons.fahd]);
      const fahdRec = await recordOf(demo.persons.fahd!);

      const noFamAuthor = await createPerson(ctx.pool, {
        name: { given: 'سلمى' }, gender: 'f', life: 'alive', createdBy: null,
      });
      const noFamAcc = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      await ctx.pool.query('update person set account_id = $1 where id = $2', [noFamAcc, noFamAuthor.personId]);
      await addRelation(ctx.pool, 'SPOUSE_OF', fahdRec, noFamAuthor.recordId, 'confirmed', null, null, false);

      const compId = (await ctx.pool.query<{ component_id: string }>(
        'select component_id from person where id = $1',
        [demo.persons.fahd],
      )).rows[0]!.component_id;

      const lineageNeedId = (await ctx.pool.query<{ id: string }>(
        `insert into need_request (component_id, requester_account_id, requester_person_id, kind, title, audience)
         values ($1, $2, $3, 'loan', 'حاجة لعضو الأسرة', 'verified') returning id`,
        [compId, fahdAcc, demo.persons.fahd],
      )).rows[0]!.id;
      const noFamNeedId = (await ctx.pool.query<{ id: string }>(
        `insert into need_request (component_id, requester_account_id, requester_person_id, kind, title, audience)
         values ($1, $2, $3, 'other', 'حاجة بدون عائلة', 'verified') returning id`,
        [compId, noFamAcc, noFamAuthor.personId],
      )).rows[0]!.id;

      const beforePersons = (await ctx.pool.query('select id, component_id from person order by id')).rows;
      const applied = await migrate(ctx.pool);
      expect(applied).toContain(mig072);

      const lRow = await ctx.pool.query<{ family_id: string | null }>('select family_id from need_request where id = $1', [lineageNeedId]);
      const nRow = await ctx.pool.query<{ family_id: string | null }>('select family_id from need_request where id = $1', [noFamNeedId]);
      expect(lRow.rows[0]!.family_id).toBe(familyAId);
      expect(nRow.rows[0]!.family_id).toBeNull();
      expect((await ctx.pool.query('select id, component_id from person order by id')).rows).toEqual(beforePersons);
    } finally {
      rmSync(pre072Dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('U-5(c) gatherings, direct-help, and games: Family A isolation from Family B despite shared component_id', async () => {
    const f = await setupMergedFamilies();

    // 1. Gatherings: set Family B cousin city to 'تبوك' (unique to Family B).
    await http().put('/api/profile/city').set('cookie', f.bDistant.cookie).send({ city: 'تبوك', audience: 'verified' }).expect(200);
    const gOpts = (await http().post('/api/gatherings/options').set('cookie', f.fahd.cookie).send({}).expect(200)).body;
    expect(gOpts.cities).not.toContain('تبوك');
    expect(gOpts.reach).toBe(6); // Family A joined members excluding organizer Fahd (abdullah, noura, layla, khalid, salman, aDistant)
    const tabukReach = (await http().post('/api/gatherings/options').set('cookie', f.fahd.cookie).send({ target: { city: 'تبوك' } }).expect(200)).body;
    expect(tabukReach.reach).toBe(0);

    const gCreated = (await http().post('/api/gatherings').set('cookie', f.fahd.cookie).send({
      kind: 'coffee',
      title: 'قهوة آل الاصطناعي',
      questions: [{ text: 'أي يوم يناسبك؟', options: ['الخميس', 'الجمعة'] }],
      target: {},
    }).expect(200)).body;
    expect(gCreated.reached).toBe(6);
    expect((await http().get('/api/gatherings').set('cookie', f.bDistant.cookie).expect(200)).body).toEqual([]);
    await http().get(`/api/gatherings/${gCreated.id}`).set('cookie', f.bDistant.cookie).expect(404);

    // 2. Direct help: Family A 'verified' bill vs Noura's 'close' bill.
    const verifiedBill = (await http().post('/api/ihsan/direct').set('cookie', f.fahd.cookie).send({
      biller: 'شركة الكهرباء', reference: 'ELEC9988', amount: 300, audience: 'verified', showName: true,
    }).expect(200)).body;
    const closeBill = (await http().post('/api/ihsan/direct').set('cookie', f.noura.cookie).send({
      biller: 'شركة المياه', reference: 'WAT7766', amount: 150, audience: 'close', showName: true,
    }).expect(200)).body;

    expect((await http().get('/api/ihsan/direct').set('cookie', f.bDistant.cookie).expect(200)).body).toEqual([]);
    await http().post(`/api/ihsan/direct/${verifiedBill.id}/pledge`).set('cookie', f.bDistant.cookie).expect(404);
    await http().post(`/api/ihsan/direct/${closeBill.id}/pledge`).set('cookie', f.bDistant.cookie).expect(404);

    const husbandBills = ((await http().get('/api/ihsan/direct').set('cookie', f.bHusband.cookie).expect(200)).body as { id: string }[]).map(b => b.id);
    expect(husbandBills).not.toContain(verifiedBill.id);
    expect(husbandBills).toContain(closeBill.id);
    await http().post(`/api/ihsan/direct/${verifiedBill.id}/pledge`).set('cookie', f.bHusband.cookie).expect(404);
    expect((await http().post(`/api/ihsan/direct/${closeBill.id}/pledge`).set('cookie', f.bHusband.cookie).expect(200)).body).toMatchObject({ state: 'pledged' });

    const salmanBills = ((await http().get('/api/ihsan/direct').set('cookie', f.salman.cookie).expect(200)).body as { id: string }[]).map(b => b.id);
    expect(salmanBills).toContain(verifiedBill.id);
    expect(salmanBills).not.toContain(closeBill.id);

    // 3. Games: Family B player with higher score must NOT appear in Family A leaderboard or challengeable relatives.
    await http().post('/api/games/rounds').set('cookie', f.fahd.cookie).send({ rules: 2, game: 'color', score: 1500, seed: 11, clientId: 'u5-fahd-color-1' }).expect(200);
    await http().put('/api/games/settings').set('cookie', f.fahd.cookie).send({ championsOptIn: true }).expect(200);
    await http().post('/api/games/rounds').set('cookie', f.bDistant.cookie).send({ rules: 2, game: 'color', score: 3500, seed: 11, clientId: 'u5-bdist-color-1' }).expect(200);
    await http().put('/api/games/settings').set('cookie', f.bDistant.cookie).send({ championsOptIn: true }).expect(200);

    const champs = (await http().get('/api/games/champions').set('cookie', f.fahd.cookie).expect(200)).body;
    expect(champs.family.players).toBe(1);
    const colorTop = champs.perGame.find((g: { game: string }) => g.game === 'color')?.top;
    expect(colorTop).toMatchObject({ personId: f.fahd.personId, score: 1500 });
    const gameRelIds = ((await http().get('/api/games/relatives').set('cookie', f.fahd.cookie).expect(200)).body as { personId: string }[]).map(r => r.personId);
    expect(gameRelIds).not.toContain(f.bDistant.personId);
  });

  it('U-5(c) moderation & ihsan/treasurer: Family A moderator/treasurer isolated from Family B despite shared component_id', async () => {
    const f = await setupMergedFamilies();

    // Assign Family A moderator (Abdullah) and Family B moderator (bFather).
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values
         ($1, 'family_moderator', 'group', $2),
         ($3, 'family_moderator', 'group', $4)`,
      [f.abdullah.accountId, f.familyAId, f.bFather.accountId, f.familyBId],
    );

    const famAPost = (await http().post('/api/posts').set('cookie', f.fahd.cookie).send({
      kind: 'text', body: 'منشور عائلة الاصطناعي', audience: 'verified',
    }).expect(200)).body;
    const famBPost = (await http().post('/api/posts').set('cookie', f.bDistant.cookie).send({
      kind: 'text', body: 'منشور آل مثالي', audience: 'verified',
    }).expect(200)).body;

    // Family B member cannot report Family A post; Family B moderator reports Family B post.
    await http().post('/api/reports').set('cookie', f.bDistant.cookie).send({
      objectType: 'post', objectId: famAPost.id, reason: 'بلاغ عابر للعائلات',
    }).expect(404);
    await http().post('/api/reports').set('cookie', f.bFather.cookie).send({
      objectType: 'post', objectId: famBPost.id, reason: 'بلاغ داخل آل مثالي',
    }).expect(200);

    const bReportId = (await ctx.pool.query<{ id: string }>(
      `select id from content_report where object_id = $1`, [famBPost.id],
    )).rows[0]!.id;

    // Seed objected memory_entry on Family B member.
    const bMemId = (await ctx.pool.query<{ id: string }>(
      `insert into memory_entry (person_id, author_account_id, body, state)
       values ($1, $2, 'ذكرى في آل مثالي', 'objected') returning id`,
      [f.bDistant.personId, f.bFather.accountId],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into memory_objection (entry_id, account_id, reason) values ($1, $2, 'اعتراض اختباري')`,
      [bMemId, f.bDistant.accountId],
    );

    // Family A moderator MUST NOT see or act on Family B reports, memory objections, or impose restrictions on Family B members.
    const modQueueA = (await http().get('/api/moderation').set('cookie', f.abdullah.cookie).expect(200)).body;
    expect(modQueueA.reports.map((r: { id: string }) => r.id)).not.toContain(bReportId);
    expect(modQueueA.objections.map((o: { id: string }) => o.id)).not.toContain(bMemId);
    await http().post(`/api/moderation/reports/${bReportId}`).set('cookie', f.abdullah.cookie).send({ action: 'hide' }).expect(404);
    await http().post(`/api/moderation/memories/${bMemId}`).set('cookie', f.abdullah.cookie).send({ decision: 'hide' }).expect(404);
    const restrictRes = await http().post('/api/moderation/restrictions').set('cookie', f.abdullah.cookie).send({
      accountPersonId: f.bDistant.personId, level: 'self', reason: 'محاولة تقييد عابرة للعائلات',
    });
    expect(restrictRes.status).toBeGreaterThanOrEqual(400);

    // Ihsan & Treasurer: setup enabled Fund A (Family A, treasurer Fahd) first; Family B has no fund yet.
    const { seal } = await import('../src/relatives/notes.crypto');
    const ibanA = seal('SA0000000000000000000011');
    const fundAId = (await ctx.pool.query<{ id: string }>(
      `insert into fund (group_id, component_id, legal_name, status) values ($1, $2, 'صندوق الاصطناعي', 'enabled') returning id`,
      [f.familyAId, f.sharedComponentId],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into fund_account (fund_id, purpose, bank, iban_ct, iban_iv, iban_tag) values ($1, 'sadaqa', 'بنك أ', $2, $3, $4)`,
      [fundAId, ibanA.ciphertext, ibanA.iv, ibanA.tag],
    );
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values
         ($1, 'fund_treasurer', 'fund', $3),
         ($2, 'fund_reviewer', 'fund', $3)`,
      [f.fahd.accountId, f.noura.accountId, fundAId],
    );

    // Without a Family B fund, Family B distant cousin MUST NOT see or submit requests to Family A's fund.
    await http().get('/api/ihsan').set('cookie', f.bDistant.cookie).expect(404, { error: 'not_available' });
    await http().post('/api/ihsan/requests').set('cookie', f.bDistant.cookie).send({
      category: 'bills', amount: 500, text: 'طلب مساعدة من خارج العائلة', consent: true,
    }).expect(404);

    // Enable Fund B (Family B, treasurer bFather, reviewer bHusband).
    const ibanB = seal('SA0000000000000000000022');
    const fundBId = (await ctx.pool.query<{ id: string }>(
      `insert into fund (group_id, component_id, legal_name, status) values ($1, $2, 'صندوق آل مثالي', 'enabled') returning id`,
      [f.familyBId, f.sharedComponentId],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into fund_account (fund_id, purpose, bank, iban_ct, iban_iv, iban_tag) values ($1, 'sadaqa', 'بنك ب', $2, $3, $4)`,
      [fundBId, ibanB.ciphertext, ibanB.iv, ibanB.tag],
    );
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values
         ($1, 'fund_treasurer', 'fund', $3),
         ($2, 'fund_reviewer', 'fund', $3)`,
      [f.bFather.accountId, f.bHusband.accountId, fundBId],
    );

    // Family B member request goes to Fund B; Family A treasurer CANNOT view, approve, or disburse it.
    const bReq = (await http().post('/api/ihsan/requests').set('cookie', f.bDistant.cookie).send({
      category: 'bills', amount: 800, text: 'فاتورة كهرباء في عائلة آل مثالي', consent: true,
    }).expect(200)).body;

    const fundAReqIds = ((await http().get('/api/fund/requests').set('cookie', f.fahd.cookie).expect(200)).body as { id: string }[]).map(r => r.id);
    expect(fundAReqIds).not.toContain(bReq.id);
    await http().post(`/api/fund/requests/${bReq.id}/state`).set('cookie', f.fahd.cookie).send({ state: 'approved' }).expect(404);

    await http().post(`/api/fund/requests/${bReq.id}/state`).set('cookie', f.bFather.cookie).send({ state: 'approved' }).expect(200);
    const bCase = (await http().post(`/api/fund/requests/${bReq.id}/case`).set('cookie', f.bFather.cookie).send({
      publicTitle: 'حالة في آل مثالي', target: 800,
    }).expect(200)).body;
    await http().post(`/api/ihsan/cases/${bCase.id}/contribute`).set('cookie', f.bHusband.cookie).send({
      amount: 800, transferReference: 'TX-FAM-B', purpose: 'sadaqa', visibility: 'public',
    }).expect(200);
    const bContrib = (await http().get('/api/fund/contributions').set('cookie', f.bFather.cookie).expect(200)).body[0];
    await http().post(`/api/fund/contributions/${bContrib.id}`).set('cookie', f.bFather.cookie).send({ state: 'matched' }).expect(200);
    const bDisb = (await http().post(`/api/fund/cases/${bCase.id}/disburse`).set('cookie', f.bFather.cookie).send({
      amount: 500, purpose: 'sadaqa',
    }).expect(200)).body;

    // Family A treasurer MUST NOT approve or record Family B disbursement, nor refer Family B person into Fund A.
    await http().post(`/api/fund/disbursements/${bDisb.id}/approve`).set('cookie', f.fahd.cookie).expect(404);
    const recFail = await http().post(`/api/fund/disbursements/${bDisb.id}/record`).set('cookie', f.fahd.cookie).send({});
    expect(recFail.status).toBeGreaterThanOrEqual(400);

    const crossRef = await http().post('/api/ihsan/requests').set('cookie', f.fahd.cookie).send({
      category: 'debt', amount: 1000, forPersonId: f.bDistant.personId, text: 'إحالة شخص من عائلة أخرى', consent: true,
    });
    expect(crossRef.status).toBeGreaterThanOrEqual(400);
  });

  it('U-4 HIGH-1 & MEDIUM-2: enforces AccessService scope across Tree, Pages, Relatives, Messages, Exports, and hides out-of-scope/hidden comments & spouses', async () => {
    const f = await setupMergedFamilies();

    // Distant Family B cousin must NOT focus, view notes, inspect add-options, message, or export Family A Fahd.
    await http().get(`/api/tree/focus/${f.fahd.personId}`).set('cookie', f.bDistant.cookie).expect(404);
    await http().get(`/api/persons/${f.fahd.personId}/notes`).set('cookie', f.bDistant.cookie).expect(404);
    await http().get(`/api/persons/${f.fahd.personId}/add-options`).set('cookie', f.bDistant.cookie).expect(404);

    await ctx.pool.query(
      `insert into privacy_setting (person_id, messaging_audience) values ($1, 'verified')
       on conflict (person_id) do update set messaging_audience = excluded.messaging_audience`,
      [f.fahd.personId],
    );
    const bRecip = (await http().get('/api/threads/recipients').set('cookie', f.bDistant.cookie).expect(200)).body as { personId: string }[];
    expect(bRecip.map(r => r.personId)).not.toContain(f.fahd.personId);

    const bGed = (await http().get('/api/tree/export.ged').set('cookie', f.bDistant.cookie).expect(200)).text;
    expect(bGed).not.toContain(f.fahd.personId);
    const bInv = (await http().get('/api/persons/invitable').set('cookie', f.bDistant.cookie).expect(200)).body as { personId: string }[];
    expect(bInv.map(r => r.personId)).not.toContain(f.fahd.personId);

    // Bridged husband in Family B still keeps close scope to Noura.
    await http().get(`/api/tree/focus/${f.noura.personId}`).set('cookie', f.bHusband.cookie).expect(200);

    // MEDIUM-2: Hidden living woman (Noura) commenting on Fahd's verified post must NOT reveal her name in commentList to non-mahram Salman.
    const post = (await http().post('/api/posts').set('cookie', f.fahd.cookie).send({
      kind: 'text', body: 'منشور عائلي لفهد', audience: 'verified',
    }).expect(200)).body;
    await http().post(`/api/posts/${post.id}/comments`).set('cookie', f.noura.cookie).send({ body: 'تعليق نورة الخاص' }).expect(200);
    const detailSalman = (await http().get(`/api/posts/${post.id}`).set('cookie', f.salman.cookie).expect(200)).body;
    expect(detailSalman.commentList).toEqual([]);
    const detailFahd = (await http().get(`/api/posts/${post.id}`).set('cookie', f.fahd.cookie).expect(200)).body;
    expect(detailFahd.commentList).toHaveLength(1);

    // MEDIUM-2: Non-mahram Salman inspecting Fahd add-options does NOT receive hidden wife personId.
    const hiddenWife = await createPerson(ctx.pool, {
      name: { given: 'سارة', family: 'الاصطناعي' }, gender: 'f', life: 'alive', createdBy: f.khalid.accountId, groupId: f.familyAId,
    });
    const fahdRec = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1 limit 1', [f.fahd.personId])).rows[0]!.id;
    await addRelation(ctx.pool, 'SPOUSE_OF', fahdRec, hiddenWife.recordId, 'confirmed', null, null, false);
    const husbOptsSalman = (await http().get(`/api/persons/${f.fahd.personId}/add-options`).set('cookie', f.salman.cookie).expect(200)).body;
    expect(JSON.stringify(husbOptsSalman.spouses ?? [])).not.toContain(hiddenWife.personId);
  });

  it('U-4 HIGH-2, MEDIUM-1, MEDIUM-3 & MEDIUM-5: unifies E3 announcements/inbox, rejects ineligible SSO handoff cookies, enforces handover membership, and locks subdomain_label in DB', async () => {
    const f = await setupMergedFamilies();

    // Publish app for Family A and mark Fahd ineligible via an unconfirmed father relation -> excluded from batch & inbox.
    const appId = (await ctx.pool.query<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, entitlement_state, branding)
       values ($1, 'u4-fam-a', 'published', 'active', '{}'::jsonb) returning id`,
      [f.familyAId],
    )).rows[0]!.id;
    await ctx.pool.query(`insert into family_app_alias (label, app_id) values ('u4-fam-a', $1)`, [appId]);

    const extraDad = await createPerson(ctx.pool, {
      name: { given: 'أب إضافي', family: 'مثال' }, gender: 'm', life: 'alive', createdBy: null, groupId: f.familyBId,
    });
    const fahdRec = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1 limit 1', [f.fahd.personId])).rows[0]!.id;
    await addRelation(ctx.pool, 'PARENT_OF', extraDad.recordId, fahdRec, 'unconfirmed', null, null);

    const eligibleAccs = await access().appEligibleAccountsForGroup(f.familyAId);
    expect(eligibleAccs).not.toContain(f.fahd.accountId);
    expect(eligibleAccs).toContain(f.salman.accountId);

    // MEDIUM-3: Ineligible user (bDistant) exchanging SSO handoff for u4-fam-a host gets 403 app_ineligible and NO session cookie.
    const verifier = 'v'.repeat(48);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const issue = (cookie: string) => http().post('/api/auth/handoff')
      .set('Host', 'localhost').set('cookie', cookie)
      .send({ targetOrigin: 'http://u4-fam-a.localhost', challengeHash: challenge });
    await issue(f.bDistant.cookie).expect(403, { error: 'app_ineligible' });
    const handoff = await issue(f.salman.cookie).expect(200);
    const handoffMemberRecord = (await ctx.pool.query<{ id: string }>(
      'select id from person_record where person_id = $1 limit 1', [f.salman.personId])).rows[0]!.id;
    const pending = (await ctx.pool.query<{ id: string }>(
      "insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'unconfirmed') returning id",
      [extraDad.recordId, handoffMemberRecord])).rows[0]!.id;
    const redeemFail = await http().post('/api/auth/handoff/redeem')
      .set('Origin', 'http://u4-fam-a.localhost')
      .set('Host', 'u4-fam-a.localhost')
      .send({ ticket: handoff.body.ticket, verifier })
      .expect(403);
    await ctx.pool.query('delete from relation where id = $1', [pending]);
    expect(redeemFail.body.error).toBe('app_ineligible');
    expect(redeemFail.headers['set-cookie']).toBeUndefined();

    // MEDIUM-1: handover fails for non-lineage/inactive target.
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`,
      [f.salman.accountId, f.familyAId],
    );
    await http().post('/api/moderation/handover')
      .set('cookie', f.salman.cookie)
      .send({ personId: f.bDistant.personId })
      .expect(400);

    // MEDIUM-5: InviteSendService.prepare locks first_exposed_at, and DB trigger blocks subdomain_label change afterward.
    const unjoined = await createPerson(ctx.pool, {
      name: { given: 'سعدون', family: 'الاصطناعي' }, gender: 'm', life: 'alive', createdBy: f.salman.accountId, groupId: f.familyAId,
    });
    const salmanRec = (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1 limit 1', [f.salman.personId])).rows[0]!.id;
    await addRelation(ctx.pool, 'PARENT_OF', salmanRec, unjoined.recordId, 'confirmed', null, null);
    await http().post('/api/persons/invite').set('cookie', f.salman.cookie).send({ personIds: [unjoined.personId] }).expect(200);
    const exposed = (await ctx.pool.query<{ first_exposed_at: Date | null }>(
      'select first_exposed_at from family_app where id = $1', [appId],
    )).rows[0]!.first_exposed_at;
    expect(exposed).not.toBeNull();
    await expect(
      ctx.pool.query(`update family_app set subdomain_label = 'mutated-label' where id = $1`, [appId]),
    ).rejects.toThrow(/subdomain_label is immutable/i);
  });
});

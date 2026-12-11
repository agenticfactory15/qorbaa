import 'reflect-metadata';
import { ged } from '@qurba/gedcom';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { QueryResultRow } from 'pg';
import { tx } from '../src/db/db';
import { TEMPLATES } from '../src/governance/policy';
import { SessionsService } from '../src/identity/sessions.service';
import { InvitesService } from '../src/invites/invites.service';
import { JoinService } from '../src/join/join.service';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { addRelative, planned, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

/*
 * Phase 2 D-273 Independent Acceptance Tests (Author: ATF)
 * Covers:
 *  1. Family Announcements Quota Removal (12/min allowed + 409 duplicate_announcement within 60s)
 *  2. WP4 Relatives Completion vs Reminder Dismissal (closing reminder never inflates percent or sets allDone)
 *  3. U-1 Safe Selective Import Rollback (read-only preview, fingerprint staleness 409, selective transfer/twin/ambiguous)
 *  4. U-7 Lineage Verification Policy (immediate wave advance & moderator fallback, privacy-respecting inviterRelation, non-overridable objection)
 *
 * Note: Existing superseded lines in wp4-relatives-reminders.test.ts:142-153 and
 * join-verification.test.ts:444-452 are intentionally NOT modified here.
 */

interface Sweeper {
  sweepClaims(now?: Date): Promise<{ nextWave: number; expiredUnlinked: number }>;
}

const DAY = 24 * 3600 * 1000;

describe.skipIf(!testUrl)('R1 Phase 2 Owner Decisions (D-273)', () => {
  const ctx = {} as Ctx;
  let prevFamilyAppsEnabled: string | undefined;
  let prevAppOrigin: string | undefined;

  beforeAll(async () => {
    prevFamilyAppsEnabled = process.env.FAMILY_APPS_ENABLED;
    prevAppOrigin = process.env.APP_ORIGIN;
    process.env.FAMILY_APPS_ENABLED = '1';
    process.env.APP_ORIGIN = 'https://qorbaa.com';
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
    process.env.FAMILY_APPS_ENABLED = '1';
    ctx.demo = await resetDb(ctx.pool);
  });

  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = <T extends QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) => ctx.pool.query<T>(sql, params);
  const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
  const login = async (accountId: string) => `qurba_session=${await ctx.app.get(SessionsService).create(accountId, 'r1-test')}`;

  async function accountOfPerson(personId: string): Promise<string> {
    return (await q<{ account_id: string }>('select account_id from person where id = $1', [personId])).rows[0]!.account_id;
  }

  async function ownRecordOf(personId: string): Promise<string> {
    return (
      await q<{ id: string }>(
        'select id from person_record where person_id = $1 and import_batch_id is null order by created_at, id limit 1',
        [personId],
      )
    ).rows[0]!.id;
  }

  async function grantModerator(accountId: string, groupId: string) {
    await q(
      `insert into role_assignment (account_id, role, scope_type, scope_id)
       values ($1, 'family_moderator', 'group', $2)
       on conflict do nothing`,
      [accountId, groupId],
    );
  }

  async function seedDemoAlmasriApp(): Promise<{ appId: string; kinGroupId: string; revisionId: string }> {
    const g = await q<{ id: string }>('select id from kin_group where name = $1 limit 1', [ctx.demo.family]);
    const kinGroupId = g.rows[0]!.id;
    const branding = {
      name: 'تطبيق آل المصري',
      shortName: 'آل المصري',
      description: 'التطبيق العائلي لـ آل المصري',
      themeColor: '#1C5953',
      backgroundColor: '#F7F2E9',
    };
    const appRow = await q<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, co_branded, mandatory_push, branding)
       values ($1, 'almasri', 'published', true, true, $2::jsonb)
       returning id`,
      [kinGroupId, JSON.stringify(branding)],
    );
    const appId = appRow.rows[0]!.id;
    const revRow = await q<{ id: string }>(
      `insert into family_app_revision (app_id, version, snapshot)
       values ($1, 1, $2::jsonb)
       returning id`,
      [appId, JSON.stringify({ branding, coBranded: true, mandatoryPush: true })],
    );
    const revisionId = revRow.rows[0]!.id;
    await q('update family_app set published_revision_id = $2 where id = $1', [appId, revisionId]);
    await q(`insert into family_app_alias (label, app_id) values ('almasri', $1) on conflict (label) do nothing`, [appId]);
    return { appId, kinGroupId, revisionId };
  }

  // ---------------------------------------------------------------------------
  // 1. Family Announcements Quota Removal
  // ---------------------------------------------------------------------------
  describe('1. Family Announcements Quota Removal', () => {
    it('allows a moderator to post 12 distinct announcements within 1 minute without 429', async () => {
      const { kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const fahdAcc = await accountOfPerson(P().fahd!);
      await grantModerator(fahdAcc, kinGroupId);

      const bodies = [
        'إعلان رقم ١',
        'إعلان رقم ٢',
        'إعلان رقم ٣',
        'إعلان رقم ٤',
        'إعلان رقم ٥',
        'إعلان رقم ٦',
        'إعلان رقم ٧',
        'إعلان رقم ٨',
        'إعلان رقم ٩',
        'إعلان رقم ١٠',
        'إعلان رقم ١١',
        'إعلان رقم ١٢',
      ];

      for (const body of bodies) {
        const res = await http()
          .post(`/api/family-apps/${kinGroupId}/announcements`)
          .set('cookie', fahdCookie)
          .send({ body });
        expect(res.status, `announcement "${body}" should return 201`).toBe(201);
      }

      const saved = await q<{ n: number }>(
        'select count(*)::int as n from family_announcement where kin_group_id = $1',
        [kinGroupId],
      );
      expect(saved.rows[0]!.n).toBe(12);
    });

    it('rejects posting the exact same body twice within 60 seconds with 409 duplicate_announcement', async () => {
      const { kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const fahdAcc = await accountOfPerson(P().fahd!);
      await grantModerator(fahdAcc, kinGroupId);

      const body = 'اجتماع الأسرة الشهري مساء الخميس بعد صلاة العشاء';
      const first = await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body });
      expect(first.status).toBe(201);

      const second = await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body });
      expect(second.status).toBe(409);
      expect(second.body).toEqual({ error: 'duplicate_announcement' });

      const count = await q<{ n: number }>(
        'select count(*)::int as n from family_announcement where kin_group_id = $1 and body = $2',
        [kinGroupId, body],
      );
      expect(count.rows[0]!.n).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. WP4 Relatives Completion vs Reminder Dismissal
  // ---------------------------------------------------------------------------
  describe('2. WP4 Relatives Completion vs Reminder Dismissal', () => {
    it('keeps completion.percent identical and completion.allDone === false when paternal_aunts reminder is closed', async () => {
      const c = await verified(ctx, 'fahd');
      const before = await http().get('/api/profile').set('cookie', c).expect(200);
      const beforePercent = before.body.completion.percent as number;
      expect(before.body.completion.allDone).toBe(false);
      expect(before.body.completion.items.find((i: { key: string }) => i.key === 'paternal_aunts')?.state).toBe('missing');

      await http().put('/api/reminders/paternal_aunts').set('cookie', c).send({ state: 'closed' }).expect(200);

      const rem = await http().get('/api/reminders').set('cookie', c).expect(200);
      const keysOf = (list: Array<string | { key: string }>) => list.map(x => (typeof x === 'string' ? x : x.key));
      expect(keysOf(rem.body.closed)).toContain('paternal_aunts');
      expect(keysOf(rem.body.active)).not.toContain('paternal_aunts');

      const after = await http().get('/api/profile').set('cookie', c).expect(200);
      expect(after.body.completion.percent).toBe(beforePercent);
      expect(after.body.completion.allDone).toBe(false);

      // Even when every other category is complete or 'none' and only paternal_aunts remains missing,
      // dismissing the paternal_aunts reminder must NOT set allDone to true or raise percent to 100.
      await http().put('/api/reminders/paternal_aunts').set('cookie', c).send({ state: 'open' }).expect(200);
      await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'greg', year: 1990 }).expect(200);
      await http().put('/api/profile/city').set('cookie', c).send({ city: 'الرياض' }).expect(200);
      await http().put('/api/profile/phone').set('cookie', c).send({ phone: '0551112233' }).expect(200);
      await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'mother', name: { given: 'سارة' } }).expect(200);
      await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'wife', name: { given: 'ريم' } }).expect(200);
      await addRelative(http(), c, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'سعود' } }).expect(200);
      await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'children', state: 'complete' }).expect(200);
      await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'sisters', state: 'complete' }).expect(200);
      await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'paternal_uncles', state: 'complete' }).expect(200);
      await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'brothers', state: 'none' }).expect(200);
      await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'maternal_uncles', state: 'none' }).expect(200);
      await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'maternal_aunts', state: 'none' }).expect(200);

      const almostDone = await http().get('/api/profile').set('cookie', c).expect(200);
      expect(almostDone.body.completion.allDone).toBe(false);
      const almostPercent = almostDone.body.completion.percent as number;
      expect(almostPercent).toBeLessThan(100);

      await http().put('/api/reminders/paternal_aunts').set('cookie', c).send({ state: 'closed' }).expect(200);
      const afterCloseOnlyMissing = await http().get('/api/profile').set('cookie', c).expect(200);
      expect(afterCloseOnlyMissing.body.completion.percent).toBe(almostPercent);
      expect(afterCloseOnlyMissing.body.completion.allDone).toBe(false);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. U-1 — Safe Selective Import Rollback
  // ---------------------------------------------------------------------------
  describe('3. U-1 Safe Selective Import Rollback', () => {
    it('provides read-only rollback preview, rejects stale fingerprint with 409, transfers valid relations, drops twins, and preserves/audits pending ambiguous links', async () => {
      const c = await verified(ctx, 'fahd');
      const gedText = ged(
        [
          { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' },
          { x: '@I2@', name: 'عبدالله', sex: 'M', birt: '1960' },
          { x: '@I3@', name: 'سعود', sex: 'M', birt: '2015' },
          { x: '@I4@', name: 'لمى', sex: 'F', birt: '2035' },
          { x: '@I5@', name: 'ماجد', sex: 'M', birt: '1995' },
          { x: '@I6@', name: 'عائشة', sex: 'F', birt: '2018' },
        ],
        [
          { x: '@F1@', h: '@I2@', c: ['@I1@', '@I5@'] },
          { x: '@F2@', h: '@I1@', c: ['@I3@', '@I6@'] },
          { x: '@F3@', h: '@I3@', c: ['@I4@'] },
        ],
      );

      const up = await http()
        .post('/api/imports?name=u1.ged')
        .set('cookie', c)
        .set('content-type', 'application/octet-stream')
        .send(Buffer.from(new TextEncoder().encode(gedText)));
      expect(up.status).toBe(200);
      const batchId = up.body.id as string;

      const commitBody = await planned(ctx, c, batchId, { anchorXref: '@I1@', anchorPersonId: P().fahd });
      const cm = await http().post(`/api/imports/${batchId}/commit`).set('cookie', c).send(commitBody);
      expect(cm.status).toBe(200);
      expect(cm.body.state).toBe('committed');

      const recOf = async (xref: string) =>
        (await q<{ id: string; person_id: string }>(
          'select id, person_id from person_record where import_batch_id = $1 and legacy_id = $2',
          [batchId, xref],
        )).rows[0]!;

      const saud = await recOf('@I3@');
      const lama = await recOf('@I4@');
      const majed = await recOf('@I5@');
      const aisha = await recOf('@I6@');

      // Scenario 1 setup:
      // - saud (@I3@) becomes a registered member -> stays, valid transfer of PARENT_OF from fahd's own record
      // - majed (@I5@) becomes a registered member + redundant twin PARENT_OF already exists from abdullah's own record
      // - aisha (@I6@) gets a pending identity_link awaiting review (ambiguous)
      const saudAcc = (await q<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      const majedAcc = (await q<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      await q('update person set account_id = $2 where id = $1', [saud.person_id, saudAcc]);
      await q('update person set account_id = $2 where id = $1', [majed.person_id, majedAcc]);

      const abdullahOwnRec = await ownRecordOf(P().abdullah!);
      const fahdOwnRec = await ownRecordOf(P().fahd!);
      const fahdAcc = await accountOfPerson(P().fahd!);

      // Pre-existing twin relation on abdullah's own record -> majed's record
      await tx(ctx.pool, async client => {
        await addRelation(client, 'PARENT_OF', abdullahOwnRec, majed.id, 'confirmed', fahdAcc, null);
      });

      // Pending identity_link on @I6@ (aisha -> noura) awaiting review
      const pendingCs = await tx(ctx.pool, async client => changeSet(client, fahdAcc, 'identity_link', { batch: batchId, xref: '@I6@' }, 'sensitive', 'pending'));
      const pendingLinkId = (
        await q<{ id: string }>(
          `insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason, state)
           values ($1, $2, $3, $4, $5, 'هو نفسه (استيراد)', 'pending')
           returning id`,
          [aisha.id, aisha.person_id, P().noura!, pendingCs, fahdAcc],
        )
      ).rows[0]!.id;

      // Verify applied identity_link exists for @I2@ (abdullah) and @I1@ (fahd)
      const appliedCount = (
        await q<{ n: number }>(
          `select count(*)::int as n from identity_link l
             join person_record pr on pr.id = l.record_id
            where pr.import_batch_id = $1 and l.state = 'applied'`,
          [batchId],
        )
      ).rows[0]!.n;
      expect(appliedCount).toBeGreaterThanOrEqual(2);

      // Snapshot DB counts before read-only preview
      const snapshotDb = async () => ({
        batchState: (await q<{ state: string }>('select state from import_batch where id = $1', [batchId])).rows[0]!.state,
        persons: (await q<{ n: number }>('select count(*)::int as n from person')).rows[0]!.n,
        relations: (await q<{ n: number }>('select count(*)::int as n from relation')).rows[0]!.n,
        links: (await q<{ n: number }>('select count(*)::int as n from identity_link')).rows[0]!.n,
      });
      const beforePreview = await snapshotDb();

      // 1) Read-only preview endpoint
      const pv1 = await http().post(`/api/imports/${batchId}/rollback/preview`).set('cookie', c).send({});
      expect(pv1.status).toBe(200);
      expect(pv1.body).toMatchObject({
        fingerprint: expect.any(String),
        removed: expect.any(Number),
        kept: expect.any(Number),
        keptPeople: expect.any(Array),
        transfers: expect.any(Number),
        redundantRemoved: expect.any(Number),
        ambiguous: expect.any(Array),
        laterEdits: expect.any(Object),
      });
      expect(pv1.body.ambiguous.length).toBeGreaterThanOrEqual(1);
      expect(pv1.body.transfers).toBeGreaterThanOrEqual(1);
      expect(pv1.body.redundantRemoved).toBeGreaterThanOrEqual(1);
      expect(pv1.body.kept).toBeGreaterThanOrEqual(2);
      expect(pv1.body.removed).toBeGreaterThanOrEqual(1);

      // Verify preview did NOT mutate DB state or counts
      expect(await snapshotDb()).toEqual(beforePreview);
      expect(beforePreview.batchState).toBe('committed');

      // 2) Mutate a relation after preview -> stale fingerprint must fail with 409 stale_rollback_preview
      const postChild = await createPerson(ctx.pool, { name: { given: 'هند' }, gender: 'f', life: 'alive', createdBy: saudAcc });
      await tx(ctx.pool, async client => {
        await addRelation(client, 'PARENT_OF', saud.id, postChild.recordId, 'confirmed', saudAcc, null);
      });

      const staleRes = await http()
        .post(`/api/imports/${batchId}/rollback`)
        .set('cookie', c)
        .send({ confirm: true, fingerprint: pv1.body.fingerprint });
      expect(staleRes.status).toBe(409);
      expect(staleRes.body).toEqual({ error: 'stale_rollback_preview' });

      // 3) Re-fetch fresh preview and execute selective rollback
      const pv2 = await http().post(`/api/imports/${batchId}/rollback/preview`).set('cookie', c).send({});
      expect(pv2.status).toBe(200);
      expect(pv2.body.fingerprint).toEqual(expect.any(String));
      expect(pv2.body.fingerprint).not.toBe(pv1.body.fingerprint);

      const rb = await http()
        .post(`/api/imports/${batchId}/rollback`)
        .set('cookie', c)
        .send({ confirm: true, fingerprint: pv2.body.fingerprint });
      expect(rb.status).toBe(200);
      expect(rb.body.state).toBe('rolled_back');

      // Confirmed eligible relation transferred to fahd's own record -> saud's record
      const transferredFahdToSaud = (
        await q<{ n: number }>(
          `select count(*)::int as n from relation r
            where r.type = 'PARENT_OF' and r.from_record = $1 and r.to_record = $2`,
          [fahdOwnRec, saud.id],
        )
      ).rows[0]!.n;
      expect(transferredFahdToSaud).toBe(1);

      // Redundant twin removed cleanly: abdullah -> majed exists exactly once (on abdullah's own record)
      const abdullahToMajed = (
        await q<{ n: number }>(
          `select count(*)::int as n from relation r
             join person_record fr on fr.id = r.from_record
             join person_record tr on tr.id = r.to_record
            where r.type = 'PARENT_OF' and fr.person_id = $1 and tr.person_id = $2`,
          [P().abdullah!, majed.person_id],
        )
      ).rows[0]!.n;
      expect(abdullahToMajed).toBe(1);

      // Legitimate accounts and post-import relations stay intact
      expect((await q<{ account_id: string }>('select account_id from person where id = $1', [saud.person_id])).rows[0]?.account_id).toBe(saudAcc);
      expect((await q<{ account_id: string }>('select account_id from person where id = $1', [majed.person_id])).rows[0]?.account_id).toBe(majedAcc);
      const postRelAlive = (
        await q<{ n: number }>(
          'select count(*)::int as n from relation where from_record = $1 and to_record = $2',
          [saud.id, postChild.recordId],
        )
      ).rows[0]!.n;
      expect(postRelAlive).toBe(1);

      // Unclaimed non-kept person (@I4@ لمى) was removed
      expect((await q<{ n: number }>('select count(*)::int as n from person where id = $1', [lama.person_id])).rows[0]!.n).toBe(0);

      // Pending/ambiguous identity link was NOT auto-merged into noura, and was recorded/referred in audit_log
      const nouraNames = (await q<{ given: string }>('select given from person_name where person_id = $1', [P().noura!])).rows;
      expect(nouraNames.map(r => r.given)).toEqual(['نورة']);
      const auditRows = (await q<{ action: string; object_ref: string | null; detail: unknown }>(
        'select action, object_ref, detail from audit_log order by id',
      )).rows;
      const serializedAudit = JSON.stringify(auditRows);
      expect(
        serializedAudit.includes(pendingLinkId) ||
          serializedAudit.includes(aisha.id) ||
          serializedAudit.includes(batchId) ||
          serializedAudit.includes('ambiguous'),
      ).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. U-7 — Lineage Verification Policy
  // ---------------------------------------------------------------------------
  describe('4. U-7 Lineage Verification Policy', () => {
    const ANSWERS: Record<string, string> = {
      'ما الاسم الأول لإحدى عمّاتك؟': 'نورة',
      'ما الاسم الأول لأحد أعمامك؟': 'حمد',
    };

    const nameOf = (given: string, gender: 'm' | 'f' = 'm') => ({
      family: 'الاصطناعي',
      name: { given, father: 'فهد', grandfather: 'عبدالله', ancestors: ['إبراهيم'] },
      gender,
    });

    async function submitChildClaim(given = 'سالم', gender: 'm' | 'f' = 'm') {
      const question = (await http().post('/api/join/claim-child').send(nameOf(given, gender))).body;
      expect(question).toMatchObject({ state: 'question' });
      const res = await http()
        .post('/api/join/answer')
        .send({ token: question.token, attempt: 0, answer: ANSWERS[question.prompt]! });
      const cookie = cookieOf(res);
      const caseId = (
        await q<{ id: string }>(`select id from verification_case where method = 'child_of' order by opened_at desc limit 1`)
      ).rows[0]!.id;
      return { res, cookie, caseId };
    }

    const statusOf = async (cookie: string) => (await http().get('/api/join/status').set('cookie', cookie).expect(200)).body;

    it('immediately advances past empty waves and refers to authorized family moderator when 0 eligible blood relatives exist (no 7-day wait)', async () => {
      // Remove active account on khalid (only seeded registered relative of fahd)
      await q('update person set account_id = null where id = $1', [P().khalid!]);

      // Authorized non-blood family_moderator (e.g., marriage-basis moderator or standalone moderator account)
      const groupId = (
        await q<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage' limit 1`, [P().fahd!])
      ).rows[0]!.group_id;
      const modAcc = (await q<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      const modPerson = await createPerson(ctx.pool, {
        name: { given: 'سلمى', family: 'المصاهرة' },
        gender: 'f',
        life: 'alive',
        createdBy: modAcc,
      });
      await q('update person set account_id = $2 where id = $1', [modPerson.personId, modAcc]);
      await q(`insert into membership (person_id, group_id, basis, status) values ($1, $2, 'marriage', 'active')`, [modPerson.personId, groupId]);
      await grantModerator(modAcc, groupId);
      const modCookie = await login(modAcc);

      // Flexible mode (moderators_only = false)
      const { res, cookie, caseId } = await submitChildClaim('سالم', 'm');
      expect(res.status).toBe(200);

      // Must NOT sit stuck in wave 1 pending_confirm with asked: false waiting 7 days
      const st = await statusOf(cookie);
      expect(st.state === 'pending_confirm' && st.wave === 1 && st.asked === false).toBe(false);

      // Immediately referred to authorized moderator: either expired_unlinked in moderator queue OR verify_claim ask for moderator
      const modPending = (await http().get('/api/claims/pending').set('cookie', modCookie).expect(200)).body as Array<{ id: string }>;
      const modUnlinked = (await http().get('/api/claims/unlinked').set('cookie', modCookie).expect(200)).body as Array<{ id: string; state: string }>;
      const modInbox = (
        await q<{ n: number }>(`select count(*)::int as n from inbox_item where account_id = $1 and kind = 'verify_claim'`, [modAcc])
      ).rows[0]!.n;

      const referredImmediately =
        (st.state === 'expired_unlinked' && modUnlinked.some(x => x.id === caseId)) ||
        (st.asked === true && (modPending.some(x => x.id === caseId) || modInbox > 0));
      expect(referredImmediately).toBe(true);
    });

    it('immediately advances when only a blood-relative moderator exists and non-moderator blood relatives are 0 (moderators_only = false)', async () => {
      // Remove active accounts on all blood relatives except khalid, who is made family_moderator
      const groupId = (
        await q<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage' limit 1`, [P().fahd!])
      ).rows[0]!.group_id;
      await grantModerator(await accountOfPerson(P().khalid!), groupId);
      const khalidCookie = await verified(ctx, 'khalid', 'سعد');

      const { res, cookie, caseId } = await submitChildClaim('سالم', 'm');
      expect(res.status).toBe(200);

      const st = await statusOf(cookie);
      expect(st.state === 'pending_confirm' && st.wave === 1 && st.asked === false).toBe(false);

      const modPending = (await http().get('/api/claims/pending').set('cookie', khalidCookie).expect(200)).body as Array<{ id: string }>;
      const modUnlinked = (await http().get('/api/claims/unlinked').set('cookie', khalidCookie).expect(200)).body as Array<{ id: string }>;
      expect(
        (st.asked === true && modPending.some(x => x.id === caseId)) ||
          (st.state === 'expired_unlinked' && modUnlinked.some(x => x.id === caseId)),
      ).toBe(true);
    });

    it('respects privacy on inviteContext.inviterRelation (actual Arabic relation for authorized viewer, fallback string when hidden/public link)', async () => {
      const fahdCookie = await verified(ctx, 'fahd');
      const nouraCookie = await verified(ctx, 'noura');
      const khalidCookie = await verified(ctx, 'khalid', 'سعد');

      // 1) Public /f/:slug family link keeps inviterRelation === 'أحد أفراد العائلة'
      await http().post('/api/family/share').set('cookie', fahdCookie).send({ slug: 'AlmasriPublicLink' }).expect(200);
      const linkToken = 'family:AlmasriPublicLink';
      const { family: _f, ...bodyNoFamily } = nameOf('سالم', 'm');
      const qRes = (await http().post('/api/join/claim-child').send({ token: linkToken, ...bodyNoFamily })).body;
      expect(qRes).toMatchObject({ state: 'question' });
      const ansRes = await http()
        .post('/api/join/answer')
        .send({ token: qRes.token, attempt: 0, answer: ANSWERS[qRes.prompt]! });
      expect(ansRes.status).toBe(200);
      expect((await statusOf(cookieOf(ansRes))).inviteContext).toEqual({
        via: 'family_link',
        inviterRelation: 'أحد أفراد العائلة',
      });

      // 2) Personal invite by fahd for an unmarried sister/daughter whose name is restricted (mahrams_women):
      //    Create an unmarried female relative (حصة, mahrams_women default, mother=سارة, no father/husband/child -> fallback relatives_confirm)
      const groupId = (
        await q<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage' limit 1`, [P().fahd!])
      ).rows[0]!.group_id;

      // Create an unlinked-parent male sibling of ibrahim? To have kin.title(invited, inviter) without father/husband/child:
      // Actually in schema, kinship graph connects via PARENT_OF and SPOUSE_OF. If an ancestor father is deceased/unnamed? Wait: invites.service.ts only offers checkWith:'father' if father has a given name!
      // Let's create a nameless/blank-given? No, person_name.given is not null. Instead, let's test BOTH:
      // (a) Fahd invites a person whose kinship relation is reliably known (via an ancestor in tree who has no checkWith? Wait: if inviter IS fahd, checkWith:'grandfather' works when father=fahd, OR if invited person is male 'أحمد' with father 'إبراهيم' -> wait: if father is 'إبراهيم', checkWith is 'father'!).
      // Wait: how does relativesConfirm work in join-verification.test.ts W3-16? In W3-16, lone person had NO relations, so kin.has(inviterPerson) was FALSE -> inviterRelation was null!
      // What if a person is a brother of fahd? To be brother of fahd, they share father abdullah -> checkWith is 'father'.
      // Wait: what if `fahd` creates a personal invite for an unmarried daughter `حصة` (`mahrams_women`), and someone ELSE (`noura`) opens `/api/invites/:token`? That doesn't create inviteContext unless relatives_confirm is used OR `checkWith` / `relatives_confirm` is triggered when father has no name? No, when the inviter IS the father (`fahd`) and the daughter has NO grandfather? Look at D-279!
      // If `fahd` invites his own daughter `حصة` and `حصة` has NO grandfather recorded and NO mother recorded -> wait: `fahd` has `abdullah` as father so grandfather IS `abdullah`. What if a NEW user creates a personal invite for his daughter with no grandfather/mother? No, `fahd` has `abdullah`!
      // Wait: what if `abdullah` has `account_id = null` and `fahd` (who IS `abdullah`'s son) invites `noura`? Still `checkWith: 'father'`.
      // How CAN `kin.has(inviterPerson)` be true while `fallback === 'relatives_confirm'`?
      // When the invited person has a recorded `mother` ONLY (no father, no husband, no child)! Wait: checkWith only checks father, husband, child (or grandfather/mother when inviter is father)!
      // Let's verify: if `حصة` (`gender: 'f'`, `mahrams_women`) has `mother` = `سارة` (fahd's mother) -> `fahd` and `noura` share mother `سارة`! `حصة` has NO father, NO husband, NO child!
      // Then:
      // - `kin.has(fahd)` is TRUE (`fahd` is her maternal brother: `أخوك` / `أخوها`!)
      // - `kin.has(noura)` is TRUE (`noura` is her maternal sister!)
      // - `fallback` is `'relatives_confirm'` (no father, husband, or child recorded!)
      const sara = await tx(ctx.pool, async client => {
        const s = await createPerson(client, { name: { given: 'سارة', family: 'الأم' }, gender: 'f', life: 'alive', createdBy: null, groupId });
        const h = await createPerson(client, { name: { given: 'حصة', family: 'الاصطناعي' }, gender: 'f', life: 'alive', createdBy: null, groupId });
        const fahdRec = await ownRecordOf(P().fahd!);
        const nouraRec = await ownRecordOf(P().noura!);
        const cs = await changeSet(client, null, 'test.maternal', {});
        await addRelation(client, 'PARENT_OF', s.recordId, fahdRec, 'confirmed', null, cs);
        await addRelation(client, 'PARENT_OF', s.recordId, nouraRec, 'confirmed', null, cs);
        await addRelation(client, 'PARENT_OF', s.recordId, h.recordId, 'confirmed', null, cs);
        await refreshAll(client);
        return { saraId: s.personId, hissaId: h.personId };
      });
      void sara;

      // Seed `صالح` as noura's son (no father/wife/child recorded -> relatives_confirm, same component as fahd and khalid).
      const salehId = await tx(ctx.pool, async client => {
        const p = await createPerson(client, { name: { given: 'صالح', family: 'الاصطناعي' }, gender: 'm', life: 'alive', createdBy: null, groupId });
        const nouraRec = await ownRecordOf(P().noura!);
        const cs = await changeSet(client, null, 'test.saleh', {});
        await addRelation(client, 'PARENT_OF', nouraRec, p.recordId, 'confirmed', null, cs);
        await refreshAll(client);
        return p.personId;
      });

      // Case 2a: Fahd invites حصة (unmarried sister with mahrams_women default, no father/husband/child -> relatives_confirm)
      const fahdAcc = await accountOfPerson(P().fahd!);
      const tokHissa = await ctx.app.get(InvitesService).createPersonal(fahdAcc, sara.hissaId, 'حصة');
      const rcHissa = await http().post(`/api/invites/${tokHissa}/relatives-confirm`).expect(200);
      void rcHissa;
      const fahdPending = (await http().get('/api/claims/pending').set('cookie', fahdCookie).expect(200)).body as Array<{
        targetId: string;
        inviteContext?: { via: string; inviterRelation: string | null };
      }>;
      const hissaAskForFahd = fahdPending.find(x => x.targetId === sara.hissaId);
      expect(hissaAskForFahd).toBeDefined();
      expect(hissaAskForFahd!.inviteContext?.via).toBe('personal_invite');
      expect(typeof hissaAskForFahd!.inviteContext?.inviterRelation).toBe('string');
      expect(hissaAskForFahd!.inviteContext!.inviterRelation!.length).toBeGreaterThan(0);
      expect(hissaAskForFahd!.inviteContext!.inviterRelation).not.toBe('أحد أفراد العائلة');

      // Case 2b: Noura (woman, default mahrams_women) invites صالح (male maternal brother -> relatives_confirm)
      // - Mahram viewer (fahd) sees actual Arabic relation (not 'أحد أفراد العائلة')
      // - Non-mahram viewer (khalid, cousin of noura) gets privacy-masked 'أحد أفراد العائلة' (NOT null, NOT noura's relation!)
      const nouraAcc = await accountOfPerson(P().noura!);
      const tokSaleh = await ctx.app.get(InvitesService).createPersonal(nouraAcc, salehId, 'صالح');
      const rcSaleh = await http().post(`/api/invites/${tokSaleh}/relatives-confirm`).expect(200);
      const salehStatus = await statusOf(cookieOf(rcSaleh));
      // For unverified claimant viewing status when inviter is a hidden woman, inviterRelation must be 'أحد أفراد العائلة' (not leaked, not null)
      expect(salehStatus.inviteContext).toEqual({
        via: 'personal_invite',
        inviterRelation: 'أحد أفراد العائلة',
      });

      const fahdAsks = (await http().get('/api/claims/pending').set('cookie', fahdCookie).expect(200)).body as Array<{
        targetId: string;
        inviteContext?: { via: string; inviterRelation: string | null };
      }>;
      const salehAskForFahd = fahdAsks.find(x => x.targetId === salehId);
      expect(salehAskForFahd).toBeDefined();
      expect(salehAskForFahd!.inviteContext?.via).toBe('personal_invite');
      expect(typeof salehAskForFahd!.inviteContext?.inviterRelation).toBe('string');
      expect(salehAskForFahd!.inviteContext!.inviterRelation).not.toBe('أحد أفراد العائلة');

      const khalidAsks = (await http().get('/api/claims/pending').set('cookie', khalidCookie).expect(200)).body as Array<{
        targetId: string;
        inviteContext?: { via: string; inviterRelation: string | null };
      }>;
      const salehAskForKhalid = khalidAsks.find(x => x.targetId === salehId);
      expect(salehAskForKhalid).toBeDefined();
      expect(salehAskForKhalid!.inviteContext).toEqual({
        via: 'personal_invite',
        inviterRelation: 'أحد أفراد العائلة',
      });
    });

    it('treats info_incorrect objection as non-overridable in both balanced (required_yes=2) and flexible (required_yes=1) modes', async () => {
      // Seed siblings of fahd so wave 1 has 3 distinct eligible blood relatives
      const nouraAcc = await accountOfPerson(P().noura!);
      const nouraCookie = await verified(ctx, 'noura');
      const groupId = (
        await q<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage' limit 1`, [P().fahd!])
      ).rows[0]!.group_id;

      const makeSibling = async (given: string) => {
        const personId = await tx(ctx.pool, async client => {
          const p = await createPerson(client, { name: { given, family: ctx.demo.family }, gender: 'm', life: 'alive', createdBy: null, groupId });
          const cs = await changeSet(client, null, 'test.sib', {});
          await addRelation(client, 'PARENT_OF', await ownRecordOf(P().abdullah!), p.recordId, 'confirmed', null, cs);
          await refreshAll(client);
          return p.personId;
        });
        const acc = (await q<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
        await q('update person set account_id = $2 where id = $1', [personId, acc]);
        return { accountId: acc, cookie: await login(acc) };
      };

      const hamad = await makeSibling('حمد');
      const nasser = await makeSibling('ناصر');
      const members = [
        { accountId: nouraAcc, cookie: nouraCookie },
        hamad,
        nasser,
      ];

      // 1) Balanced mode (required_yes = 2)
      await q(
        `insert into family_policy (family_id, version, mode, rules)
         values ($1, 1, 'balanced', $2::jsonb)`,
        [groupId, JSON.stringify(TEMPLATES.balanced)],
      );

      const balancedClaim = await submitChildClaim('سالم', 'm');
      expect((await statusOf(balancedClaim.cookie)).required).toBe(2);

      const askedBalanced: string[] = [];
      for (const m of members) {
        const list = (await http().get('/api/claims/pending').set('cookie', m.cookie).expect(200)).body as Array<{ id: string }>;
        if (list.some(x => x.id === balancedClaim.caseId)) askedBalanced.push(m.cookie);
      }
      expect(askedBalanced.length).toBeGreaterThanOrEqual(2);

      const objRes = await http()
        .post(`/api/claims/${balancedClaim.caseId}/vote`)
        .set('cookie', askedBalanced[0]!)
        .send({ answer: 'info_incorrect' });
      expect(objRes.status).toBe(200);
      expect(objRes.body).toEqual({ state: 'disputed' });

      const afterYes = await http()
        .post(`/api/claims/${balancedClaim.caseId}/vote`)
        .set('cookie', askedBalanced[1]!)
        .send({ answer: 'yes' });
      expect(afterYes.status).toBe(200);
      expect(afterYes.body).toEqual({ state: 'disputed' });

      expect((await statusOf(balancedClaim.cookie)).state).toBe('disputed');
      const balancedLinkCount = (
        await q<{ n: number }>(
          `select count(*)::int as n from relation r
             join person_record fr on fr.id = r.from_record
            where fr.person_id = $1 and r.type = 'PARENT_OF'`,
          [P().fahd!],
        )
      ).rows[0]!.n;
      expect(balancedLinkCount).toBe(0);

      // 2) Flexible mode (required_yes = 1)
      await q(
        `insert into family_policy (family_id, version, mode, rules)
         values ($1, 2, 'flexible', $2::jsonb)`,
        [groupId, JSON.stringify(TEMPLATES.flexible)],
      );

      const flexClaim = await submitChildClaim('وليد', 'm');
      expect((await statusOf(flexClaim.cookie)).required).toBe(1);

      const askedFlex: string[] = [];
      for (const m of members) {
        const list = (await http().get('/api/claims/pending').set('cookie', m.cookie).expect(200)).body as Array<{ id: string }>;
        if (list.some(x => x.id === flexClaim.caseId)) askedFlex.push(m.cookie);
      }
      expect(askedFlex.length).toBeGreaterThanOrEqual(2);

      expect(
        (await http().post(`/api/claims/${flexClaim.caseId}/vote`).set('cookie', askedFlex[0]!).send({ answer: 'info_incorrect' })).body,
      ).toEqual({ state: 'disputed' });
      expect(
        (await http().post(`/api/claims/${flexClaim.caseId}/vote`).set('cookie', askedFlex[1]!).send({ answer: 'yes' })).body,
      ).toEqual({ state: 'disputed' });
      expect((await statusOf(flexClaim.cookie)).state).toBe('disputed');
      expect(
        (
          await q<{ n: number }>(
            `select count(*)::int as n from relation r
               join person_record fr on fr.id = r.from_record
              where fr.person_id = $1 and r.type = 'PARENT_OF'`,
            [P().fahd!],
          )
        ).rows[0]!.n,
      ).toBe(0);
    });
  });
});

import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { createPool, PG } from '../src/db/db';
import { hashToken } from '../src/invites/tokens';
import { PAYLOAD, PUSH_SENDER, PushService, type PushSender } from '../src/push/push.service';
import { resetDb, testUrl, verified, type Ctx } from './helpers';

// WP7 Independent Acceptance Tests (D-273):
// - Migration 071_wp7_announcements_metrics.sql
// - POST /api/push/subscribe with optional appId
// - POST /api/push/onboarding-exception (Decision 2 / SA8)
// - Family announcements fan-out & dual-lane PushService.drain() (Decision 3 / Decision 4 / E4 / D-055)

class CapturePushSender implements PushSender {
  readonly enabled = true;
  readonly publicKey = 'test-vapid-public-key';
  sent: Array<{ endpoint: string; payload: string }> = [];
  gone = new Set<string>();

  async send(sub: { endpoint: string; p256dh: string; auth: string }, payload: string) {
    if (this.gone.has(sub.endpoint)) return 'gone' as const;
    this.sent.push({ endpoint: sub.endpoint, payload });
    return 'ok' as const;
  }
}

describe.skipIf(!testUrl)('WP7 family announcements, SA8 exceptions & dual-lane push (D-273)', () => {
  const ctx = {} as Ctx;
  const cap = new CapturePushSender();
  let push: PushService;
  let prevFamilyAppsEnabled: string | undefined;
  let prevAppOrigin: string | undefined;
  let prevExtraHosts: string | undefined;

  beforeAll(async () => {
    if (!new URL(testUrl!).pathname.endsWith('_test')) {
      throw new Error('refusing to wipe a database whose name does not end in _test');
    }
    prevFamilyAppsEnabled = process.env.FAMILY_APPS_ENABLED;
    prevAppOrigin = process.env.APP_ORIGIN;
    prevExtraHosts = process.env.PUSH_EXTRA_HOSTS;
    process.env.FAMILY_APPS_ENABLED = '1';
    process.env.APP_ORIGIN = 'http://localhost';
    process.env.PUSH_EXTRA_HOSTS = 'push.example.test';

    const pool = createPool(testUrl);
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG)
      .useValue(pool)
      .overrideProvider(PUSH_SENDER)
      .useValue(cap)
      .compile();
    const app: INestApplication = mod.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['healthz', 'readyz', 'manifest.webmanifest'] });
    await app.init();
    push = app.get(PushService);
    Object.assign(ctx, { pool, app, http: () => request(app.getHttpServer()) });
  });

  afterAll(async () => {
    await ctx.app?.close();
    if (prevFamilyAppsEnabled === undefined) delete process.env.FAMILY_APPS_ENABLED;
    else process.env.FAMILY_APPS_ENABLED = prevFamilyAppsEnabled;
    if (prevAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevAppOrigin;
    if (prevExtraHosts === undefined) delete process.env.PUSH_EXTRA_HOSTS;
    else process.env.PUSH_EXTRA_HOSTS = prevExtraHosts;
  });

  beforeEach(async () => {
    process.env.FAMILY_APPS_ENABLED = '1';
    ctx.demo = await resetDb(ctx.pool);
    cap.sent = [];
    cap.gone.clear();
  });

  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  async function seedFamilyApp(opts: {
    kinGroupId?: string;
    familyName?: string;
    subdomainLabel: string;
    name: string;
    shortName: string;
    status?: 'draft' | 'published' | 'suspended' | 'retired';
  }): Promise<{ appId: string; kinGroupId: string; revisionId: string }> {
    const status = opts.status ?? 'published';
    let kinGroupId = opts.kinGroupId;
    if (!kinGroupId) {
      const g = await ctx.pool.query<{ id: string }>(
        `insert into kin_group (kind, name) values ('family', $1) returning id`,
        [opts.familyName ?? opts.shortName],
      );
      kinGroupId = g.rows[0]!.id;
    }
    const branding = {
      name: opts.name,
      shortName: opts.shortName,
      description: `التطبيق العائلي لـ ${opts.shortName}`,
      themeColor: '#1C5953',
      backgroundColor: '#F7F2E9',
    };
    const appRow = await ctx.pool.query<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, co_branded, mandatory_push, branding)
       values ($1, $2, $3, true, true, $4::jsonb)
       returning id`,
      [kinGroupId, opts.subdomainLabel, status, JSON.stringify(branding)],
    );
    const appId = appRow.rows[0]!.id;
    const revRow = await ctx.pool.query<{ id: string }>(
      `insert into family_app_revision (app_id, version, snapshot)
       values ($1, 1, $2::jsonb)
       returning id`,
      [appId, JSON.stringify({ branding, coBranded: true, mandatoryPush: true })],
    );
    const revisionId = revRow.rows[0]!.id;
    if (status === 'published') {
      await ctx.pool.query(`update family_app set published_revision_id = $2 where id = $1`, [appId, revisionId]);
    }
    await ctx.pool.query(
      `insert into family_app_alias (label, app_id) values ($1, $2) on conflict (label) do nothing`,
      [opts.subdomainLabel, appId],
    );
    return { appId, kinGroupId, revisionId };
  }

  async function seedDemoAlmasriApp() {
    const g = await ctx.pool.query<{ id: string }>(`select id from kin_group where name = $1 limit 1`, [ctx.demo.family]);
    return seedFamilyApp({
      kinGroupId: g.rows[0]!.id,
      subdomainLabel: 'almasri',
      name: 'تطبيق آل المصري',
      shortName: 'آل المصري',
      status: 'published',
    });
  }

  async function accountOfPerson(personId: string): Promise<string> {
    return (await ctx.pool.query<{ account_id: string }>(`select account_id from person where id = $1`, [personId])).rows[0]!.account_id;
  }

  async function grantModerator(accountId: string, groupId: string) {
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id)
       values ($1, 'family_moderator', 'group', $2)
       on conflict do nothing`,
      [accountId, groupId],
    );
  }

  async function createVerifiedMemberWithBasis(opts: {
    given: string;
    gender: 'm' | 'f';
    groupId: string;
    basis: 'lineage' | 'marriage' | 'other';
    status?: string;
    familyName?: string;
  }) {
    const acc = (await ctx.pool.query<{ id: string }>(`insert into account default values returning id`)).rows[0]!.id;
    const person = (await ctx.pool.query<{ id: string }>(
      `insert into person (account_id, gender, life_status) values ($1, $2, 'alive') returning id`,
      [acc, opts.gender],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $2)`,
      [person, opts.given, opts.familyName ?? ctx.demo.family],
    );
    await ctx.pool.query(
      `insert into membership (person_id, group_id, basis, status) values ($1, $2, $3, $4)`,
      [person, opts.groupId, opts.basis, opts.status ?? 'active'],
    );
    const token = randomBytes(32).toString('base64url');
    await ctx.pool.query(
      `insert into session (account_id, token_hash, device_label) values ($1, $2, 'wp7-test')`,
      [acc, hashToken(token)],
    );
    return { accountId: acc, personId: person, cookie: `qurba_session=${token}` };
  }

  describe('1. Migration 071_wp7_announcements_metrics.sql', () => {
    it('applies 071_wp7_announcements_metrics.sql and creates family_announcement and family_app_daily_metric with expected columns', async () => {
      const mig = await ctx.pool.query<{ name: string }>(
        `select name from schema_migration where name = '071_wp7_announcements_metrics.sql'`,
      );
      expect(mig.rows.map(r => r.name)).toEqual(['071_wp7_announcements_metrics.sql']);

      const tables = await ctx.pool.query<{ table_name: string }>(
        `select table_name from information_schema.tables
          where table_schema = 'public'
            and table_name in ('family_announcement', 'family_app_daily_metric')
          order by table_name`,
      );
      expect(tables.rows.map(r => r.table_name)).toEqual([
        'family_announcement',
        'family_app_daily_metric',
      ]);

      const annCols = await ctx.pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'family_announcement'
          order by column_name`,
      );
      expect(annCols.rows.map(r => r.column_name)).toEqual(
        expect.arrayContaining([
          'id',
          'app_id',
          'kin_group_id',
          'author_account_id',
          'body',
          'recipient_count',
          'created_at',
        ]),
      );

      const metricCols = await ctx.pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'family_app_daily_metric'
          order by column_name`,
      );
      expect(metricCols.rows.map(r => r.column_name)).toEqual(
        expect.arrayContaining([
          'app_id',
          'day',
          'invite_opens',
          'installs',
          'onboarding_complete',
        ]),
      );
    });
  });

  describe('2. POST /api/push/subscribe with optional appId', () => {
    it('stores device.app_id when a valid published appId is provided and leaves it null when omitted', async () => {
      const { appId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');

      await http()
        .post('/api/push/subscribe').set('Host', 'almasri.localhost')
        .set('cookie', fahdCookie)
        .send({
          endpoint: 'https://push.example.test/with-app',
          keys: { p256dh: 'k1', auth: 'a1' },
          standalone: true,
          appId,
        })
        .expect(200);

      const bound = await ctx.pool.query<{ app_id: string | null }>(
        `select app_id from device where endpoint = 'https://push.example.test/with-app'`,
      );
      expect(bound.rows[0]?.app_id).toBe(appId);

      await http()
        .post('/api/push/subscribe')
        .set('cookie', fahdCookie)
        .send({
          endpoint: 'https://push.example.test/general',
          keys: { p256dh: 'k2', auth: 'a2' },
          standalone: true,
        })
        .expect(200);

      const general = await ctx.pool.query<{ app_id: string | null }>(
        `select app_id from device where endpoint = 'https://push.example.test/general'`,
      );
      expect(general.rows[0]?.app_id).toBeNull();
    });

    it('rejects invalid UUID or draft/retired appId with 400', async () => {
      const fahdCookie = await verified(ctx, 'fahd');
      const draftApp = await seedFamilyApp({
        familyName: 'مسودة',
        subdomainLabel: 'draftpush',
        name: 'تطبيق مسودة',
        shortName: 'مسودة',
        status: 'draft',
      });
      const retiredApp = await seedFamilyApp({
        familyName: 'متقاعد',
        subdomainLabel: 'retiredpush',
        name: 'تطبيق متقاعد',
        shortName: 'متقاعد',
        status: 'retired',
      });

      for (const badAppId of ['not-a-uuid', draftApp.appId, retiredApp.appId]) {
        await http()
          .post('/api/push/subscribe')
          .set('cookie', fahdCookie)
          .send({
            endpoint: `https://push.example.test/bad-${badAppId}`,
            keys: { p256dh: 'k', auth: 'a' },
            standalone: true,
            appId: badAppId,
          })
          .expect(400);
      }

      const count = await ctx.pool.query<{ n: number }>(`select count(*)::int as n from device`);
      expect(count.rows[0]!.n).toBe(0);
    });
  });

  describe('3. POST /api/push/onboarding-exception (Decision 2 / SA8)', () => {
    it('records unsupported, provider_error, and accessibility_barrier in onboarding_push_exception + audit_log without revoking membership or general access', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const fahdAcc = await accountOfPerson(P().fahd!);

      for (const reason of ['unsupported', 'provider_error', 'accessibility_barrier'] as const) {
        const res = await http()
          .post('/api/push/onboarding-exception')
          .set('cookie', fahdCookie)
          .send({ appId, reason });
        expect([200, 201]).toContain(res.status);
      }

      const excRows = await ctx.pool.query<{ account_id: string; app_id: string; reason: string }>(
        `select account_id, app_id, reason
           from onboarding_push_exception
          where account_id = $1 and app_id = $2
          order by reason`,
        [fahdAcc, appId],
      );
      expect(excRows.rows.map(r => r.reason)).toEqual([
        'accessibility_barrier',
        'provider_error',
        'unsupported',
      ]);

      const auditRows = await ctx.pool.query<{ action: string; object_ref: string | null; detail: unknown }>(
        `select action, object_ref, detail from audit_log where actor_account_id = $1 order by id`,
        [fahdAcc],
      );
      expect(auditRows.rows.length).toBeGreaterThanOrEqual(3);
      const serializedAudit = JSON.stringify(auditRows.rows);
      expect(serializedAudit).toContain('unsupported');
      expect(serializedAudit).toContain('provider_error');
      expect(serializedAudit).toContain('accessibility_barrier');

      // Membership and general Qorbaa access must stay intact
      const mem = await ctx.pool.query<{ status: string }>(
        `select status from membership where person_id = $1 and group_id = $2`,
        [P().fahd, kinGroupId],
      );
      expect(mem.rows[0]?.status).toBe('active');

      const me = await http().get('/api/auth/me').set('cookie', fahdCookie).expect(200);
      expect(me.body.signedIn).toBe(true);
      await http().get('/api/inbox').set('cookie', fahdCookie).expect(200);
    });

    it('refuses user_denied and not_installed with 400 (SA8 policy)', async () => {
      const { appId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');

      await http().post('/api/push/onboarding-exception').send({ appId, reason: 'unsupported' }).expect(401);

      for (const refused of ['user_denied', 'not_installed']) {
        await http()
          .post('/api/push/onboarding-exception')
          .set('cookie', fahdCookie)
          .send({ appId, reason: refused })
          .expect(400);
      }

      const count = await ctx.pool.query<{ n: number }>(`select count(*)::int as n from onboarding_push_exception`);
      expect(count.rows[0]!.n).toBe(0);
    });
  });

  describe('4. Family announcements & dual-lane PushService.drain() (Decision 3 / Decision 4 / E4)', () => {
    it('enforces family moderator permission (403) and published state (409) on POST /api/family-apps/:groupId/announcements', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const nouraCookie = await verified(ctx, 'noura');
      const fahdAcc = await accountOfPerson(P().fahd!);

      // Unauthenticated -> 401
      await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .send({ body: 'إعلان غير مصرح' })
        .expect(401);

      // Non-moderator -> 403
      await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', nouraCookie)
        .send({ body: 'إعلان من عضو عادي' })
        .expect(403);

      // Grant moderator to fahd, then check draft/suspended -> 409
      await grantModerator(fahdAcc, kinGroupId);

      await ctx.pool.query(`update family_app set status = 'suspended' where id = $1`, [appId]);
      await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body: 'إعلان لتطبيق موقوف' })
        .expect(409);

      const draft = await seedFamilyApp({
        familyName: 'عائلة مسودة',
        subdomainLabel: 'draftann',
        name: 'تطبيق مسودة',
        shortName: 'مسودة',
        status: 'draft',
      });
      await ctx.pool.query(
        `insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active')`,
        [P().fahd, draft.kinGroupId],
      );
      await grantModerator(fahdAcc, draft.kinGroupId);
      await http()
        .post(`/api/family-apps/${draft.kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body: 'إعلان لتطبيق مسودة' })
        .expect(409);
    });

    it('fans out inbox_item only to active verified lineage members without open/paused/rejected verification_case, and serves GET announcements & GET inbox', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const nouraCookie = await verified(ctx, 'noura');
      const fahdAcc = await accountOfPerson(P().fahd!);
      const nouraAcc = await accountOfPerson(P().noura!);
      await grantModerator(fahdAcc, kinGroupId);

      // Excluded members: open/paused/rejected verification_case, spouse, other basis, inactive lineage, stranger
      const openCaseMember = await createVerifiedMemberWithBasis({ given: 'مفتوح', gender: 'm', groupId: kinGroupId, basis: 'lineage' });
      await ctx.pool.query(
        `insert into verification_case (subject_account_id, method, target_person_id, state) values ($1, 'record_claim', $2, 'open')`,
        [openCaseMember.accountId, openCaseMember.personId],
      );

      const pausedCaseMember = await createVerifiedMemberWithBasis({ given: 'موقوف', gender: 'm', groupId: kinGroupId, basis: 'lineage' });
      await ctx.pool.query(
        `insert into verification_case (subject_account_id, method, target_person_id, state) values ($1, 'record_claim', $2, 'paused')`,
        [pausedCaseMember.accountId, pausedCaseMember.personId],
      );

      const rejectedCaseMember = await createVerifiedMemberWithBasis({ given: 'مرفوض', gender: 'm', groupId: kinGroupId, basis: 'lineage' });
      await ctx.pool.query(
        `insert into verification_case (subject_account_id, method, target_person_id, state) values ($1, 'record_claim', $2, 'rejected')`,
        [rejectedCaseMember.accountId, rejectedCaseMember.personId],
      );

      const spouse = await createVerifiedMemberWithBasis({ given: 'مها', gender: 'f', groupId: kinGroupId, basis: 'marriage' });
      const otherRel = await createVerifiedMemberWithBasis({ given: 'طارق', gender: 'm', groupId: kinGroupId, basis: 'other' });
      const inactive = await createVerifiedMemberWithBasis({ given: 'بدر', gender: 'm', groupId: kinGroupId, basis: 'lineage', status: 'inactive' });

      const otherGroup = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'غريبة') returning id`)).rows[0]!.id;
      const stranger = await createVerifiedMemberWithBasis({ given: 'سالم', gender: 'm', groupId: otherGroup, basis: 'lineage', familyName: 'غريبة' });

      const body = 'لقاء العائلة السنوي يوم الجمعة بعد العصر بإذن الله';
      const postRes = await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body });
      expect([200, 201]).toContain(postRes.status);

      const annRows = await ctx.pool.query<{
        app_id: string;
        kin_group_id: string;
        author_account_id: string;
        body: string;
        recipient_count: number;
      }>(`select app_id, kin_group_id, author_account_id, body, recipient_count from family_announcement`);
      expect(annRows.rows).toHaveLength(1);
      expect(annRows.rows[0]).toMatchObject({
        app_id: appId,
        kin_group_id: kinGroupId,
        author_account_id: fahdAcc,
        body,
      });

      const inboxAccounts = (await ctx.pool.query<{ account_id: string }>(
        `select account_id from inbox_item where kind = 'family_announcement'`,
      )).rows.map(r => r.account_id);

      expect(inboxAccounts).toContain(nouraAcc);
      expect(inboxAccounts).not.toContain(openCaseMember.accountId);
      expect(inboxAccounts).not.toContain(pausedCaseMember.accountId);
      expect(inboxAccounts).not.toContain(rejectedCaseMember.accountId);
      expect(inboxAccounts).not.toContain(spouse.accountId);
      expect(inboxAccounts).not.toContain(otherRel.accountId);
      expect(inboxAccounts).not.toContain(inactive.accountId);
      expect(inboxAccounts).not.toContain(stranger.accountId);

      // GET /api/family-apps/:groupId/announcements returns the announcement
      const listRes = await http()
        .get(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .expect(200);
      expect(JSON.stringify(listRes.body)).toContain(body);

      // Recipient GET /api/inbox returns the announcement with body text
      const inboxRes = await http().get('/api/inbox').set('cookie', nouraCookie).expect(200);
      const annItem = (inboxRes.body.items as Array<{ kind: string; text: string }>).find(
        i => i.kind === 'family_announcement',
      );
      expect(annItem).toBeDefined();
      expect(annItem!.text).toContain(body);
    });

    it('queue_push() routes announcement vs ordinary lanes and PushService.drain() drains ordinary before announcement with strictly content-free payloads', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const nouraCookie = await verified(ctx, 'noura');
      const fahdAcc = await accountOfPerson(P().fahd!);
      await grantModerator(fahdAcc, kinGroupId);

      for (const cookie of [fahdCookie, nouraCookie]) {
        await http().put('/api/account/selected-app').set('cookie', cookie).send({ appId }).expect(200);
      }
      // Stranger in another family receives an ordinary inbox item AFTER the announcement is queued
      const otherGroup = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'أخرى') returning id`)).rows[0]!.id;
      const ordinaryUser = await createVerifiedMemberWithBasis({
        given: 'ماجد',
        gender: 'm',
        groupId: otherGroup,
        basis: 'lineage',
        familyName: 'أخرى',
      });

      await http()
        .post('/api/push/subscribe').set('Host', 'almasri.localhost')
        .set('cookie', fahdCookie)
        .send({ endpoint: 'https://push.example.test/fahd', keys: { p256dh: 'k', auth: 'a' }, standalone: true, appId })
        .expect(200);
      await http()
        .post('/api/push/subscribe').set('Host', 'almasri.localhost')
        .set('cookie', nouraCookie)
        .send({ endpoint: 'https://push.example.test/noura', keys: { p256dh: 'k', auth: 'a' }, standalone: true, appId })
        .expect(200);
      await http()
        .post('/api/push/subscribe')
        .set('cookie', ordinaryUser.cookie)
        .send({ endpoint: 'https://push.example.test/ordinary', keys: { p256dh: 'k', auth: 'a' }, standalone: true })
        .expect(200);

      const secretAnnouncementBody = 'اجتماع خاص لآل المصري في قاعة النخيل';
      const postRes = await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body: secretAnnouncementBody });
      expect([200, 201]).toContain(postRes.status);

      // Insert ordinary inbox item AFTER the announcement (so its push_outbox.id is larger)
      await ctx.pool.query(
        `insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'invitee_joined', $2, 'wp7-ord-after-ann')`,
        [ordinaryUser.accountId, `person:${P().noura}`],
      );

      const queued = await ctx.pool.query<{ kind: string; lane: string }>(
        `select kind, lane from push_outbox where state = 'queued' order by id`,
      );
      expect(queued.rows.some(r => r.kind === 'family_announcement' && r.lane === 'announcement')).toBe(true);
      expect(queued.rows.some(r => r.kind === 'invitee_joined' && r.lane === 'ordinary')).toBe(true);

      const result = await push.drain(new Date('2026-12-11T10:00:00Z'));
      expect(result.sent).toBeGreaterThanOrEqual(2);
      expect(cap.sent.length).toBeGreaterThanOrEqual(2);

      // Ordinary lane MUST drain BEFORE announcement lane despite higher id
      expect(cap.sent[0]).toEqual({
        endpoint: 'https://push.example.test/ordinary',
        payload: PAYLOAD,
      });

      const announcementSends = cap.sent.filter(s => s.endpoint !== 'https://push.example.test/ordinary');
      expect(announcementSends.length).toBeGreaterThanOrEqual(1);
      for (const s of announcementSends) {
        const parsed = JSON.parse(s.payload) as { body?: string };
        expect(parsed.body).toBe('لديك إشعار جديد');
        expect(s.payload).not.toContain(secretAnnouncementBody);
        expect(s.payload).not.toContain('النخيل');
        expect(s.payload).not.toContain('فهد');
        expect(s.payload).not.toContain('نورة');
      }
    });

    it('respects category preference news = false by skipping announcement push while keeping inbox delivery', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');
      const nouraCookie = await verified(ctx, 'noura');
      const fahdAcc = await accountOfPerson(P().fahd!);
      const nouraAcc = await accountOfPerson(P().noura!);
      await grantModerator(fahdAcc, kinGroupId);

      await http()
        .post('/api/push/subscribe').set('Host', 'almasri.localhost')
        .set('cookie', nouraCookie)
        .send({ endpoint: 'https://push.example.test/noura-pref', keys: { p256dh: 'k', auth: 'a' }, standalone: true, appId })
        .expect(200);

      await http()
        .put('/api/notifications/prefs')
        .set('cookie', nouraCookie)
        .send({ category: 'news', push: false })
        .expect(200);

      const body = 'إعلان مع إيقاف إشعارات الأخبار على الجهاز';
      const postRes = await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body });
      expect([200, 201]).toContain(postRes.status);

      await push.drain(new Date('2026-12-11T10:00:00Z'));

      expect(cap.sent.some(s => s.endpoint === 'https://push.example.test/noura-pref')).toBe(false);

      const outbox = await ctx.pool.query<{ state: string; reason: string | null }>(
        `select state, reason from push_outbox where account_id = $1 and kind = 'family_announcement'`,
        [nouraAcc],
      );
      expect(outbox.rows[0]).toEqual({ state: 'skipped', reason: 'pref_off' });

      // Inbox still delivers the announcement
      const inbox = await http().get('/api/inbox').set('cookie', nouraCookie).expect(200);
      expect(
        (inbox.body.items as Array<{ kind: string; text: string }>).some(
          i => i.kind === 'family_announcement' && i.text.includes(body),
        ),
      ).toBe(true);
    });

    it('rejects POST /api/push/subscribe with 403 when caller is ineligible for appId, and hides family_announcement from removed members in GET /api/inbox', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const otherApp = await seedFamilyApp({
        familyName: 'عائلة أخرى',
        subdomainLabel: 'otherpush',
        name: 'تطبيق عائلة أخرى',
        shortName: 'أخرى',
        status: 'published',
      });
      const stranger = await createVerifiedMemberWithBasis({
        given: 'غريب',
        gender: 'm',
        groupId: otherApp.kinGroupId,
        basis: 'lineage',
        familyName: 'أخرى',
      });

      await http()
        .post('/api/push/subscribe')
        .set('Host', 'almasri.localhost')
        .set('cookie', stranger.cookie)
        .send({
          endpoint: 'https://push.example.test/stranger-app',
          keys: { p256dh: 'k', auth: 'a' },
          standalone: true,
          appId,
        })
        .expect(403);

      const devCount = await ctx.pool.query<{ n: number }>(
        `select count(*)::int as n from device where endpoint = 'https://push.example.test/stranger-app'`,
      );
      expect(devCount.rows[0]!.n).toBe(0);

      const fahdCookie = await verified(ctx, 'fahd');
      const nouraCookie = await verified(ctx, 'noura');
      const fahdAcc = await accountOfPerson(P().fahd!);
      await grantModerator(fahdAcc, kinGroupId);

      const secretBody = 'إعلان لا يظهر بعد الإزالة من الشجرة';
      await http()
        .post(`/api/family-apps/${kinGroupId}/announcements`)
        .set('cookie', fahdCookie)
        .send({ body: secretBody })
        .expect(201);

      await ctx.pool.query(`update person set removed_at = now() where id = $1`, [P().noura!]);

      const inboxAfterRemoval = await http().get('/api/inbox').set('cookie', nouraCookie).expect(200);
      expect(
        (inboxAfterRemoval.body.items as Array<{ kind: string; text?: string }>).some(
          i => i.kind === 'family_announcement' && (i.text ?? '').includes(secretBody),
        ),
      ).toBe(false);
    });
  });
});

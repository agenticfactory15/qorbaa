import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { createPool, PG } from '../src/db/db';
import { hashToken } from '../src/invites/tokens';
import { resetDb, testUrl, verified, type Ctx } from './helpers';

// WP9 Independent Acceptance Tests (D-273):
// - Zero-PII daily metric counter (POST /api/family-apps/:id/metric)
// - Privacy-preserving 30-day aggregate analytics with small-cell suppression (< 5) (GET /api/family-apps/:groupId/analytics)
// - Stepped-up super_admin manual entitlement & lifecycle control (PUT /api/admin/family-apps/:appId/entitlement)
// - General Qorbaa continuity invariant while family app is suspended or expired

describe.skipIf(!testUrl)('WP9 privacy-preserving analytics & manual entitlement (D-273)', () => {
  const ctx = {} as Ctx;
  let prevFamilyAppsEnabled: string | undefined;
  let prevAppOrigin: string | undefined;

  beforeAll(async () => {
    if (!new URL(testUrl!).pathname.endsWith('_test')) {
      throw new Error('refusing to wipe a database whose name does not end in _test');
    }
    prevFamilyAppsEnabled = process.env.FAMILY_APPS_ENABLED;
    prevAppOrigin = process.env.APP_ORIGIN;
    process.env.FAMILY_APPS_ENABLED = '1';
    process.env.APP_ORIGIN = 'http://localhost';

    const pool = createPool(testUrl);
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG)
      .useValue(pool)
      .compile();
    const app: INestApplication = mod.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['healthz', 'readyz', 'manifest.webmanifest'] });
    await app.init();
    Object.assign(ctx, { pool, app, http: () => request(app.getHttpServer()) });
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

  async function seedFamilyApp(opts: {
    kinGroupId?: string;
    familyName?: string;
    subdomainLabel: string;
    name: string;
    shortName: string;
    status?: 'draft' | 'published' | 'suspended' | 'retired';
    entitlementState?: 'trial' | 'active' | 'grace' | 'expired';
  }): Promise<{ appId: string; kinGroupId: string; revisionId: string }> {
    const status = opts.status ?? 'published';
    const entitlementState = opts.entitlementState ?? 'active';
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
      `insert into family_app (kin_group_id, subdomain_label, status, entitlement_state, co_branded, mandatory_push, branding)
       values ($1, $2, $3, $4, true, true, $5::jsonb)
       returning id`,
      [kinGroupId, opts.subdomainLabel, status, entitlementState, JSON.stringify(branding)],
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

  async function seedDemoAlmasriApp(opts?: {
    status?: 'draft' | 'published' | 'suspended' | 'retired';
    entitlementState?: 'trial' | 'active' | 'grace' | 'expired';
  }) {
    const g = await ctx.pool.query<{ id: string }>(`select id from kin_group where name = $1 limit 1`, [ctx.demo.family]);
    return seedFamilyApp({
      kinGroupId: g.rows[0]!.id,
      subdomainLabel: 'almasri',
      name: 'تطبيق آل المصري',
      shortName: 'آل المصري',
      status: opts?.status ?? 'published',
      entitlementState: opts?.entitlementState ?? 'active',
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

  async function makeSteppedUpAdmin(cookie: string, accountId: string, email = 'wp9-admin@example.test') {
    await ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type)
       values ($1, 'super_admin', 'global')
       on conflict do nothing`,
      [accountId],
    );
    await http().post('/api/auth/password').set('cookie', cookie).send({ email, password: 'admin password' }).expect(200);
    await http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' }).expect(200);
  }

  async function createVerifiedOutsider(given = 'عمر') {
    const g = await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'عائلة أخرى') returning id`);
    const groupId = g.rows[0]!.id;
    const acc = (await ctx.pool.query<{ id: string }>(`insert into account default values returning id`)).rows[0]!.id;
    const person = (await ctx.pool.query<{ id: string }>(
      `insert into person (account_id, gender, life_status) values ($1, 'm', 'alive') returning id`,
      [acc],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into person_name (person_id, given, family, search_key) values ($1, $2, 'أخرى', $2)`,
      [person, given],
    );
    await ctx.pool.query(
      `insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active')`,
      [person, groupId],
    );
    const token = randomBytes(32).toString('base64url');
    await ctx.pool.query(
      `insert into session (account_id, token_hash, device_label) values ($1, $2, 'wp9-outsider')`,
      [acc, hashToken(token)],
    );
    return { accountId: acc, personId: person, groupId, cookie: `qurba_session=${token}` };
  }

  describe('1. Zero-PII Daily Metric Counter (POST /api/family-apps/:id/metric)', () => {
    it('allows unauthenticated increments for published active/trial/grace apps and stores only daily counts', async () => {
      const activeApp = await seedDemoAlmasriApp({ status: 'published', entitlementState: 'active' });
      const trialApp = await seedFamilyApp({
        subdomainLabel: 'altamimi-trial',
        name: 'تطبيق آل التميمي',
        shortName: 'آل التميمي',
        status: 'published',
        entitlementState: 'trial',
      });
      const graceApp = await seedFamilyApp({
        subdomainLabel: 'alharbi-grace',
        name: 'تطبيق آل الحربي',
        shortName: 'آل الحربي',
        status: 'published',
        entitlementState: 'grace',
      });

      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({ kind: 'invite_open' }).expect(200, { ok: true });
      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({ kind: 'invite_open' }).expect(200, { ok: true });
      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({ kind: 'install' }).expect(200, { ok: true });
      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({ kind: 'onboarding_complete' }).expect(200, { ok: true });

      await http().post(`/api/family-apps/${trialApp.appId}/metric`).send({ kind: 'invite_open' }).expect(200, { ok: true });
      await http().post(`/api/family-apps/${graceApp.appId}/metric`).send({ kind: 'install' }).expect(200, { ok: true });

      const row = await ctx.pool.query<{
        invite_opens: number;
        installs: number;
        onboarding_complete: number;
      }>(
        `select invite_opens, installs, onboarding_complete
           from family_app_daily_metric
          where app_id = $1 and day = current_date`,
        [activeApp.appId],
      );
      expect(row.rows).toEqual([{ invite_opens: 2, installs: 1, onboarding_complete: 1 }]);
    });

    it('rejects invalid appId or invalid kind with 400 and rejects draft/suspended/retired/expired apps without inserting rows', async () => {
      const activeApp = await seedDemoAlmasriApp({ status: 'published', entitlementState: 'active' });
      const draftApp = await seedFamilyApp({ subdomainLabel: 'draft-app', name: 'مسودة', shortName: 'مسودة', status: 'draft', entitlementState: 'active' });
      const suspendedApp = await seedFamilyApp({ subdomainLabel: 'susp-app', name: 'موقوف', shortName: 'موقوف', status: 'suspended', entitlementState: 'active' });
      const retiredApp = await seedFamilyApp({ subdomainLabel: 'ret-app', name: 'متوقف', shortName: 'متوقف', status: 'retired', entitlementState: 'active' });
      const expiredApp = await seedFamilyApp({ subdomainLabel: 'exp-app', name: 'منتهي', shortName: 'منتهي', status: 'published', entitlementState: 'expired' });

      await http().post('/api/family-apps/not-a-uuid/metric').send({ kind: 'invite_open' }).expect(400);
      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({ kind: 'view' }).expect(400);
      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({ kind: '' }).expect(400);
      await http().post(`/api/family-apps/${activeApp.appId}/metric`).send({}).expect(400);

      for (const app of [draftApp, suspendedApp, retiredApp, expiredApp]) {
        const res = await http().post(`/api/family-apps/${app.appId}/metric`).send({ kind: 'invite_open' });
        expect([400, 404]).toContain(res.status);
      }

      const unknownRes = await http()
        .post('/api/family-apps/99999999-9999-4999-8999-999999999999/metric')
        .send({ kind: 'install' });
      expect([400, 404]).toContain(unknownRes.status);

      const countRows = await ctx.pool.query<{ n: number }>(`select count(*)::int as n from family_app_daily_metric`);
      expect(countRows.rows[0]!.n).toBe(0);
    });

    it('stores zero PII columns in family_app_daily_metric schema', async () => {
      const cols = await ctx.pool.query<{ column_name: string }>(
        `select column_name
           from information_schema.columns
          where table_schema = 'public' and table_name = 'family_app_daily_metric'`,
      );
      const names = cols.rows.map(r => r.column_name);
      expect(names).not.toContain('account_id');
      expect(names).not.toContain('person_id');
      expect(names).not.toContain('ip');
      expect(names).not.toContain('user_agent');
      expect(names.sort()).toEqual(['app_id', 'day', 'installs', 'invite_opens', 'onboarding_complete']);
    });
  });

  describe('2. Privacy-Preserving 30-Day Aggregate Analytics (GET /api/family-apps/:groupId/analytics)', () => {
    it('enforces family_moderator authorization (401 unauthenticated, 403 member/outsider, 400 invalid UUID)', async () => {
      const { kinGroupId } = await seedDemoAlmasriApp();
      const memberCookie = await verified(ctx, 'noura');
      const outsider = await createVerifiedOutsider();
      const modCookie = await verified(ctx, 'fahd');
      await grantModerator(await accountOfPerson(P().fahd!), kinGroupId);

      await http().get(`/api/family-apps/${kinGroupId}/analytics`).expect(401);
      await http().get(`/api/family-apps/${kinGroupId}/analytics`).set('cookie', memberCookie).expect(403);
      await http().get(`/api/family-apps/${kinGroupId}/analytics`).set('cookie', outsider.cookie).expect(403);
      await http().get('/api/family-apps/not-a-uuid/analytics').set('cookie', modCookie).expect(400);

      const ok = await http().get(`/api/family-apps/${kinGroupId}/analytics`).set('cookie', modCookie).expect(200);
      expect(ok.body.windowDays).toBe(30);
    });

    it('applies < 5 small-cell suppression, distinguishes 0 from 1..4, sums only last 30 days, and omits PII', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const modCookie = await verified(ctx, 'fahd');
      await verified(ctx, 'noura');
      const fahdAccountId = await accountOfPerson(P().fahd!);
      const nouraAccountId = await accountOfPerson(P().noura!);
      await grantModerator(fahdAccountId, kinGroupId);

      // Seed rows:
      // - today: invite_opens = 3, installs = 2, onboarding_complete = 0
      // - 29 days ago (included): invite_opens = 2 (total 5 -> NOT suppressed), installs = 2 (total 4 -> SUPPRESSED)
      // - 30 days ago (excluded): invite_opens = 10, installs = 10, onboarding_complete = 10
      // - 45 days ago (excluded): onboarding_complete = 8
      await ctx.pool.query(
        `insert into family_app_daily_metric (app_id, day, invite_opens, installs, onboarding_complete)
         values
           ($1, current_date, 3, 2, 0),
           ($1, current_date - 29, 2, 2, 0),
           ($1, current_date - 30, 10, 10, 10),
           ($1, current_date - 45, 0, 0, 8)`,
        [appId],
      );

      const res4 = await http().get(`/api/family-apps/${kinGroupId}/analytics`).set('cookie', modCookie).expect(200);
      expect(Object.keys(res4.body).sort()).toEqual(['installs', 'inviteOpens', 'onboardingComplete', 'windowDays']);
      expect(res4.body).toEqual({
        windowDays: 30,
        inviteOpens: { suppressed: false, value: 5 },
        installs: { suppressed: true, value: null },
        onboardingComplete: { suppressed: false, value: 0 },
      });

      // Check boundary values 1, 2, 3 for small-cell suppression and 12 for >= 5
      await ctx.pool.query(`delete from family_app_daily_metric where app_id = $1`, [appId]);
      await ctx.pool.query(
        `insert into family_app_daily_metric (app_id, day, invite_opens, installs, onboarding_complete)
         values ($1, current_date, 1, 3, 12)`,
        [appId],
      );

      const resBounds = await http().get(`/api/family-apps/${kinGroupId}/analytics`).set('cookie', modCookie).expect(200);
      expect(resBounds.body).toEqual({
        windowDays: 30,
        inviteOpens: { suppressed: true, value: null },
        installs: { suppressed: true, value: null },
        onboardingComplete: { suppressed: false, value: 12 },
      });

      const serialized = JSON.stringify(resBounds.body);
      expect(serialized).not.toContain(fahdAccountId);
      expect(serialized).not.toContain(nouraAccountId);
      expect(serialized).not.toContain(P().fahd!);
      expect(serialized).not.toContain(P().noura!);
      expect(serialized).not.toContain('فهد');
      expect(serialized).not.toContain('نورة');

      // Handles 30-day multi-day totals exceeding 32-bit INT_MAX without 500 overflow
      await ctx.pool.query(`delete from family_app_daily_metric where app_id = $1`, [appId]);
      await ctx.pool.query(
        `insert into family_app_daily_metric (app_id, day, invite_opens, installs, onboarding_complete)
         values
           ($1, current_date, 2000000000, 0, 0),
           ($1, current_date - 1, 2000000000, 0, 0)`,
        [appId],
      );
      const largeRes = await http().get(`/api/family-apps/${kinGroupId}/analytics`).set('cookie', modCookie).expect(200);
      expect(largeRes.body.inviteOpens).toEqual({ suppressed: false, value: 4000000000 });
    });
  });

  describe('3. Manual Entitlement & Lifecycle Control (PUT /api/admin/family-apps/:appId/entitlement) & Continuity', () => {
    it('enforces stepped-up super_admin and validates inputs', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const modCookie = await verified(ctx, 'fahd');
      await grantModerator(await accountOfPerson(P().fahd!), kinGroupId);

      const adminCookie = await verified(ctx, 'salman');
      const salmanAcc = await accountOfPerson(P().salman!);
      // Grant super_admin WITHOUT step-up first
      await ctx.pool.query(
        `insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`,
        [salmanAcc],
      );

      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .send({ status: 'suspended', reason: 'اختبار' })
        .expect(401);

      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', modCookie)
        .send({ status: 'suspended', reason: 'اختبار' })
        .expect(403);

      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({ status: 'suspended', reason: 'اختبار' })
        .expect(403);

      // Step up super_admin
      await http().post('/api/auth/password').set('cookie', adminCookie).send({ email: 'wp9-admin@example.test', password: 'admin password' }).expect(200);
      await http().post('/api/admin/step-up').set('cookie', adminCookie).send({ password: 'admin password' }).expect(200);

      await http()
        .put('/api/admin/family-apps/not-a-uuid/entitlement')
        .set('cookie', adminCookie)
        .send({ status: 'suspended', reason: 'اختبار' })
        .expect(400);

      await http()
        .put('/api/admin/family-apps/99999999-9999-4999-8999-999999999999/entitlement')
        .set('cookie', adminCookie)
        .send({ status: 'suspended', reason: 'اختبار' })
        .expect(404);

      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({})
        .expect(400);

      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({ status: 'invalid_status' })
        .expect(400);

      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({ entitlementState: 'paid_pro' })
        .expect(400);
    });

    it('suspends, expires, reactivates with audit_log, and preserves general Qorbaa continuity for members', async () => {
      const { appId } = await seedDemoAlmasriApp({ status: 'published', entitlementState: 'active' });
      const memberCookie = await verified(ctx, 'noura');
      const nouraAccountId = await accountOfPerson(P().noura!);

      const adminCookie = await verified(ctx, 'salman');
      const adminAcc = await accountOfPerson(P().salman!);
      await makeSteppedUpAdmin(adminCookie, adminAcc);

      // Before suspension: branded host and manifest resolve to Almasri app
      await http().get('/api/family-apps/by-host').set('host', 'almasri.localhost').expect(200);
      const brandedManifestBefore = await http().get('/manifest.webmanifest').set('host', 'almasri.localhost').expect(200);
      expect(brandedManifestBefore.body.name).toBe('تطبيق آل المصري');

      // 1) Suspend app
      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({ status: 'suspended', reason: 'مراجعة إدارية' })
        .expect(200);

      await http().get('/api/family-apps/by-host').set('host', 'almasri.localhost').expect(404, { error: 'app_unavailable', generalOrigin: 'http://localhost' });
      await http().get('/manifest.webmanifest').set('host', 'almasri.localhost').expect(404, { error: 'app_unavailable', generalOrigin: 'http://localhost' });
      expect((await http().get('/manifest.webmanifest').set('host', 'localhost').expect(200)).body.name).toBe('قُربى');

      // General Qorbaa continuity invariant while suspended: member never locked out
      const accWhileSusp = await ctx.pool.query<{ status: string }>(`select status from account where id = $1`, [nouraAccountId]);
      expect(accWhileSusp.rows[0]!.status).toBe('active');
      const memWhileSusp = await ctx.pool.query<{ status: string }>(`select status from membership where person_id = $1`, [P().noura!]);
      expect(memWhileSusp.rows.every(r => r.status === 'active')).toBe(true);
      await http().get('/api/auth/me').set('cookie', memberCookie).expect(200);
      await http().get('/api/inbox').set('cookie', memberCookie).expect(200);
      await http().get('/api/tree/recent').set('cookie', memberCookie).expect(200);
      await http().get('/api/groups/mine').set('cookie', memberCookie).expect(200);

      // 2) Expire entitlement
      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({ entitlementState: 'expired', reason: 'انتهاء الفترة اليدوية' })
        .expect(200);

      await http().get('/api/family-apps/by-host').set('host', 'almasri.localhost').expect(404, { error: 'app_unavailable', generalOrigin: 'http://localhost' });
      await http().get('/manifest.webmanifest').set('host', 'almasri.localhost').expect(404, { error: 'app_unavailable', generalOrigin: 'http://localhost' });
      expect((await http().get('/manifest.webmanifest').set('host', 'localhost').expect(200)).body.name).toBe('قُربى');

      // General Qorbaa continuity invariant while expired
      await http().get('/api/auth/me').set('cookie', memberCookie).expect(200);
      await http().get('/api/inbox').set('cookie', memberCookie).expect(200);
      await http().get('/api/tree/recent').set('cookie', memberCookie).expect(200);
      await http().get('/api/groups/mine').set('cookie', memberCookie).expect(200);

      // 3) Reactivate
      await http()
        .put(`/api/admin/family-apps/${appId}/entitlement`)
        .set('cookie', adminCookie)
        .send({ status: 'published', entitlementState: 'active', reason: 'تفعيل يدوي' })
        .expect(200);

      await http().get('/api/family-apps/by-host').set('host', 'almasri.localhost').expect(200);
      const brandedManifestAfter = await http().get('/manifest.webmanifest').set('host', 'almasri.localhost').expect(200);
      expect(brandedManifestAfter.body.name).toBe('تطبيق آل المصري');

      // Audit log entries recorded for all 3 entitlement actions
      const audits = await ctx.pool.query<{ actor_account_id: string; action: string; object_ref: string }>(
        `select actor_account_id, action, object_ref
           from audit_log
          where action = 'family_app.entitlement'
            and object_ref = $1
          order by at asc`,
        [`family_app:${appId}`],
      );
      expect(audits.rows).toHaveLength(3);
      expect(audits.rows.every(a => a.actor_account_id === adminAcc)).toBe(true);
    });
  });
});

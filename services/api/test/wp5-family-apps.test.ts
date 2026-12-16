import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { Pool } from 'pg';
import request from 'supertest';
import webpush from 'web-push';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { iconVersion, iconVersionSql } from '../src/family-apps/icon-version';
import { AppModule } from '../src/app.module';
import { checkEnv } from '../src/config/env';
import { createPool, PG } from '../src/db/db';
import { hashToken } from '../src/invites/tokens';
import { pushSenderFromEnv } from '../src/push/push.service';
import { resetDb, testUrl, verified, type Ctx } from './helpers';

const RESERVED_SUBDOMAINS = ['www', 'api', 'app', 'admin', 'preview', 'staging', 'auth', 'mail'] as const;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePngHeader(buf: Buffer): { width: number; height: number } {
  expect(buf.length).toBeGreaterThanOrEqual(24);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function parseManifestBody(res: request.Response): Record<string, unknown> {
  if (res.body && typeof res.body === 'object' && Object.keys(res.body).length > 0) {
    return res.body as Record<string, unknown>;
  }
  return JSON.parse(res.text) as Record<string, unknown>;
}

async function fetchBinary(http: () => ReturnType<typeof request>, path: string, host: string): Promise<{ status: number; contentType: string; body: Buffer }> {
  const res = await http()
    .get(path)
    .set('Host', host)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  return {
    status: res.status,
    contentType: String(res.headers['content-type'] ?? ''),
    body: res.body as Buffer,
  };
}

// WP5 physical-device VAPID_SUBJECT requirement (D-262 §5): runs unconditionally without a database.
describe('WP5 VAPID_SUBJECT physical-device requirement (D-262 §5)', () => {
  it('pushSenderFromEnv fallback VAPID_SUBJECT uses mailto:support@qorbaa.com and never .invalid', () => {
    const keys = webpush.generateVAPIDKeys();
    const spy = vi.spyOn(webpush, 'setVapidDetails');
    try {
      const sender = pushSenderFromEnv({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey });
      expect(sender.enabled).toBe(true);
      expect(sender.publicKey).toBe(keys.publicKey);
      expect(spy).toHaveBeenCalledTimes(1);
      const subject = spy.mock.calls[0]?.[0];
      expect(subject).toBe('mailto:support@qorbaa.com');
      expect(subject).not.toMatch(/\.invalid/i);
    } finally {
      spy.mockRestore();
    }
    const pushSrc = readFileSync(join(__dirname, '../src/push/push.service.ts'), 'utf8');
    expect(pushSrc).not.toMatch(/operator@invalid|\.invalid/i);
  });

  it('checkEnv flags .invalid VAPID_SUBJECT in production and accepts mailto:support@qorbaa.com', () => {
    const baseProd = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://user:pass@localhost:5432/qurba',
      APP_ORIGIN: 'https://qorbaa.com',
      NOTES_KEY: Buffer.alloc(32, 1).toString('base64'),
      VAPID_PUBLIC_KEY: 'test-public',
      VAPID_PRIVATE_KEY: 'test-private',
    };
    const bad = checkEnv({ ...baseProd, VAPID_SUBJECT: 'mailto:operator@invalid' });
    expect([...bad.errors, ...bad.warnings].some(m => /VAPID_SUBJECT|\.invalid/i.test(m))).toBe(true);

    const good = checkEnv({ ...baseProd, VAPID_SUBJECT: 'mailto:support@qorbaa.com' });
    expect([...good.errors, ...good.warnings].some(m => /VAPID_SUBJECT|\.invalid/i.test(m))).toBe(false);
  });
});

// WP5 Independent Family Apps Platform acceptance suite (D-273, D-274, ADR-1/2/3/5).
describe.skipIf(!testUrl)('WP5 independent family apps platform (D-273, ADR-1/2/3/5)', () => {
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

  it('first application: authorized empty draft is JSON null, reads never create, then save and publish one app', async () => {
    const cookie = await verified(ctx, 'fahd');
    const account = (await ctx.pool.query('select account_id from person where id=$1', [P().fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [P().fahd])).rows[0].group_id;
    const path = `/api/family-apps/${group}/draft`;
    await http().get(path).expect(401);
    await http().get(path).set('cookie', cookie).expect(403);
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    for (let i = 0; i < 2; i++) {
      const empty = await http().get(path).set('cookie', cookie).expect(200);
      expect(empty.headers['content-type']).toMatch(/^application\/json/);
      expect(empty.text).toBe('null');
      expect(JSON.parse(empty.text)).toBeNull();
    }
    expect((await ctx.pool.query('select count(*)::int as n from family_app where kin_group_id=$1', [group])).rows[0].n).toBe(0);
    const draft = await http().put(path).set('cookie', cookie).send({ subdomainLabel: 'first-family', branding: { name: 'تطبيق الفحص', shortName: 'الفحص', themeColor: '#123E3A' } }).expect(200);
    expect(draft.body.status).toBe('draft');
    const loaded = await http().get(path).set('cookie', cookie).expect(200);
    expect(loaded.body.id).toBe(draft.body.id);
    expect(loaded.body.branding.name).toBe('تطبيق الفحص');
    await http().post(`/api/family-apps/${group}/publish`).set('cookie', cookie).send({}).expect(200);
    const published = await http().get(path).set('cookie', cookie).expect(200);
    expect(published.body.status).toBe('published');
    expect(published.body.id).toBe(draft.body.id);
    expect((await ctx.pool.query('select count(*)::int as n from family_app where kin_group_id=$1', [group])).rows[0].n).toBe(1);
    const outsider = await verified(ctx, 'noura');
    await http().get(path).set('cookie', outsider).expect(403);
    process.env.FAMILY_APPS_ENABLED = '0';
    try { await http().get(path).set('cookie', cookie).expect(404); }
    finally { process.env.FAMILY_APPS_ENABLED = '1'; }
  });

  async function seedFamilyApp(opts: {
    kinGroupId?: string;
    familyName?: string;
    subdomainLabel: string;
    name: string;
    shortName: string;
    status?: 'draft' | 'published' | 'suspended' | 'retired';
    themeColor?: string;
    backgroundColor?: string;
    coBranded?: boolean;
    mandatoryPush?: boolean;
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
      short_name: opts.shortName,
      description: `التطبيق العائلي لـ ${opts.shortName}`,
      themeColor: opts.themeColor ?? '#1C5953',
      theme_color: opts.themeColor ?? '#1C5953',
      backgroundColor: opts.backgroundColor ?? '#F7F2E9',
      background_color: opts.backgroundColor ?? '#F7F2E9',
    };
    const appRow = await ctx.pool.query<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, co_branded, mandatory_push, branding)
       values ($1, $2, $3, $4, $5, $6::jsonb)
       returning id`,
      [kinGroupId, opts.subdomainLabel, status, opts.coBranded ?? true, opts.mandatoryPush ?? true, JSON.stringify(branding)],
    );
    const appId = appRow.rows[0]!.id;
    const revRow = await ctx.pool.query<{ id: string }>(
      `insert into family_app_revision (app_id, version, snapshot)
       values ($1, 1, $2::jsonb)
       returning id`,
      [appId, JSON.stringify({ branding, co_branded: opts.coBranded ?? true, mandatory_push: opts.mandatoryPush ?? true })],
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

  async function createVerifiedMemberWithBasis(opts: { given: string; gender: 'm' | 'f'; groupId: string; basis: 'lineage' | 'marriage' | 'other'; status?: string }) {
    const acc = (await ctx.pool.query<{ id: string }>(`insert into account default values returning id`)).rows[0]!.id;
    const person = (await ctx.pool.query<{ id: string }>(
      `insert into person (account_id, gender, life_status) values ($1, $2, 'alive') returning id`,
      [acc, opts.gender],
    )).rows[0]!.id;
    await ctx.pool.query(
      `insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $2)`,
      [person, opts.given, ctx.demo.family],
    );
    await ctx.pool.query(
      `insert into membership (person_id, group_id, basis, status) values ($1, $2, $3, $4)`,
      [person, opts.groupId, opts.basis, opts.status ?? 'active'],
    );
    const token = randomBytes(32).toString('base64url');
    await ctx.pool.query(
      `insert into session (account_id, token_hash, device_label) values ($1, $2, 'wp5-test')`,
      [acc, hashToken(token)],
    );
    return { accountId: acc, personId: person, cookie: `qurba_session=${token}` };
  }

  describe('1. Migrations 068, 069, 070 & SQL triggers/constraints', () => {
    it('creates WP5 tables and columns from migrations 068–070', async () => {
      const migrations = await ctx.pool.query<{ name: string }>(
        `select name from schema_migration where name in ('068_wp5_family_apps.sql', '069_wp5_sso_handoff.sql', '070_wp5_push_routing_exceptions.sql') order by name`,
      );
      expect(migrations.rows.map(r => r.name)).toEqual([
        '068_wp5_family_apps.sql',
        '069_wp5_sso_handoff.sql',
        '070_wp5_push_routing_exceptions.sql',
      ]);

      const tables = await ctx.pool.query<{ table_name: string }>(
        `select table_name from information_schema.tables
          where table_schema = 'public'
            and table_name in ('family_app', 'family_app_revision', 'family_app_alias', 'sso_handoff_ticket', 'onboarding_push_exception')
          order by table_name`,
      );
      expect(tables.rows.map(r => r.table_name)).toEqual([
        'family_app',
        'family_app_alias',
        'family_app_revision',
        'onboarding_push_exception',
        'sso_handoff_ticket',
      ]);

      const cols = await ctx.pool.query<{ table_name: string; column_name: string }>(
        `select table_name, column_name from information_schema.columns
          where table_schema = 'public'
            and ((table_name = 'account' and column_name = 'selected_app_id')
              or (table_name = 'device' and column_name = 'app_id')
              or (table_name = 'push_outbox' and column_name = 'lane'))
          order by table_name, column_name`,
      );
      expect(cols.rows).toEqual([
        { table_name: 'account', column_name: 'selected_app_id' },
        { table_name: 'device', column_name: 'app_id' },
        { table_name: 'push_outbox', column_name: 'lane' },
      ]);
    });

    it('queue_push() sets push_outbox.lane = announcement for family_announcement and ordinary otherwise', async () => {
      await ctx.pool.query(
        `insert into inbox_item (account_id, kind, dedupe_key) values ($1, 'family_announcement', 'wp5-ann-1'), ($1, 'invitee_joined', 'wp5-ord-1')`,
        [ctx.demo.inviterAccountId],
      );
      const outbox = await ctx.pool.query<{ kind: string; lane: string }>(
        `select kind, lane from push_outbox where account_id = $1 and kind in ('family_announcement', 'invitee_joined') order by id`,
        [ctx.demo.inviterAccountId],
      );
      expect(outbox.rows).toEqual([
        { kind: 'family_announcement', lane: 'announcement' },
        { kind: 'invitee_joined', lane: 'ordinary' },
      ]);
    });

    it('rejects all reserved subdomain labels on family_app via SQL CHECK constraint', async () => {
      for (const label of RESERVED_SUBDOMAINS) {
        const g = await ctx.pool.query<{ id: string }>(
          `insert into kin_group (kind, name) values ('family', $1) returning id`,
          [`عائلة-${label}`],
        );
        await expect(
          ctx.pool.query(
            `insert into family_app (kin_group_id, subdomain_label, status, branding) values ($1, $2, 'draft', '{"name":"test"}'::jsonb)`,
            [g.rows[0]!.id, label],
          ),
        ).rejects.toMatchObject({ code: '23514' });
      }
    });
  });

  describe('2. Host resolution, per-host manifest.webmanifest & pure PNG icons (ADR-1, D-262 §5)', () => {
    it('returns unchanged general Qorbaa manifest on the central origin and loopback', async () => {
      await seedDemoAlmasriApp();
      for (const host of ['localhost', '127.0.0.1']) {
        const res = await http().get('/manifest.webmanifest').set('Host', host).expect(200);
        const manifest = parseManifestBody(res);
        expect(manifest.name).toBe('قُربى');
        expect(manifest.start_url).toBe('/');
      }
    });

    it('returns branded manifest with standalone display and real 192/512/maskable PNG icons for family subdomain', async () => {
      await seedDemoAlmasriApp();
      for (const host of ['almasri.localhost', 'almasri.localhost:8080']) {
        const res = await http().get('/manifest.webmanifest').set('Host', host).expect(200);
        const manifest = parseManifestBody(res);
        expect(manifest.name).toBe('تطبيق آل المصري');
        expect(manifest.short_name).toBe('آل المصري');
        expect(manifest.display).toBe('standalone');
        expect(manifest.start_url).toBe('/');
        expect(manifest.scope).toBe('/');

        const icons = manifest.icons as Array<{ src: string; sizes: string; type?: string; purpose?: string }>;
        expect(Array.isArray(icons)).toBe(true);
        expect(icons.some(i => i.type === 'image/svg+xml')).toBe(false);

        const hasPurpose = (icon: { purpose?: string }, target: string) =>
          (icon.purpose ?? 'any').split(/\s+/).includes(target);

        const icon192 = icons.find(i => i.sizes === '192x192' && i.type === 'image/png' && hasPurpose(i, 'any'));
        const icon512Any = icons.find(i => i.sizes === '512x512' && i.type === 'image/png' && hasPurpose(i, 'any'));
        const icon512Mask = icons.find(i => i.sizes === '512x512' && i.type === 'image/png' && hasPurpose(i, 'maskable'));

        expect(icon192).toBeDefined();
        expect(icon512Any).toBeDefined();
        expect(icon512Mask).toBeDefined();

        for (const [icon, expectedSize] of [
          [icon192!, 192],
          [icon512Any!, 512],
          [icon512Mask!, 512],
        ] as const) {
          const img = await fetchBinary(http, icon.src, host);
          expect(img.status).toBe(200);
          expect(img.contentType).toMatch(/^image\/png\b/i);
          expect(parsePngHeader(img.body)).toEqual({ width: expectedSize, height: expectedSize });
        }
      }
    });

    // Owner report 2026-12-16: a new logo (an uploaded photo) never reached the installed app. A photo is stored as JPEG and
    // served as such; every icon address carries ?v= that changes with the logo; the bar takes the app's top-bar colour.
    it('serves a JPEG drawn icon, versions icon addresses by the logo, and uses the top-bar colour', async () => {
      const { appId } = await seedDemoAlmasriApp();
      const host = 'almasri.localhost';
      const jpeg = (size: number) => {
        const b = Buffer.alloc(40);
        b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08]);
        b.writeUInt16BE(size, 13); b.writeUInt16BE(size, 15);
        return `data:image/jpeg;base64,${b.toString('base64')}`;
      };
      const before = parseManifestBody(await http().get('/manifest.webmanifest').set('Host', host).expect(200));
      expect(before.theme_color).toBe('#F7F2E9');
      await ctx.pool.query(`update family_app set branding = branding || $2::jsonb where id = $1`,
        [appId, JSON.stringify({ iconPng: jpeg(512), iconPng192: jpeg(192), surfaceColor: '#FAF7F0' })]);
      const after = parseManifestBody(await http().get('/manifest.webmanifest').set('Host', host).expect(200));
      expect(after.theme_color).toBe('#FAF7F0');
      const icons = after.icons as Array<{ src: string; sizes: string; type: string }>;
      const oldSrc = (before.icons as Array<{ src: string }>)[0]!.src;
      expect(icons[0]!.src).toMatch(/\/icon\/192\.png\?v=[0-9a-f]{10}$/);
      expect(icons[0]!.src).not.toBe(oldSrc);
      expect(icons.every(i => i.type === 'image/jpeg')).toBe(true);
      const img = await fetchBinary(http, icons[1]!.src, host);
      expect(img.contentType).toMatch(/^image\/jpeg\b/i);
      // The SQL form (previews, push) and the TypeScript form (manifest, by-host) agree.
      const { rows: [row] } = await ctx.pool.query<{ v: string; branding: Record<string, unknown> }>(
        `select ${iconVersionSql('a')} as v, a.branding from family_app a where a.id = $1`, [appId]);
      expect(row!.v).toBe(iconVersion(row!.branding));
      expect(icons[0]!.src).toContain(`?v=${row!.v}`);
      const byHost = await http().get('/api/family-apps/by-host').set('Host', host).expect(200);
      expect(byHost.body.iconVersion).toBe(row!.v);
    });

    it('GET /api/family-apps/by-host returns public sanitized branding only and 404 on unknown or retired host', async () => {
      await seedDemoAlmasriApp();
      await seedFamilyApp({
        familyName: 'آل متقاعد',
        subdomainLabel: 'retiredapp',
        name: 'تطبيق متقاعد',
        shortName: 'متقاعد',
        status: 'retired',
      });

      const ok = await http().get('/api/family-apps/by-host').set('Host', 'almasri.localhost').expect(200);
      const serialized = JSON.stringify(ok.body);
      expect(serialized).toContain('تطبيق آل المصري');
      expect(serialized).toContain('آل المصري');
      for (const memberName of ['إبراهيم', 'سعد', 'عبدالله', 'خالد', 'فهد', 'نورة', 'سلمان']) {
        expect(serialized).not.toContain(memberName);
      }

      await http().get('/api/family-apps/by-host').set('Host', 'unknown-family.localhost').expect(404);
      await http().get('/api/family-apps/by-host').set('Host', 'retiredapp.localhost').expect(404);
      await http().get('/api/family-apps/by-host').set('Host', 'qorbaa.com').expect(404);
    });
  });

  describe('3. Cross-origin SSO handoff & host-only cookies (ADR-2, D-274)', () => {
    it('requires signed-in session (401) and rejects unallowed targetOrigin (403)', async () => {
      await seedDemoAlmasriApp();
      const verifier = randomBytes(32).toString('base64url');
      const challengeHash = createHash('sha256').update(verifier).digest('base64url');

      await http()
        .post('/api/auth/handoff')
        .send({ targetOrigin: 'http://almasri.localhost', challengeHash })
        .expect(401);

      const fahdCookie = await verified(ctx, 'fahd');
      await http()
        .post('/api/auth/handoff')
        .set('cookie', fahdCookie)
        .send({ targetOrigin: 'https://evil.example', challengeHash })
        .expect(403);
    });

    it('enforces verifier, origin, expiry, single-use replay, host-only cookie attributes, and sets first_install_at on redeem', async () => {
      const { appId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');

      const issueTicket = async () => {
        const verifier = randomBytes(32).toString('base64url');
        const challengeHash = createHash('sha256').update(verifier).digest('base64url');
        const res = await http()
          .post('/api/auth/handoff')
          .set('Host', 'localhost')
          .set('cookie', fahdCookie)
          .send({ targetOrigin: 'http://almasri.localhost', challengeHash })
          .expect(200);
        expect(typeof res.body.ticket).toBe('string');
        return { ticket: res.body.ticket as string, verifier };
      };

      const beforeInstall = (await ctx.pool.query<{ first_install_at: Date | null }>(
        `select first_install_at from family_app where id = $1`,
        [appId],
      )).rows[0]!;
      expect(beforeInstall.first_install_at).toBeNull();

      // Wrong verifier -> 403
      const t1 = await issueTicket();
      await http()
        .post('/api/auth/handoff/redeem')
        .set('Host', 'almasri.localhost')
        .set('Origin', 'http://almasri.localhost')
        .send({ ticket: t1.ticket, verifier: randomBytes(32).toString('base64url') })
        .expect(403);

      // Wrong Origin header -> 403
      const t2 = await issueTicket();
      await http()
        .post('/api/auth/handoff/redeem')
        .set('Host', 'almasri.localhost')
        .set('Origin', 'https://evil.example')
        .send({ ticket: t2.ticket, verifier: t2.verifier })
        .expect(403);

      // Expired ticket -> 400
      const t3 = await issueTicket();
      await ctx.pool.query(
        `update sso_handoff_ticket set expires_at = now() - interval '1 minute' where ticket_hash = $1`,
        [hashToken(t3.ticket)],
      );
      await http()
        .post('/api/auth/handoff/redeem')
        .set('Host', 'almasri.localhost')
        .set('Origin', 'http://almasri.localhost')
        .send({ ticket: t3.ticket, verifier: t3.verifier })
        .expect(400);

      // Valid redeem -> 200 with host-only HttpOnly SameSite=Lax cookie (NO Domain=)
      const t4 = await issueTicket();
      const redeem = await http()
        .post('/api/auth/handoff/redeem')
        .set('Host', 'almasri.localhost')
        .set('Origin', 'http://almasri.localhost')
        .send({ ticket: t4.ticket, verifier: t4.verifier })
        .expect(200);

      const setCookies = ([] as string[]).concat(redeem.headers['set-cookie'] ?? []);
      const sessionSetCookie = setCookies.find(c => c.startsWith('qurba_session='));
      expect(sessionSetCookie).toBeDefined();
      expect(sessionSetCookie).toMatch(/HttpOnly/i);
      expect(sessionSetCookie).toMatch(/SameSite=Lax/i);
      expect(sessionSetCookie).not.toMatch(/\bDomain=/i);

      const handedOffCookie = sessionSetCookie!.split(';')[0]!;
      const me = await http().get('/api/auth/me').set('Host', 'almasri.localhost').set('cookie', handedOffCookie).expect(200);
      expect(me.body.signedIn).toBe(true);

      // D-274: redeeming SSO ticket sets family_app.first_install_at
      const afterInstall = (await ctx.pool.query<{ first_install_at: Date | null }>(
        `select first_install_at from family_app where id = $1`,
        [appId],
      )).rows[0]!;
      expect(afterInstall.first_install_at).not.toBeNull();

      // Replay of the same ticket -> 400
      await http()
        .post('/api/auth/handoff/redeem')
        .set('Host', 'almasri.localhost')
        .set('Origin', 'http://almasri.localhost')
        .send({ ticket: t4.ticket, verifier: t4.verifier })
        .expect(400);
    });
  });

  describe('4. Eligibility CTE & selected primary app (ADR-5, Decision 5)', () => {
    it('returns published eligible apps only for active verified lineage members without open verification cases, excluding spouses and non-lineage members', async () => {
      const { appId: publishedId, kinGroupId: demoGroupId } = await seedDemoAlmasriApp();
      const draft = await seedFamilyApp({
        familyName: 'فرع مسودة',
        subdomainLabel: 'draftbranch',
        name: 'تطبيق مسودة',
        shortName: 'مسودة',
        status: 'draft',
      });
      await ctx.pool.query(
        `insert into membership (person_id, group_id, basis, status) values ($1, $2, 'lineage', 'active')`,
        [P().fahd, draft.kinGroupId],
      );

      // Anonymous -> 401
      await http().get('/api/join/eligibility').expect(401);

      // Active verified lineage member (fahd) -> sees published app only, not draft
      const fahdCookie = await verified(ctx, 'fahd');
      const fahdRes = await http().get('/api/join/eligibility').set('cookie', fahdCookie).expect(200);
      const fahdApps = (fahdRes.body.apps ?? fahdRes.body.eligibleApps ?? []) as Array<{ id: string }>;
      expect(fahdRes.body.hierarchyCorrupt).toBe(false);
      expect(fahdApps.map(a => a.id)).toEqual([publishedId]);

      // Member with an open verification_case -> excluded
      const nouraCookie = await verified(ctx, 'noura');
      const nouraAcc = (await ctx.pool.query<{ account_id: string }>(`select account_id from person where id = $1`, [P().noura])).rows[0]!.account_id;
      await ctx.pool.query(
        `insert into verification_case (subject_account_id, method, target_person_id, state) values ($1, 'record_claim', $2, 'open')`,
        [nouraAcc, P().noura],
      );
      const nouraRes = await http().get('/api/join/eligibility').set('cookie', nouraCookie).expect(200);
      const nouraApps = (nouraRes.body.apps ?? nouraRes.body.eligibleApps ?? []) as Array<{ id: string }>;
      expect(nouraApps).toEqual([]);

      // Spouse (basis = 'marriage') -> excluded
      const spouse = await createVerifiedMemberWithBasis({ given: 'مها', gender: 'f', groupId: demoGroupId, basis: 'marriage' });
      const spouseRes = await http().get('/api/join/eligibility').set('cookie', spouse.cookie).expect(200);
      expect((spouseRes.body.apps ?? spouseRes.body.eligibleApps ?? [])).toEqual([]);

      // Non-lineage relative (basis = 'other') -> excluded
      const otherRel = await createVerifiedMemberWithBasis({ given: 'طارق', gender: 'm', groupId: demoGroupId, basis: 'other' });
      const otherRes = await http().get('/api/join/eligibility').set('cookie', otherRel.cookie).expect(200);
      expect((otherRes.body.apps ?? otherRes.body.eligibleApps ?? [])).toEqual([]);

      // Inactive lineage membership -> excluded
      const inactive = await createVerifiedMemberWithBasis({ given: 'بدر', gender: 'm', groupId: demoGroupId, basis: 'lineage', status: 'inactive' });
      const inactiveRes = await http().get('/api/join/eligibility').set('cookie', inactive.cookie).expect(200);
      expect((inactiveRes.body.apps ?? inactiveRes.body.eligibleApps ?? [])).toEqual([]);
    });

    it('terminates safely on cyclic kin_group.parent_group_id and flags hierarchyCorrupt: true', async () => {
      const { appId: demoAppId, kinGroupId: demoGroupId } = await seedDemoAlmasriApp();
      const gA = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('tribe', 'قبيلة دورية أ') returning id`)).rows[0]!.id;
      const gB = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name, parent_group_id) values ('fakhdh', 'فخذ دوري ب', $1) returning id`, [gA])).rows[0]!.id;
      await ctx.pool.query(`update kin_group set parent_group_id = $2 where id = $1`, [gA, gB]);
      await ctx.pool.query(`update kin_group set parent_group_id = $2 where id = $1`, [demoGroupId, gA]);

      const cyclicAncestorApp = await seedFamilyApp({
        kinGroupId: gA,
        subdomainLabel: 'cyclicanc',
        name: 'تطبيق دوري',
        shortName: 'دوري',
        status: 'published',
      });

      const fahdCookie = await verified(ctx, 'fahd');
      const res = await http().get('/api/join/eligibility').set('cookie', fahdCookie).expect(200);
      expect(res.body.hierarchyCorrupt).toBe(true);
      const apps = (res.body.apps ?? res.body.eligibleApps ?? []) as Array<{ id: string }>;
      expect(apps.some(a => a.id === cyclicAncestorApp.appId)).toBe(false);
      expect(apps.some(a => a.id === demoAppId)).toBe(true);
    });

    it('PUT /api/account/selected-app allows eligible appId or null and rejects ineligible appId with 403', async () => {
      const { appId: eligibleId } = await seedDemoAlmasriApp();
      const ineligible = await seedFamilyApp({
        familyName: 'آل آخر',
        subdomainLabel: 'otherfam',
        name: 'تطبيق آل آخر',
        shortName: 'آل آخر',
        status: 'published',
      });

      await http().put('/api/account/selected-app').send({ appId: eligibleId }).expect(401);

      const fahdCookie = await verified(ctx, 'fahd');
      const fahdAcc = (await ctx.pool.query<{ account_id: string }>(`select account_id from person where id = $1`, [P().fahd])).rows[0]!.account_id;

      await http().put('/api/account/selected-app').set('cookie', fahdCookie).send({ appId: eligibleId }).expect(200);
      expect((await ctx.pool.query<{ selected_app_id: string | null }>(`select selected_app_id from account where id = $1`, [fahdAcc])).rows[0]!.selected_app_id).toBe(eligibleId);

      await http().put('/api/account/selected-app').set('cookie', fahdCookie).send({ appId: null }).expect(200);
      expect((await ctx.pool.query<{ selected_app_id: string | null }>(`select selected_app_id from account where id = $1`, [fahdAcc])).rows[0]!.selected_app_id).toBeNull();

      await http().put('/api/account/selected-app').set('cookie', fahdCookie).send({ appId: ineligible.appId }).expect(403);
      expect((await ctx.pool.query<{ selected_app_id: string | null }>(`select selected_app_id from account where id = $1`, [fahdAcc])).rows[0]!.selected_app_id).toBeNull();
    });
  });

  describe('5. D-274 install & member-exposure lock signals', () => {
    it('sets first_install_at and first_exposed_at once and keeps timestamps immutable once locked', async () => {
      const { appId } = await seedDemoAlmasriApp();
      const fahdCookie = await verified(ctx, 'fahd');

      const readSignals = async () =>
        (await ctx.pool.query<{ first_install_at: Date | null; first_exposed_at: Date | null }>(
          `select first_install_at, first_exposed_at from family_app where id = $1`,
          [appId],
        )).rows[0]!;

      expect(await readSignals()).toEqual({ first_install_at: null, first_exposed_at: null });

      await http()
        .post(`/api/family-apps/${appId}/signal`)
        .set('cookie', fahdCookie)
        .send({ signal: 'standalone_launch' })
        .expect(200);

      const afterInstall = await readSignals();
      expect(afterInstall.first_install_at).not.toBeNull();
      expect(afterInstall.first_exposed_at).toBeNull();
      const lockedInstallMs = afterInstall.first_install_at!.getTime();

      await new Promise(r => setTimeout(r, 25));
      await http()
        .post(`/api/family-apps/${appId}/signal`)
        .set('cookie', fahdCookie)
        .send({ signal: 'standalone_launch' })
        .expect(200);
      expect((await readSignals()).first_install_at!.getTime()).toBe(lockedInstallMs);

      await http()
        .post(`/api/family-apps/${appId}/signal`)
        .set('cookie', fahdCookie)
        .send({ signal: 'member_exposure' })
        .expect(200);

      const afterExpose = await readSignals();
      expect(afterExpose.first_exposed_at).not.toBeNull();
      const lockedExposeMs = afterExpose.first_exposed_at!.getTime();

      await new Promise(r => setTimeout(r, 25));
      await http()
        .post(`/api/family-apps/${appId}/signal`)
        .set('cookie', fahdCookie)
        .send({ signal: 'member_exposure' })
        .expect(200);
      expect((await readSignals()).first_exposed_at!.getTime()).toBe(lockedExposeMs);
    });
  });

  describe('6. Security review regressions (D-273, D-274, ADR-2)', () => {
    it('rejects IDOR signal lock by non-member/stranger, suspended self-republication, unpublished draft leaks on /by-host, and non-integer rollback', async () => {
      const { appId, kinGroupId } = await seedDemoAlmasriApp();
      const stranger = await seedFamilyApp({
        familyName: 'عائلة غريبة',
        subdomainLabel: 'strangerfam',
        name: 'تطبيق غريبة',
        shortName: 'غريبة',
        status: 'published',
      });
      const fahdCookie = await verified(ctx, 'fahd');
      const fahdAcc = (await ctx.pool.query<{ account_id: string }>(`select account_id from person where id = $1`, [P().fahd])).rows[0]!.account_id;

      // Stranger app signal lock refused (403 not_eligible) and timestamps remain null
      await http().post(`/api/family-apps/${stranger.appId}/signal`).set('cookie', fahdCookie).send({ signal: 'standalone_launch' }).expect(403);
      expect((await ctx.pool.query<{ first_install_at: Date | null }>(`select first_install_at from family_app where id = $1`, [stranger.appId])).rows[0]!.first_install_at).toBeNull();

      // Grant fahd family_moderator on demo family to test draft isolation, non-integer rollback, and suspend guard
      await ctx.pool.query(
        `insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2) on conflict do nothing`,
        [fahdAcc, kinGroupId],
      );

      // Saving draft edits on a published app must NOT mutate live /by-host until published
      await http()
        .put(`/api/family-apps/${kinGroupId}/draft`)
        .set('cookie', fahdCookie)
        .send({ branding: { name: 'تعديل غير منشور', shortName: 'مسودة فقط', themeColor: '#123E3A' } })
        .expect(200);
      const liveBeforePublish = await http().get('/api/family-apps/by-host').set('Host', 'almasri.localhost').expect(200);
      expect(liveBeforePublish.body.branding.name).toBe('تطبيق آل المصري');

      // Non-integer rollback version returns 400 (not 500)
      await http().post(`/api/family-apps/${kinGroupId}/rollback/abc`).set('cookie', fahdCookie).expect(400);

      // Publish makes draft edits live
      await http().post(`/api/family-apps/${kinGroupId}/publish`).set('cookie', fahdCookie).expect(200);
      const liveAfterPublish = await http().get('/api/family-apps/by-host').set('Host', 'almasri.localhost').expect(200);
      expect(liveAfterPublish.body.branding.name).toBe('تعديل غير منشور');

      // Moderator cannot self-republish or edit a suspended app (409)
      await ctx.pool.query(`update family_app set status = 'suspended' where id = $1`, [appId]);
      await http().post(`/api/family-apps/${kinGroupId}/publish`).set('cookie', fahdCookie).expect(409);
      await http().put(`/api/family-apps/${kinGroupId}/draft`).set('cookie', fahdCookie).send({ branding: { name: 'تجاوز' } }).expect(409);
    });
  });
});

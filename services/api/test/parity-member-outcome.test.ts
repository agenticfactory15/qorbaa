import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { createPool, PG } from '../src/db/db';
import { resetDb, testUrl, type Ctx } from './helpers';

// IMPLEMENTER-WRITTEN (not an independent acceptance test): #265 P1, lead ruling R5. The family app's host resolves its
// family through the family's public invite slug, which GET /api/family-apps/by-host now carries as `inviteSlug`
// (already public through /f/<slug>). Nothing personal is added; revoked names are never returned.
describe.skipIf(!testUrl)('P1 member journey: by-host carries the family invite slug (R5)', () => {
  const ctx = {} as Ctx;
  let prevEnabled: string | undefined;
  let prevOrigin: string | undefined;

  beforeAll(async () => {
    if (!new URL(testUrl!).pathname.endsWith('_test')) throw new Error('refusing to wipe a database whose name does not end in _test');
    prevEnabled = process.env.FAMILY_APPS_ENABLED;
    prevOrigin = process.env.APP_ORIGIN;
    process.env.FAMILY_APPS_ENABLED = '1';
    process.env.APP_ORIGIN = 'http://localhost';
    const pool = createPool(testUrl);
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PG).useValue(pool).compile();
    const app: INestApplication = mod.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['healthz', 'readyz', 'manifest.webmanifest'] });
    await app.init();
    Object.assign(ctx, { pool, app, http: () => request(app.getHttpServer()) });
  });

  afterAll(async () => {
    await ctx.app?.close();
    if (prevEnabled === undefined) delete process.env.FAMILY_APPS_ENABLED; else process.env.FAMILY_APPS_ENABLED = prevEnabled;
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = prevOrigin;
  });

  beforeEach(async () => {
    process.env.FAMILY_APPS_ENABLED = '1';
    ctx.demo = await resetDb(ctx.pool);
  });

  async function seedApp(label: string) {
    const group = (await ctx.pool.query<{ id: string }>('select id from kin_group where name = $1 limit 1', [ctx.demo.family])).rows[0]!.id;
    const branding = { name: 'تطبيق آل المصري', shortName: 'آل المصري' };
    const app = (await ctx.pool.query<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, co_branded, mandatory_push, branding)
       values ($1, $2, 'published', false, false, $3::jsonb) returning id`, [group, label, JSON.stringify(branding)])).rows[0]!.id;
    const rev = (await ctx.pool.query<{ id: string }>(
      `insert into family_app_revision (app_id, version, snapshot) values ($1, 1, $2::jsonb) returning id`, [app, JSON.stringify({ branding })])).rows[0]!.id;
    await ctx.pool.query('update family_app set published_revision_id = $2 where id = $1', [app, rev]);
    await ctx.pool.query('insert into family_app_alias (label, app_id) values ($1, $2) on conflict (label) do nothing', [label, app]);
    return { app, group };
  }

  it('returns the live invite slug, which may differ from the app address, and null when the family has none', async () => {
    const { group } = await seedApp('almasri');
    const none = await ctx.http().get('/api/family-apps/by-host').set('Host', 'almasri.localhost').expect(200);
    expect(none.body.inviteSlug).toBeNull();

    await ctx.pool.query('insert into family_invite_name (slug, group_id) values ($1, $2)', ['al-masri-family', group]);
    await ctx.pool.query('update kin_group set invite_slug = $2 where id = $1', [group, 'al-masri-family']);
    const live = await ctx.http().get('/api/family-apps/by-host').set('Host', 'almasri.localhost').expect(200);
    expect(live.body.inviteSlug).toBe('al-masri-family');
    expect(live.body.subdomainLabel).toBe('almasri');
    const info = await ctx.http().get(`/api/join/link/${encodeURIComponent(`family:${live.body.inviteSlug}`)}`).expect(200);
    expect(info.body.family).toBe(ctx.demo.family);

    // A revoked name is never handed out.
    await ctx.pool.query('update family_invite_name set revoked_at = now() where slug = $1', ['al-masri-family']);
    const revoked = await ctx.http().get('/api/family-apps/by-host').set('Host', 'almasri.localhost').expect(200);
    expect(revoked.body.inviteSlug).toBeNull();
  });
});

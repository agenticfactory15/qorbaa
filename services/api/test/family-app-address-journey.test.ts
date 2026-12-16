import { resolve } from 'node:path';
import { validFamilySlug } from '@qurba/arabic';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-292 (owner, 2026-12-13): the app's own address is the invitation and starts the member journey, which verifies relatives
// through the family's link. Publishing therefore makes sure the family has one; the address then carries it on by-host.
describe.skipIf(!testUrl)('publishing a family app gives its family a link name', () => {
  const ctx = {} as Ctx;
  let prev: string | undefined;
  beforeAll(async () => { prev = process.env.FAMILY_APPS_ENABLED; process.env.FAMILY_APPS_ENABLED = '1'; process.env.APP_ORIGIN = 'http://localhost'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; if (prev === undefined) delete process.env.FAMILY_APPS_ENABLED; else process.env.FAMILY_APPS_ENABLED = prev; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('creates a valid link name when the family had none, and keeps an existing one', async () => {
    const c = await verified(ctx, 'fahd');
    const account = (await ctx.pool.query('select account_id from person where id=$1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [ctx.demo.persons.fahd])).rows[0].group_id;
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    await ctx.pool.query('update kin_group set invite_slug = null where id = $1', [group]);
    await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c).send({ subdomainLabel: 'address-app', branding: { name: 'تطبيق العنوان' } }).expect(200);
    await ctx.http().post(`/api/family-apps/${group}/publish`).set('cookie', c).send({}).expect(200);
    const host = await ctx.http().get('/api/family-apps/by-host').set('host', 'address-app.localhost').expect(200);
    expect(validFamilySlug(host.body.inviteSlug)).toBe(true);
    const info = await ctx.http().get(`/api/join/link/${encodeURIComponent(`family:${host.body.inviteSlug}`)}`).expect(200);
    expect(info.body.family).toBe(ctx.demo.family);
    // A later publish keeps the same name.
    await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c).send({ branding: { name: 'تطبيق العنوان ٢' } }).expect(200);
    await ctx.http().post(`/api/family-apps/${group}/publish`).set('cookie', c).send({}).expect(200);
    const again = await ctx.http().get('/api/family-apps/by-host').set('host', 'address-app.localhost').expect(200);
    expect(again.body.inviteSlug).toBe(host.body.inviteSlug);
    // D-292 (owner, 2026-12-13): a family with a published app is invited by the app address; no /f/ is shared.
    const share = await ctx.http().get('/api/family/share').set('cookie', c).expect(200);
    expect(share.body.invite.link).toBe('http://address-app.localhost/');
    expect(share.body.invite.text).toContain('http://address-app.localhost/');
    expect(share.body.invite.text).not.toContain('/f/');
    // Owner report 2026-12-13: the share screen's preview shows the app's icon (a same-origin path), not Qurba's.
    // Lead, owner ruling 2026-12-16 (D-273): icon addresses carry ?v= from the stored icon, so a new logo is a new address.
    expect(share.body.invite.preview.image).toMatch(/^\/api\/family-apps\/[0-9a-f-]{36}\/icon\/192\.png\?v=[0-9a-f]{10}$/);
  });

  it('migration 077 gives an already-published app without a link name a valid one', async () => {
    const c = await verified(ctx, 'fahd');
    const account = (await ctx.pool.query('select account_id from person where id=$1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [ctx.demo.persons.fahd])).rows[0].group_id;
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c).send({ subdomainLabel: 'old-app', branding: { name: 'تطبيق قديم' } }).expect(200);
    await ctx.http().post(`/api/family-apps/${group}/publish`).set('cookie', c).send({}).expect(200);
    await ctx.pool.query('update family_invite_name set revoked_at = now() where group_id = $1', [group]);
    await ctx.pool.query('update kin_group set invite_slug = null where id = $1', [group]);
    await ctx.pool.query(readFileSync(resolve(__dirname, '../migrations/077_family_app_invite_backfill.sql'), 'utf8'));
    const host = await ctx.http().get('/api/family-apps/by-host').set('host', 'old-app.localhost').expect(200);
    expect(validFamilySlug(host.body.inviteSlug)).toBe(true);
    expect(host.body.inviteSlug.startsWith('old-app-')).toBe(true);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Production report 2026-12-12: the first publish failed with «تعذّر النشر الآن، لم يتغير شيء.». The wizard accepts a logo up
// to 512 KB and the server keeps a data URL up to 700,000 characters, so a draft carrying such a logo must be saved, not refused
// by the request body limit.
describe.skipIf(!testUrl)('family app draft with an uploaded logo', () => {
  const ctx = {} as Ctx;
  let prev: string | undefined;
  beforeAll(async () => { prev = process.env.FAMILY_APPS_ENABLED; process.env.FAMILY_APPS_ENABLED = '1'; process.env.APP_ORIGIN = 'http://localhost'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; if (prev === undefined) delete process.env.FAMILY_APPS_ENABLED; else process.env.FAMILY_APPS_ENABLED = prev; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('saves a draft whose logo is near the allowed size', async () => {
    const c = await verified(ctx, 'fahd');
    const account = (await ctx.pool.query('select account_id from person where id=$1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [ctx.demo.persons.fahd])).rows[0].group_id;
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    const logoDataUrl = 'data:image/png;base64,' + 'A'.repeat(690_000);
    const r = await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c)
      .send({ subdomainLabel: 'logo-family', branding: { name: 'تطبيق الشعار', logoMode: 'upload', logoDataUrl, themeColor: '#123E3A' } });
    expect(r.status).toBe(200);
    expect(r.body.branding.logoDataUrl).toBe(logoDataUrl);
  });
});

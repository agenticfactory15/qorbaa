import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { analyticsId } from '../src/analytics/analytics';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-098: usage analytics never carry identity; each member may switch them off.
describe.skipIf(!testUrl)('analytics (D-098)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('the app gets a keyed hash, never the account id; opting out stops it', async () => {
    const c = await verified(ctx, 'fahd');
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].account_id as string;
    const me = (await ctx.http().get('/api/auth/me').set('cookie', c)).body;
    expect(me.analytics).toMatch(/^[0-9a-f]{32}$/);
    expect(me.analytics).toBe(analyticsId(acc));
    expect(me.analytics).not.toContain(acc.replace(/-/g, '').slice(0, 8));
    expect((await ctx.http().get('/api/privacy').set('cookie', c)).body.analyticsOptOut).toBe(false);
    expect((await ctx.http().put('/api/privacy/analytics').set('cookie', c).send({ optOut: 'yes' })).status).toBe(400);
    expect((await ctx.http().put('/api/privacy/analytics').set('cookie', c).send({ optOut: true })).body).toEqual({ optOut: true });
    expect((await ctx.http().get('/api/auth/me').set('cookie', c)).body.analytics).toBeNull();
    expect((await ctx.http().get('/api/privacy').set('cookie', c)).body.analyticsOptOut).toBe(true);
  });
});

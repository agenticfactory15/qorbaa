import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { originGuard } from '../src/config/security';
import { PUSH_SENDER, PushService, type PushSender } from '../src/push/push.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner report 2026-12-17 (D-302): a member of one family app never sees the «choose your main app» step, so nothing set
// account.selected_app_id and delivery skipped every device bound to his family app. Synthetic data only.
const FAMILY = 'http://synthetic.localhost:5173';
const host = (origin: string) => new URL(origin).host;

describe.skipIf(!testUrl)('D-302 family app push delivery without a manual app choice', () => {
  const ctx = {} as Ctx;
  let appId: string;
  let groupId: string;
  const sender: PushSender = { enabled: true, publicKey: 'synthetic', send: vi.fn(async () => 'ok' as const) };

  beforeAll(async () => {
    vi.stubEnv('FAMILY_APPS_ENABLED', '1');
    vi.stubEnv('APP_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('PUSH_EXTRA_HOSTS', 'push.example.test');
    Object.assign(ctx, await startApp([[PUSH_SENDER, sender]]));
    const { default: express } = await import('express');
    const guarded = express();
    guarded.use(originGuard([], ctx.pool));
    guarded.use(ctx.app.getHttpAdapter().getInstance());
    const { default: request } = await import('supertest');
    ctx.http = () => request(guarded);
  });

  afterAll(async () => { await ctx.app?.close(); vi.unstubAllEnvs(); });

  beforeEach(async () => {
    ctx.demo = await resetDb(ctx.pool);
    groupId = (await ctx.pool.query<{ id: string }>('select id from kin_group where name = $1', [ctx.demo.family])).rows[0]!.id;
    appId = (await ctx.pool.query<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, branding)
        values ($1, 'synthetic', 'published', '{"name":"Synthetic Family","notifName":"Synthetic Push"}') returning id`, [groupId])).rows[0]!.id;
    await ctx.pool.query("insert into family_app_alias (label, app_id) values ('synthetic', $1)", [appId]);
    vi.mocked(sender.send).mockClear();
  });

  const subscribe = (session: string, endpoint: string) => ctx.http().post('/api/push/subscribe')
    .set('Host', host(FAMILY)).set('Origin', FAMILY).set('Cookie', session)
    .send({ endpoint, keys: { p256dh: 'synthetic', auth: 'synthetic' } });

  it('makes the family app his main app on his first subscription and delivers to it', async () => {
    const session = await verified(ctx, 'fahd');
    const accountId = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0]!.account_id;
    expect((await ctx.pool.query('select selected_app_id from account where id = $1', [accountId])).rows[0]!.selected_app_id).toBeNull();

    await subscribe(session, 'https://push.example.test/family').expect(200);
    expect((await ctx.pool.query('select selected_app_id from account where id = $1', [accountId])).rows[0]!.selected_app_id).toBe(appId);

    await ctx.pool.query('delete from push_outbox');
    await ctx.pool.query("insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'message', 'message:synthetic', 'message:synthetic')", [accountId]);
    expect(await ctx.app.get(PushService).drain()).toMatchObject({ sent: 1 });
    expect(vi.mocked(sender.send).mock.calls[0]![0].endpoint).toBe('https://push.example.test/family');

    const test = await ctx.http().post('/api/push/test').set('Host', host(FAMILY)).set('Origin', FAMILY).set('Cookie', session).expect(200);
    expect(test.body).toEqual({ sent: 1 });
  });

  it('keeps a main app the member already chose', async () => {
    const session = await verified(ctx, 'fahd');
    const accountId = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0]!.account_id;
    await ctx.pool.query('update account set selected_app_id = $2 where id = $1', [accountId, appId]);
    await subscribe(session, 'https://push.example.test/again').expect(200);
    expect((await ctx.pool.query('select selected_app_id from account where id = $1', [accountId])).rows[0]!.selected_app_id).toBe(appId);
  });

  it('refuses a member who is not eligible and leaves his account untouched', async () => {
    const session = await verified(ctx, 'fahd');
    const accountId = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0]!.account_id;
    await ctx.pool.query('delete from membership where person_id = $1 and group_id = $2', [ctx.demo.persons.fahd, groupId]);
    await subscribe(session, 'https://push.example.test/outsider').expect(403);
    expect((await ctx.pool.query('select selected_app_id from account where id = $1', [accountId])).rows[0]!.selected_app_id).toBeNull();
  });
});

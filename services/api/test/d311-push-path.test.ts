import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setTrackSink } from '../src/analytics/analytics';
import { PUSH_SENDER, PushService, TEST_PAYLOAD, type PushSender } from '../src/push/push.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-311: the admin's push health (outcomes by reason, messages apart, the queue, the worker) and his test through the
// real path: queued in the outbox and sent by the worker, exactly like a message. All data is synthetic (D-057).

class Capture implements PushSender {
  enabled = true; publicKey = 'test-key'; sent: { endpoint: string; payload: string }[] = [];
  async send(s: { endpoint: string }, payload: string) { this.sent.push({ endpoint: s.endpoint, payload }); return 'ok' as const; }
}
type Captured = { distinctId: string; event: string; properties: Record<string, unknown> };

describe.skipIf(!testUrl)('push health and the real-path test (D-311)', () => {
  const ctx = {} as Ctx;
  const cap = new Capture();
  let push: PushService;
  let events: Captured[] = [];
  beforeAll(async () => { process.env.PUSH_EXTRA_HOSTS = 'push.example.test'; Object.assign(ctx, await startApp([[PUSH_SENDER, cap]])); push = ctx.app.get(PushService); });
  afterAll(async () => { setTrackSink(null); await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); cap.sent = []; events = []; setTrackSink(e => events.push(e)); });
  const http = () => ctx.http();

  async function admin() {
    const cf = await verified(ctx, 'fahd');
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].account_id as string;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [acc]);
    await http().post('/api/auth/password').set('cookie', cf).send({ email: 'fahd@example.test', password: 'admin password' });
    await http().post('/api/admin/step-up').set('cookie', cf).send({ password: 'admin password' });
    await http().post('/api/push/subscribe').set('cookie', cf).send({ endpoint: 'https://push.example.test/admin', keys: { p256dh: 'k', auth: 'a' }, standalone: true });
    return { cf, acc };
  }

  it('is for the platform admin only', async () => {
    const cf = await verified(ctx, 'noura');
    expect((await http().get('/api/admin/push/health').set('cookie', cf)).status).toBeGreaterThanOrEqual(401);
    expect((await http().post('/api/admin/push/test-path').set('cookie', cf)).status).toBeGreaterThanOrEqual(401);
  });

  it('the test waits in the queue until the worker sends it, then reports sent', async () => {
    const { cf } = await admin();
    const { id } = (await http().post('/api/admin/push/test-path').set('cookie', cf)).body;
    expect((await http().get(`/api/admin/push/test-path/${id}`).set('cookie', cf)).body).toMatchObject({ state: 'queued', messagesOn: true });
    await push.drain();
    expect((await http().get(`/api/admin/push/test-path/${id}`).set('cookie', cf)).body).toMatchObject({ state: 'sent', reason: 'ok' });
    expect(cap.sent).toEqual([{ endpoint: 'https://push.example.test/admin', payload: TEST_PAYLOAD }]);
    expect((await http().post('/api/admin/push/test-path').set('cookie', cf)).body).toMatchObject({ error: 'too_soon' });
  });

  it('health shows messages by outcome and reason, and each push sends one outcome event with fixed words only', async () => {
    const { cf, acc } = await admin();
    // Signing up the demo family queues other members' items; count only the two messages this test adds.
    await ctx.pool.query('delete from push_outbox');
    await ctx.pool.query(`insert into push_outbox (account_id, kind) values ($1, 'message')`, [acc]);
    await http().put('/api/notifications/prefs').set('cookie', cf).send({ category: 'messages', push: false });
    await ctx.pool.query(`insert into push_outbox (account_id, kind) values ($1, 'message')`, [acc]);
    const before = (await http().get('/api/admin/push/health').set('cookie', cf)).body;
    expect(before.queued).toBe(2);
    await push.drain();
    const h = (await http().get('/api/admin/push/health').set('cookie', cf)).body;
    expect(h.messages7).toEqual(expect.arrayContaining([{ state: 'skipped', reason: 'pref_off', n: 2 }]));
    expect(h).toMatchObject({ queued: 0, worker: { provider: true } });
    const outcomes = events.filter(e => e.event === 'push_outcome');
    expect(outcomes.map(e => e.properties)).toEqual([
      expect.objectContaining({ kind: 'message', outcome: 'skipped', reason: 'pref_off' }),
      expect.objectContaining({ kind: 'message', outcome: 'skipped', reason: 'pref_off' }),
    ]);
    expect(outcomes[0]!.distinctId).not.toContain(acc);
  });

  it('with messages on, a message is sent and counted as sent', async () => {
    const { cf, acc } = await admin();
    await ctx.pool.query(`insert into push_outbox (account_id, kind) values ($1, 'message')`, [acc]);
    await push.drain();
    const h = (await http().get('/api/admin/push/health').set('cookie', cf)).body;
    expect(h.messages7).toEqual([{ state: 'sent', reason: 'ok', n: 1 }]);
  });
});

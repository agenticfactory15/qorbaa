import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate, migrationsDir } from '../src/db/db';
import { seedDemo } from '../src/dev/seed-demo';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGE_PAYLOAD, PAYLOAD, PUSH_SENDER, TEST_PAYLOAD, PushService, type PushSender } from '../src/push/push.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';
import { ANDROID_PUSH_SENDER, type AndroidPushDevice, type AndroidPushRoute, type AndroidPushSender } from '../src/push/fcm.sender';

// Web Push (FR-036, D-055) and preferences (FR-100). A capturing sender stands in for the push services; real delivery to
// Apple and Google is not exercised here (needs VAPID keys and a device; Spike C).
class Capture implements PushSender {
  enabled = true; publicKey = 'test-key'; sent: { endpoint: string; payload: string }[] = []; gone = new Set<string>();
  async send(s: { endpoint: string }, payload: string) { if (this.gone.has(s.endpoint)) return 'gone' as const; this.sent.push({ endpoint: s.endpoint, payload }); return 'ok' as const; }
}
class AndroidCapture implements AndroidPushSender {
  enabled = false;
  sent: { device: AndroidPushDevice; route: AndroidPushRoute }[] = [];
  async send(device: AndroidPushDevice, route: AndroidPushRoute) {
    this.sent.push({ device, route });
    return 'ok' as const;
  }
}
const NOON_RIYADH = new Date('2026-11-13T09:00:00Z'); // 12:00 in Riyadh
const NIGHT_RIYADH = new Date('2026-11-13T21:00:00Z'); // 00:00 in Riyadh


describe.skipIf(!testUrl)('push worker', () => {
  const ctx = {} as Ctx;
  const cap = new Capture();
  const android = new AndroidCapture();
  let push: PushService;
  beforeAll(async () => {
    process.env.PUSH_EXTRA_HOSTS = 'push.example.test';
    Object.assign(ctx, await startApp([[PUSH_SENDER, cap], [ANDROID_PUSH_SENDER, android]]));
    push = ctx.app.get(PushService);
  });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); cap.sent = []; cap.gone.clear(); android.sent = []; android.enabled = false; cap.enabled = true; });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const sub = (c: string, n = 1) => http().post('/api/push/subscribe').set('cookie', c).send({ endpoint: `https://push.example.test/${n}`, keys: { p256dh: 'k', auth: 'a' }, standalone: true });
  const androidState = async (cookie: string) => {
    const r = await http().get('/api/push/android').set('Cookie', cookie).expect(200).expect('Cache-Control', 'no-store');
    expect(r.body.sessionFence).toMatch(/^[0-9a-f]{64}$/);
    return r.body as { binding: string | null; sessionFence: string };
  };
  const register = (cookie: string, data: AndroidPushDevice & { sessionFence: string; expectedPreviousBinding?: string }) =>
    http().post('/api/push/android').set('Cookie', cookie).send(data);

  it('sends Android test and inbox alerts only while the opted-in session is active, independently of Web Push', async () => {
    android.enabled = true;
    cap.enabled = false;
    const member = await verified(ctx, 'fahd');
    const device = { token: 'synthetic_android_device_token', binding: 'f854aac2-868e-466a-9480-9003448936d1' };
    expect((await http().get('/api/push/config')).body).toMatchObject({ enabled: false, androidEnabled: true });
    await http().post('/api/push/android').send(device).expect(401);
    const { sessionFence } = await androidState(member);
    await register(member, { ...device, sessionFence }).expect(200);
    await register(member, { ...device, sessionFence }).expect(200); // A lost response may be retried; it updates the same session rather than duplicating delivery.
    const rows = await ctx.pool.query('select token, binding from android_push_device');
    expect(rows.rows).toEqual([device]);
    expect(await androidState(member)).toEqual({ binding: device.binding, sessionFence });
    await http().post('/api/push/android/test').set('Cookie', member).send({ sessionFence }).expect(200, { sent: 1 });
    expect(android.sent).toEqual([{ device, route: 'test' }]);
    const queue = () => ctx.pool.query(
      "insert into push_outbox (account_id, kind) select account_id, 'comment' from person where id = $1",
      [P().fahd],
    );
    await queue();
    expect(await push.drain()).toMatchObject({ sent: 1 });
    expect(android.sent.at(-1)).toEqual({ device, route: 'inbox' });
    await http().post('/api/auth/logout').set('Cookie', member).expect(200);
    await queue();
    expect(await push.drain()).toMatchObject({ sent: 0, skipped: 1 });
    expect(android.sent).toHaveLength(2);
  });

  it('confirms delivery without extending an idle or revoked session', async () => {
    android.enabled = true;
    const member = await verified(ctx, 'fahd');
    const device = { token: 'synthetic_android_device_token', binding: 'f854aac2-868e-466a-9480-9003448936d1' };
    const { sessionFence } = await androidState(member);
    await register(member, { ...device, sessionFence }).expect(200);
    const [{ session_id: id }] = (await ctx.pool.query('select session_id from android_push_device')).rows;
    const seen = new Date(Date.now() - 30 * 864e5);
    await ctx.pool.query('update session set last_seen = $1 where id = $2', [seen, id]);
    expect((await androidState(member)).binding).toBe(device.binding);
    const activity = await ctx.pool.query('select last_seen from session where id = $1', [id]);
    expect(activity.rows[0].last_seen).toEqual(seen);
    await http().delete(`/api/auth/sessions/${id}`).set('Cookie', member).expect(200);
    await http().get('/api/push/android').set('Cookie', member).expect(401);
    expect(android.sent).toHaveLength(0);
  });

  it('fences an Android test before lookup and sends only the cookie session’s active binding', async () => {
    android.enabled = true;
    const a = await verified(ctx, 'fahd');
    const b = await verified(ctx, 'noura');
    const deviceA = { token: 'synthetic_android_token_for_a', binding: 'a854aac2-868e-466a-9480-9003448936d1' };
    const deviceB = { token: 'synthetic_android_token_for_b', binding: 'b854aac2-868e-466a-9480-9003448936d1' };
    const fenceA = (await androidState(a)).sessionFence;
    const fenceB = (await androidState(b)).sessionFence;
    await register(a, { ...deviceA, sessionFence: fenceA }).expect(200);
    await register(b, { ...deviceB, sessionFence: fenceB }).expect(200);
    const queries = vi.spyOn(ctx.pool, 'query');
    try {
      await http().post('/api/push/android/test').set('Cookie', b).send({ sessionFence: fenceA }).expect(401, { error: 'signed_out' });
      await http().post('/api/push/android/test').set('Cookie', b).send({}).expect(401, { error: 'signed_out' });
      expect(queries.mock.calls.some(([sql]) => typeof sql === 'string' && sql.includes('active_android_push_device'))).toBe(false);
      expect(android.sent).toEqual([]);
    } finally { queries.mockRestore(); }
    await http().post('/api/push/android/test').set('Cookie', b).send({
      sessionFence: fenceB, token: deviceA.token, binding: deviceA.binding,
    }).expect(200, { sent: 1 });
    expect(android.sent).toEqual([{ device: deviceB, route: 'test' }]);
    android.enabled = false;
    await http().post('/api/push/android/test').set('Cookie', a).send({ sessionFence: fenceA }).expect(400, { error: 'push_disabled' });
    expect(android.sent).toHaveLength(1);
  });

  it('cannot send an Android test with a revoked or expired cookie, or after auth but before active lookup', async () => {
    android.enabled = true;
    const a = await verified(ctx, 'fahd');
    const b = await verified(ctx, 'noura');
    const deviceA = { token: 'synthetic_android_token_for_a', binding: 'a854aac2-868e-466a-9480-9003448936d1' };
    const deviceB = { token: 'synthetic_android_token_for_b', binding: 'b854aac2-868e-466a-9480-9003448936d1' };
    const fenceA = (await androidState(a)).sessionFence;
    const fenceB = (await androidState(b)).sessionFence;
    await register(a, { ...deviceA, sessionFence: fenceA }).expect(200);
    await register(b, { ...deviceB, sessionFence: fenceB }).expect(200);
    const testAndroid = push.testAndroid.bind(push);
    // Deliberately revoke after controller authentication but before the active-view read.
    const atLookup = vi.spyOn(push, 'testAndroid').mockImplementationOnce(async (session, stamp) => {
      await ctx.pool.query('update session set revoked_at = now() where id = $1', [session.sessionId]);
      return testAndroid(session, stamp);
    });
    try {
      await http().post('/api/push/android/test').set('Cookie', a).send({ sessionFence: fenceA }).expect(200, { sent: 0 });
    } finally { atLookup.mockRestore(); }
    await http().post('/api/push/android/test').set('Cookie', a).send({ sessionFence: fenceA }).expect(401, { error: 'signed_out' });
    await ctx.pool.query(
      "update session set last_seen = now() - interval '91 days' where id = (select session_id from android_push_device where token = $1)",
      [deviceB.token],
    );
    await http().post('/api/push/android/test').set('Cookie', b).send({ sessionFence: fenceB }).expect(401, { error: 'signed_out' });
    expect(android.sent).toEqual([]);
    expect(cap.sent).toEqual([]);
  });

  it('rejects a different cookie-session fence and a missing fence without moving the Android token', async () => {
    android.enabled = true;
    const a = await verified(ctx, 'fahd');
    const b = await verified(ctx, 'noura');
    const stateA = await androidState(a);
    const stateB = await androidState(b);
    expect(stateA.sessionFence).not.toBe(stateB.sessionFence);
    const device = { token: 'synthetic_android_shared_token', binding: 'f854aac2-868e-466a-9480-9003448936d1' };
    await register(b, { ...device, sessionFence: stateB.sessionFence }).expect(200);
    await register(a, { ...device, sessionFence: stateB.sessionFence }).expect(401, { error: 'signed_out' });
    await http().post('/api/push/android').set('Cookie', a).send(device).expect(401, { error: 'signed_out' });
    expect(await androidState(a)).toEqual(stateA);
    expect(await androidState(b)).toEqual({ ...stateB, binding: device.binding });
    expect(android.sent).toEqual([]);
  });

  it('rechecks logout after the token wait and leaves the new binding intact', async () => {
    android.enabled = true;
    const a = await verified(ctx, 'fahd');
    const b = await verified(ctx, 'noura');
    const token = 'synthetic_android_shared_token';
    const old = { token, binding: 'a854aac2-868e-466a-9480-9003448936d1', sessionFence: (await androidState(a)).sessionFence };
    const next = { token, binding: 'b854aac2-868e-466a-9480-9003448936d1', sessionFence: (await androidState(b)).sessionFence };
    await register(a, old).expect(200);
    await http().post('/api/auth/logout').set('Cookie', a).expect(200);
    await register(b, next).expect(200); // Valid same-token handoff after logout.
    expect((await androidState(b)).binding).toBe(next.binding);

    // Obtain a fresh A session without using an old cookie, then park its already-authenticated registration.
    const reopened = await verified(ctx, 'fahd');
    const pending = { ...old, sessionFence: (await androidState(reopened)).sessionFence };
    const lock = await ctx.pool.connect();
    let inflight: Promise<{ status: number; body: unknown }> | undefined;
    let held = false;
    try {
      const pid = (await lock.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;
      await lock.query('select pg_advisory_lock(hashtextextended($1, 0))', [token]);
      held = true;
      inflight = register(reopened, pending).then(response => ({ status: response.status, body: response.body }));
      let blocked = false;
      for (let attempt = 0; attempt < 150 && !blocked; attempt++) {
        const r = await ctx.pool.query<{ blocked: boolean }>(
          "select exists(select 1 from pg_locks where locktype = 'advisory' and not granted and $1 = any(pg_blocking_pids(pid))) as blocked",
          [pid],
        );
        blocked = r.rows[0]!.blocked;
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
      await http().post('/api/auth/logout').set('Cookie', reopened).expect(200);
    } finally {
      try {
        if (held) await lock.query('select pg_advisory_unlock(hashtextextended($1, 0))', [token]);
      } finally { lock.release(); }
      if (inflight) expect(await inflight).toEqual({ status: 401, body: { error: 'signed_out' } });
    }
    const devices = await ctx.pool.query('select token, binding from android_push_device');
    expect(devices.rows).toEqual([{ token, binding: next.binding }]);
    await register(b, next).expect(200);
    expect((await androidState(b)).binding).toBe(next.binding);
    expect(android.sent).toEqual([]);
  });

  it('transfers a shared token between active sessions only with an exact previous-binding CAS', async () => {
    android.enabled = true;
    const a = await verified(ctx, 'fahd');
    const b = await verified(ctx, 'noura');
    const aStart = await androidState(a);
    const bStart = await androidState(b);
    const token = 'synthetic_android_shared_token';
    const old = { token, binding: 'a854aac2-868e-466a-9480-9003448936d1', sessionFence: aStart.sessionFence };
    const next = { token, binding: 'b854aac2-868e-466a-9480-9003448936d1', sessionFence: bStart.sessionFence };
    const priorB = { ...next, token: 'synthetic_android_other_b_token', binding: 'c854aac2-868e-466a-9480-9003448936d1' };
    const refusal = { error: 'android_binding_conflict' };
    await register(a, old).expect(200);
    await register(b, priorB).expect(200);
    await register(b, next).expect(409, refusal);
    await register(b, { ...next, expectedPreviousBinding: 'invalid-proof' }).expect(409, refusal);
    await register(b, { ...next, expectedPreviousBinding: priorB.binding }).expect(409, refusal);
    await register(b, { ...next, binding: old.binding, expectedPreviousBinding: old.binding }).expect(409, refusal);
    expect(await androidState(a)).toEqual({ ...aStart, binding: old.binding });
    expect(await androidState(b)).toEqual({ ...bStart, binding: priorB.binding });
    const move = { ...next, expectedPreviousBinding: old.binding };
    await register(b, move).expect(200);
    expect(await androidState(a)).toEqual(aStart);
    expect(await androidState(b)).toEqual({ ...bStart, binding: next.binding });
    // The previous owner is still logged in, but a delayed request no longer describes the active binding.
    await register(a, { ...old, expectedPreviousBinding: old.binding }).expect(409, refusal);
    await register(b, move).expect(200); // Lost response; exact same-session retry needs no new proof.
    expect((await ctx.pool.query('select token, binding from android_push_device')).rows).toEqual([{ token, binding: next.binding }]);
    expect(android.sent).toEqual([]);
  });

  it('allows a fresh same-token opt-in when the prior session has expired', async () => {
    android.enabled = true;
    const a = await verified(ctx, 'fahd');
    const b = await verified(ctx, 'noura');
    const token = 'synthetic_android_shared_token';
    const old = { token, binding: 'a854aac2-868e-466a-9480-9003448936d1', sessionFence: (await androidState(a)).sessionFence };
    const next = { token, binding: 'b854aac2-868e-466a-9480-9003448936d1', sessionFence: (await androidState(b)).sessionFence };
    await register(a, old).expect(200);
    expect(await register(b, next).expect(409)).toMatchObject({ body: { error: 'android_binding_conflict' } });
    await ctx.pool.query(
      "update session set last_seen = now() - interval '91 days' where id = (select session_id from android_push_device where token = $1)",
      [token],
    );
    await register(a, old).expect(401, { error: 'signed_out' });
    await register(b, next).expect(200);
    expect((await androidState(b)).binding).toBe(next.binding);
    expect((await ctx.pool.query('select token, binding from android_push_device')).rows).toEqual([{ token, binding: next.binding }]);
    expect(android.sent).toEqual([]);
  });

  it('adds just Android migration 063 to a populated 062 database, preserving existing Web Push', async () => {
    const source = migrationsDir();
    const old = mkdtempSync(join(tmpdir(), 'qorbaa-android-before-'));
    try {
      const files = readdirSync(source).filter(name => /^\d{3}_.+\.sql$/.test(name)).sort();
      expect(files.map(name => Number(name.slice(0, 3)))).toEqual(Array.from({ length: 63 }, (_, n) => n + 1));
      for (const name of files.slice(0, 62)) copyFileSync(join(source, name), join(old, name));
      await ctx.pool.query('drop schema public cascade; create schema public;');
      expect(await migrate(ctx.pool, old)).toEqual(files.slice(0, 62));
      ctx.demo = await seedDemo(ctx.pool);
      const cookie = await verified(ctx, 'fahd');
      await sub(cookie).expect(200);
      expect((await ctx.pool.query("select to_regclass('android_push_device') as name")).rows[0]!.name).toBeNull();
      expect(await migrate(ctx.pool)).toEqual(['063_android_push.sql']);
      expect(await migrate(ctx.pool)).toEqual([]);
      expect((await ctx.pool.query('select name from schema_migration order by name')).rows.map(r => r.name)).toEqual(files);
      expect((await ctx.pool.query('select endpoint from device')).rows).toEqual([{ endpoint: 'https://push.example.test/1' }]);
      expect((await http().get('/api/push/config')).body).not.toHaveProperty('androidEnabled');
      expect((await http().get('/api/push/android').set('Cookie', cookie)).body).toEqual({ binding: null });
      expect((await http().post('/api/push/android').set('Cookie', cookie).send({
        token: 'synthetic_android_device_token', binding: 'f854aac2-868e-466a-9480-9003448936d1',
      })).body).toEqual({ error: 'push_disabled' });
    } finally { rmSync(old, { recursive: true, force: true }); }
  });

  it('preserves the correction and aid preferences on both providers for governance events', async () => {
    android.enabled = true;
    const cookie = await verified(ctx, 'fahd');
    await sub(cookie).expect(200);
    const device = { token: 'synthetic_android_device_token', binding: 'f854aac2-868e-466a-9480-9003448936d1' };
    await register(cookie, { ...device, sessionFence: (await androidState(cookie)).sessionFence }).expect(200);
    for (const category of ['corrections', 'aid']) {
      await http().put('/api/notifications/prefs').set('Cookie', cookie).send({ category, push: false }).expect(200);
    }
    const queue = async (kind: string) => ctx.pool.query(
      'insert into push_outbox (account_id, kind) select account_id, $2 from person where id = $1', [P().fahd, kind],
    );
    const suppressed = ['gov_request', 'gov_result', 'fund_approval', 'fund_account_changed', 'fund_succession'];
    for (const kind of suppressed) await queue(kind);
    await queue('tree_photo');
    expect(await push.drain()).toMatchObject({ sent: 1 });
    const terminal = await ctx.pool.query('select kind, state, reason from push_outbox where kind = any($1::text[]) order by kind', [suppressed]);
    expect(terminal.rows).toEqual([...suppressed].sort().map(kind => ({ kind, state: 'skipped', reason: 'pref_off' })));
    expect(cap.sent).toEqual([{ endpoint: 'https://push.example.test/1', payload: PAYLOAD }]);
    expect(android.sent).toEqual([{ device, route: 'inbox' }]);
  });

  it('an inbox item becomes one content-free push; nothing about anyone is sent', async () => {
    const cf = await verified(ctx, 'fahd');
    await sub(cf);
    await verified(ctx, 'noura');
    const inv = (await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cf)).body;
    await http().post(`/api/invites/${inv.link.split('/').pop()}/verify`).send({ fatherName: 'خالد' });
    expect(await push.drain(NOON_RIYADH)).toMatchObject({ sent: 1 });
    expect(cap.sent).toEqual([{ endpoint: 'https://push.example.test/1', payload: PAYLOAD }]);
    expect(PAYLOAD).not.toMatch(/سلمان|فهد|نورة/);
    expect(JSON.parse(PAYLOAD)).toEqual({ title: 'قُربى', body: 'لديك إشعار جديد', url: '/inbox' });
  });

  it('a category turned off sends no push, but the inbox still has the item (FR-100)', async () => {
    const cf = await verified(ctx, 'fahd');
    await sub(cf);
    expect((await http().put('/api/notifications/prefs').set('cookie', cf).send({ category: 'joins', push: false })).body).toMatchObject({ joins: false, news: true });
    const inv = (await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cf)).body;
    await http().post(`/api/invites/${inv.link.split('/').pop()}/verify`).send({ fatherName: 'خالد' });
    await push.drain(NOON_RIYADH);
    expect(cap.sent).toEqual([]);
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items).toHaveLength(1);
  });

  it('D-130 and the owner (2026-11-24): no quiet hours and no ten-minute window; every new item and every message is pushed at once', async () => {
    const cf = await verified(ctx, 'fahd');
    await sub(cf);
    const cn = await verified(ctx, 'noura');
    const post = (await http().post('/api/posts').set('cookie', cf).send({ kind: 'text', body: 'السلام عليكم' })).body;
    await http().post(`/api/posts/${post.id}/comments`).set('cookie', cn).send({ body: 'وعليكم السلام' });
    expect(await push.drain(NIGHT_RIYADH)).toMatchObject({ sent: 1 }); // 00:00 in Riyadh: sent, not held
    expect(cap.sent).toHaveLength(1);
    // a minute later: a new inbox item is pushed too (it used to wait ten minutes)
    const inv = (await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cf)).body;
    await http().post(`/api/invites/${inv.link.split('/').pop()}/verify`).send({ fatherName: 'خالد' });
    expect(await push.drain(new Date(NIGHT_RIYADH.getTime() + 60_000))).toMatchObject({ sent: 1, skipped: 0 });
    // three messages in a row: three pushes, each content-free, opening the messages tab
    const t = (await http().post('/api/threads').set('cookie', cn).send({ context: 'kin', personId: P().fahd, named: true })).body.id;
    for (const body of ['السلام عليكم', 'كيف حالك؟', 'أين أنت؟']) await http().post(`/api/threads/${t}/messages`).set('cookie', cn).send({ body });
    expect(await push.drain(new Date(NIGHT_RIYADH.getTime() + 120_000))).toMatchObject({ sent: 3, skipped: 0 });
    expect(cap.sent.slice(-3).map(x => x.payload)).toEqual([MESSAGE_PAYLOAD, MESSAGE_PAYLOAD, MESSAGE_PAYLOAD]);
    expect(JSON.parse(MESSAGE_PAYLOAD)).toEqual({ title: 'قُربى', body: 'لديك إشعار جديد', url: '/inbox#messages' });
    expect(MESSAGE_PAYLOAD).not.toMatch(/نورة|فهد|السلام/);
    expect((await ctx.pool.query(`select count(*)::int as n from push_outbox where state = 'queued' or reason = 'rate'`)).rows[0].n).toBe(0);
    // messages have their own switch
    await http().put('/api/notifications/prefs').set('cookie', cf).send({ category: 'messages', push: false });
    await http().post(`/api/threads/${t}/messages`).set('cookie', cn).send({ body: 'رسالة رابعة' });
    expect(await push.drain(new Date(NIGHT_RIYADH.getTime() + 180_000))).toMatchObject({ sent: 0, skipped: 1 });
  });

  it('D-131: a member\'s test notification is content-free, to his own devices only, once a minute', async () => {
    const cf = await verified(ctx, 'fahd');
    await sub(cf);
    const cn = await verified(ctx, 'noura');
    await http().post('/api/push/subscribe').set('cookie', cn).send({ endpoint: 'https://push.example.test/9', keys: { p256dh: 'k', auth: 'a' } });
    expect((await http().post('/api/push/test').set('cookie', cf)).body).toEqual({ sent: 1 });
    expect(cap.sent).toEqual([{ endpoint: 'https://push.example.test/1', payload: TEST_PAYLOAD }]);
    expect(JSON.parse(TEST_PAYLOAD)).toEqual({ title: 'قُربى', body: 'هكذا تصلك تنبيهات قُربى', url: '/notifications' });
    expect((await http().post('/api/push/test').set('cookie', cf)).body).toEqual({ error: 'too_soon' });
    expect((await http().post('/api/push/test')).status).toBe(401);
  });

  it('D-131: the super admin sees counts only of members push can reach; others cannot', async () => {
    const cf = await verified(ctx, 'fahd');
    await sub(cf);
    await verified(ctx, 'noura');
    expect((await http().get('/api/admin/push').set('cookie', cf)).status).toBeGreaterThanOrEqual(401);
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().fahd])).rows[0].account_id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [acc]);
    await http().post('/api/auth/password').set('cookie', cf).send({ email: 'fahd@example.test', password: 'admin password' });
    await http().post('/api/admin/step-up').set('cookie', cf).send({ password: 'admin password' });
    const r = (await http().get('/api/admin/push').set('cookie', cf)).body;
    expect(r).toMatchObject({ withPush: 1, installed: 1 });
    expect(r.members).toBeGreaterThanOrEqual(2);
    expect(Object.keys(r).sort()).toEqual(['installed', 'members', 'noDevice7', 'sent7', 'withPush']);
  });

  it('expired subscriptions are removed; without a provider nothing is sent and the config says so', async () => {
    const cf = await verified(ctx, 'fahd');
    await sub(cf, 1); await sub(cf, 2);
    cap.gone.add('https://push.example.test/2');
    const inv = (await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cf)).body;
    await http().post(`/api/invites/${inv.link.split('/').pop()}/verify`).send({ fatherName: 'خالد' });
    await push.drain(NOON_RIYADH);
    expect((await ctx.pool.query('select endpoint from device')).rows).toEqual([{ endpoint: 'https://push.example.test/1' }]);
    expect((await http().get('/api/push/config')).body).toEqual({ enabled: true, publicKey: 'test-key', categories: ['joins', 'news', 'comments', 'corrections', 'aid', 'games', 'messages'] });
    expect((await http().post('/api/push/subscribe').set('cookie', cf).send({ endpoint: 'http://insecure', keys: { p256dh: 'k', auth: 'a' } })).body).toEqual({ error: 'subscription_invalid' });
    // security review #6: no other host (no server-side request to internal addresses), no takeover of another member's device
    expect((await http().post('/api/push/subscribe').set('cookie', cf).send({ endpoint: 'https://169.254.169.254/latest', keys: { p256dh: 'k', auth: 'a' } })).body).toEqual({ error: 'subscription_invalid' });
    const cn = await verified(ctx, 'noura');
    expect((await http().post('/api/push/subscribe').set('cookie', cn).send({ endpoint: 'https://push.example.test/1', keys: { p256dh: 'x', auth: 'y' } })).body).toEqual({ error: 'subscription_invalid' });
    expect((await ctx.pool.query(`select count(*)::int as n from device d join person p on p.account_id = d.account_id where p.id = $1`, [P().fahd])).rows[0].n).toBe(1);
  });
});

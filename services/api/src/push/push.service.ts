import { BadRequestException, ConflictException, Inject, Injectable, OnModuleDestroy, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import webpush from 'web-push';
import { PG, tx } from '../db/db';
import type { CurrentSession } from '../identity/sessions.service';
import { ANDROID_PUSH_SENDER, type AndroidPushDevice, type AndroidPushRoute, type AndroidPushSender } from './fcm.sender';

// Web Push (FR-036, D-055) with preferences by category (FR-100). Push only says «لديك إشعار جديد» and opens the inbox:
// no names, no text (D-055, D-041: push services are outside the Kingdom). Sent at any hour: the quiet hours 22:00–07:00
// were removed (D-130). The ten-minute window was removed too (owner, 2026-11-24): every new inbox item and every
// message queues its push at once. The member's category preferences stay.

// A versioned non-bearer comparison tag for the same cookie session, not a new credential.
// session.id is an internal random UUID (migration 001); never expose it or hash a cookie.
function androidSessionFence(sessionId: string): string {
  return createHash('sha256').update('qorbaa:android-push:session-fence:v1\0').update(sessionId).digest('hex');
}

const ANDROID_BINDING = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const PUSH_SENDER = Symbol('PUSH_SENDER');
export interface PushSender { readonly enabled: boolean; readonly publicKey: string | null; send(sub: { endpoint: string; p256dh: string; auth: string }, payload: string): Promise<'ok' | 'gone' | 'error'> }

export class NoPushSender implements PushSender { readonly enabled = false; readonly publicKey = null; async send() { return 'error' as const; } }
export class VapidPushSender implements PushSender {
  readonly enabled = true;
  constructor(readonly publicKey: string, privateKey: string, subject: string) { webpush.setVapidDetails(subject, publicKey, privateKey); }
  async send(sub: { endpoint: string; p256dh: string; auth: string }, payload: string) {
    try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, { TTL: 24 * 3600 }); return 'ok' as const; }
    catch (e) { const s = (e as { statusCode?: number }).statusCode; return s === 404 || s === 410 ? 'gone' as const : 'error' as const; }
  }
}
export function pushSenderFromEnv(env = process.env): PushSender {
  return env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? new VapidPushSender(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT ?? 'mailto:operator@invalid') : new NoPushSender();
}

export const CATEGORIES = ['joins', 'news', 'comments', 'corrections', 'aid', 'games', 'messages'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_OF: Record<string, Category | 'account'> = {
  invitee_joined: 'joins', invite_not_him: 'joins', recovered_by_relative: 'joins', claim_verified: 'joins', linked_relative_joined: 'joins', family_link_suggestion: 'joins',
  post_consent: 'news', post_declined: 'news', gathering: 'news',
  comment: 'comments', message: 'messages',
  confirm_change: 'corrections', verify_claim: 'corrections', report: 'corrections', gov_request: 'corrections', gov_result: 'corrections', tree_photo: 'account', fund_approval: 'aid', fund_account_changed: 'aid', fund_succession: 'aid',
  referral_consent: 'aid', help_request: 'aid', fund_nomination: 'aid', fund_granted: 'aid', contribution_declared: 'aid', help_request_state: 'aid', direct_help: 'aid',
  feedback_answered: 'account',
  game_challenge: 'games', game_challenge_done: 'games', game_congrats: 'games',
};
/** The only payload ever sent: nothing about anyone. */
export const PAYLOAD = JSON.stringify({ title: 'قُربى', body: 'لديك إشعار جديد', url: '/inbox' });
/** A message opens the messages tab; the text is the same content-free line. */
export const MESSAGE_PAYLOAD = JSON.stringify({ title: 'قُربى', body: 'لديك إشعار جديد', url: '/inbox#messages' });
/** D-131: the member's own test, from «التنبيهات»; as content-free as every push. */
export const TEST_PAYLOAD = JSON.stringify({ title: 'قُربى', body: 'هكذا تصلك تنبيهات قُربى', url: '/notifications' });
const TEST_GAP_MS = 60_000;
/** The browsers' push services only (security review #6): the worker never posts to any other host. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/, /^web\.push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9.-]+\.notify\.windows\.com$/];
export function pushHostAllowed(endpoint: string, extra = process.env.PUSH_EXTRA_HOSTS ?? ''): boolean {
  let host: string;
  try { const u = new URL(endpoint); if (u.protocol !== 'https:' || u.port) return false; host = u.hostname; } catch { return false; }
  return PUSH_HOSTS.some(r => r.test(host)) || extra.split(',').map(x => x.trim()).filter(Boolean).includes(host);
}

@Injectable()
export class PushService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
    @Inject(ANDROID_PUSH_SENDER) private readonly android: AndroidPushSender,
  ) {}

  onModuleInit() { if (process.env.PUSH_WORKER !== 'off' && process.env.NODE_ENV !== 'test' && !process.env.VITEST) this.timer = setInterval(() => { void this.drain().catch(() => undefined); }, 15_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  config() {
    return { enabled: this.sender.enabled, publicKey: this.sender.publicKey, categories: CATEGORIES,
      ...(this.android.enabled ? { androidEnabled: true } : {}) };
  }

  async androidStatus(session: CurrentSession): Promise<{ binding: string | null; sessionFence?: string }> {
    if (!this.android.enabled) return { binding: null };
    const r = await this.pool.query<{ binding: string }>('select binding from active_android_push_device where session_id = $1', [session.sessionId]);
    return { binding: r.rows[0]?.binding ?? null, sessionFence: androidSessionFence(session.sessionId) };
  }

  async subscribeAndroid(session: CurrentSession, body: { token?: unknown; binding?: unknown; sessionFence?: unknown; expectedPreviousBinding?: unknown }) {
    if (!this.android.enabled) throw new BadRequestException({ error: 'push_disabled' });
    const { token, binding, sessionFence, expectedPreviousBinding } = body;
    if (sessionFence !== androidSessionFence(session.sessionId)) throw new UnauthorizedException({ error: 'signed_out' });
    if (typeof token !== 'string' || !/^[A-Za-z0-9:_-]{16,512}$/.test(token)
      || typeof binding !== 'string' || !ANDROID_BINDING.test(binding)) {
      throw new BadRequestException({ error: 'subscription_invalid' });
    }
    await tx(this.pool, async c => {
      await c.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [token]);
      // Authentication finished before this lock. Recheck under transaction locks before removing any device.
      // Mirror moderation's account-before-session order; logout locks only the session.
      if (!(await c.query("select 1 from account where id = $1 and status = 'active' for share", [session.accountId])).rowCount
        || !(await c.query(
          `select 1 from session where id = $1 and account_id = $2 and revoked_at is null
            and last_seen > now() - interval '90 days' for update`,
          [session.sessionId, session.accountId],
        )).rowCount) throw new UnauthorizedException({ error: 'signed_out' });
      // The token lock serializes owner decisions. Do not also lock another account/session: overlapping
      // opt-ins must not deadlock with logout or suspension. A concurrent revocation can conservatively conflict.
      const liveOwner = (await c.query<{ binding: string }>(
        'select binding from active_android_push_device where token = $1 and session_id <> $2',
        [token, session.sessionId],
      )).rows[0];
      if (liveOwner && (typeof expectedPreviousBinding !== 'string'
        || !ANDROID_BINDING.test(expectedPreviousBinding) || expectedPreviousBinding !== liveOwner.binding
        || binding === liveOwner.binding)) {
        throw new ConflictException({ error: 'android_binding_conflict' });
      }
      // No active competing owner (including a retry by this session), or an exact active-owner CAS.
      await c.query('delete from android_push_device where token = $1 and session_id <> $2', [token, session.sessionId]);
      await c.query(
        `insert into android_push_device (session_id, token, binding) values ($1, $2, $3)
         on conflict (session_id) do update set token = excluded.token, binding = excluded.binding, updated_at = now()`,
        [session.sessionId, token, binding],
      );
    });
    return { ok: true };
  }

  private async sendAndroid(device: AndroidPushDevice, route: AndroidPushRoute): Promise<boolean> {
    const r = await this.android.send(device, route);
    if (r === 'gone') await this.pool.query('delete from android_push_device where token = $1 and binding = $2', [device.token, device.binding]);
    return r === 'ok';
  }

  async subscribe(accountId: string, b: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; standalone?: unknown }) {
    const ep = typeof b.endpoint === 'string' && /^https:\/\//.test(b.endpoint) && b.endpoint.length < 1000 ? b.endpoint : null;
    const p = typeof b.keys?.p256dh === 'string' ? b.keys.p256dh : null, a = typeof b.keys?.auth === 'string' ? b.keys.auth : null;
    if (!ep || !p || !a || !pushHostAllowed(ep)) throw new BadRequestException({ error: 'subscription_invalid' });
    // An endpoint already registered to another account is never moved to this one.
    const r = await this.pool.query(
      `insert into device (account_id, endpoint, p256dh, auth, standalone) values ($1, $2, $3, $4, $5)
       on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, standalone = excluded.standalone, last_seen = now()
         where device.account_id = excluded.account_id`,
      [accountId, ep, p, a, b.standalone === true]);
    if (!r.rowCount) throw new BadRequestException({ error: 'subscription_invalid' });
    return { ok: true };
  }
  async unsubscribe(accountId: string, endpoint: unknown) {
    await this.pool.query('delete from device where account_id = $1 and endpoint = $2', [accountId, endpoint]);
    return { ok: true };
  }

  async prefs(accountId: string): Promise<Record<Category, boolean>> {
    const r = await this.pool.query<{ category: Category; push: boolean }>('select category, push from notification_pref where account_id = $1', [accountId]);
    const out = Object.fromEntries(CATEGORIES.map(c => [c, true])) as Record<Category, boolean>;
    for (const x of r.rows) out[x.category] = x.push;
    return out;
  }
  async setPref(accountId: string, category: unknown, push: unknown) {
    if (!CATEGORIES.includes(category as Category) || typeof push !== 'boolean') throw new BadRequestException({ error: 'pref_invalid' });
    await this.pool.query(`insert into notification_pref (account_id, category, push) values ($1, $2, $3) on conflict (account_id, category) do update set push = excluded.push`, [accountId, category, push]);
    return this.prefs(accountId);
  }

  private lastTest = new Map<string, number>();
  private limitTest(accountId: string, now: number): void {
    if (now - (this.lastTest.get(accountId) ?? 0) < TEST_GAP_MS) throw new BadRequestException({ error: 'too_soon' });
    this.lastTest.set(accountId, now);
  }

  async testAndroid(session: CurrentSession, sessionFence: unknown): Promise<{ sent: number }> {
    if (!this.android.enabled) throw new BadRequestException({ error: 'push_disabled' });
    if (sessionFence !== androidSessionFence(session.sessionId)) throw new UnauthorizedException({ error: 'signed_out' });
    this.limitTest(session.accountId, Date.now());
    // Read the authenticated session's current device only; the active view also rechecks revoke/expiry/account.
    // A message already selected or in flight cannot be recalled, and no database lock spans a provider call.
    const r = await this.pool.query<AndroidPushDevice>(
      'select token, binding from active_android_push_device where session_id = $1 and account_id = $2',
      [session.sessionId, session.accountId],
    );
    return { sent: r.rows[0] && await this.sendAndroid(r.rows[0], 'test') ? 1 : 0 };
  }

  /** D-131: «أرسل تنبيهًا تجريبيًا»، at most once a minute, outside the outbox. */
  async test(accountId: string, now = Date.now()): Promise<{ sent: number }> {
    if (!this.sender.enabled) throw new BadRequestException({ error: 'push_disabled' });
    this.limitTest(accountId, now);
    const devices = await this.pool.query<{ endpoint: string; p256dh: string; auth: string }>('select endpoint, p256dh, auth from device where account_id = $1', [accountId]);
    let sent = 0;
    for (const d of devices.rows) {
      const r = await this.sender.send(d, TEST_PAYLOAD);
      if (r === 'ok') sent++;
      if (r === 'gone') await this.pool.query('delete from device where endpoint = $1', [d.endpoint]);
    }
    return { sent };
  }

  /** D-131: for the super admin, how many members can be reached by push, in counts only (no names, no devices). */
  async adoption(): Promise<{ members: number; withPush: number; installed: number; sent7: number; noDevice7: number }> {
    const r = await this.pool.query<{ members: number; with_push: number; installed: number; sent7: number; nodev7: number }>(
      `select (select count(distinct p.account_id)::int from person p join account a on a.id = p.account_id where a.status = 'active') as members,
              (select count(*)::int from (select account_id from device union select account_id from active_android_push_device) d) as with_push,
              (select count(*)::int from (select account_id from device where standalone union select account_id from active_android_push_device) d) as installed,
              (select count(*)::int from push_outbox where state = 'sent' and done_at > now() - interval '7 days') as sent7,
              (select count(*)::int from push_outbox where reason = 'no_device' and done_at > now() - interval '7 days') as nodev7`);
    const x = r.rows[0]!;
    return { members: x.members, withPush: x.with_push, installed: x.installed, sent7: x.sent7, noDevice7: x.nodev7 };
  }

  /** One pass of the worker. Returns what it did, for tests and logs. */
  async drain(now = new Date()): Promise<{ sent: number; skipped: number }> {
    // Safe with several API instances: one worker at a time holds an advisory lock on its own connection, so no push is
    // sent twice. The lock is taken and released on the same connection (a pooled lock could leak).
    const c = await this.pool.connect();
    try {
      if (!(await c.query<{ ok: boolean }>(`select pg_try_advisory_lock(72647) as ok`)).rows[0]!.ok) return { sent: 0, skipped: 0 };
      try { return await this.drainLocked(now); } finally { await c.query('select pg_advisory_unlock(72647)'); }
    } finally { c.release(); }
  }

  private async drainLocked(now: Date): Promise<{ sent: number; skipped: number }> {
    const q = await this.pool.query<{ id: string; account_id: string; kind: string }>(
      `select o.id, o.account_id, o.kind from push_outbox o where o.state = 'queued' order by o.id limit 500`);
    let sent = 0, skipped = 0;
    const done = (id: string, state: string, reason: string) => this.pool.query(`update push_outbox set state = $2, reason = $3, done_at = now() where id = $1`, [id, state, reason]);
    for (const o of q.rows) {
      const cat = CATEGORY_OF[o.kind] ?? 'account';
      if (!this.sender.enabled && !this.android.enabled) { await done(o.id, 'skipped', 'no_push_provider'); skipped++; continue; }
      if (cat !== 'account' && !(await this.prefs(o.account_id))[cat]) { await done(o.id, 'skipped', 'pref_off'); skipped++; continue; }
      const devices = this.sender.enabled
        ? (await this.pool.query<{ endpoint: string; p256dh: string; auth: string }>('select endpoint, p256dh, auth from device where account_id = $1', [o.account_id])).rows : [];
      const androidDevices = this.android.enabled
        ? (await this.pool.query<AndroidPushDevice>('select token, binding from active_android_push_device where account_id = $1', [o.account_id])).rows : [];
      if (!devices.length && !androidDevices.length) { await done(o.id, 'skipped', 'no_device'); skipped++; continue; }
      let ok = false;
      for (const d of devices) {
        const r = await this.sender.send(d, o.kind === 'message' ? MESSAGE_PAYLOAD : PAYLOAD);
        if (r === 'ok') ok = true;
        if (r === 'gone') await this.pool.query('delete from device where endpoint = $1', [d.endpoint]);
      }
      for (const d of androidDevices) {
        if (await this.sendAndroid(d, 'inbox')) ok = true;
      }
      await done(o.id, ok ? 'sent' : 'failed', ok ? 'ok' : 'send_failed');
      if (ok) sent++;
    }
    return { sent, skipped };
  }
}

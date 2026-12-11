import { BadRequestException, ForbiddenException, Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import webpush from 'web-push';
import { PG, tx } from '../db/db';
import { RateLimiter } from '../identity/rate-limit';

// Web Push (FR-036, D-055) with preferences by category (FR-100). Push only says «لديك إشعار جديد» and opens the inbox:
// no names, no text (D-055, D-041: push services are outside the Kingdom). Sent at any hour: the quiet hours 22:00–07:00
// were removed (D-130). The ten-minute window was removed too (owner, 2026-11-24): every new inbox item and every
// message queues its push at once. The member's category preferences stay.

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
  const raw = env.VAPID_SUBJECT?.trim();
  const m = raw ? /^(?:mailto:[^@\s]+@([^\s@]+)|https:\/\/([^/\s:]+)(?::\d+)?(?:\/.*)?)$/i.exec(raw) : null;
  const host = (m?.[1] ?? m?.[2] ?? '').replace(/\.+$/, '').toLowerCase();
  const tld = host.split('.').pop() ?? '';
  const subject = raw && m && host.includes('.') && tld !== 'invalid' ? raw : 'mailto:support@qorbaa.com';
  return env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? new VapidPushSender(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, subject) : new NoPushSender();
}

export const CATEGORIES = ['joins', 'news', 'comments', 'corrections', 'aid', 'games', 'messages'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_OF: Record<string, Category | 'account'> = {
  invitee_joined: 'joins', invite_not_him: 'joins', recovered_by_relative: 'joins', claim_verified: 'joins', linked_relative_joined: 'joins', family_link_suggestion: 'joins',
  post_consent: 'news', post_declined: 'news', gathering: 'news', family_announcement: 'news',
  comment: 'comments', message: 'messages',
  confirm_change: 'corrections', verify_claim: 'corrections', report: 'corrections', gov_request: 'corrections', gov_result: 'corrections', tree_photo: 'account', fund_approval: 'aid', fund_account_changed: 'aid', fund_succession: 'aid',
  referral_consent: 'aid', help_request: 'aid', fund_nomination: 'aid', fund_granted: 'aid', contribution_declared: 'aid', help_request_state: 'aid', direct_help: 'aid',
  feedback_answered: 'account',
  game_challenge: 'games', game_challenge_done: 'games', game_congrats: 'games',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERMITTED_PUSH_EXCEPTIONS = new Set(['unsupported', 'provider_error', 'accessibility_barrier']);
const UA_FAMILY_RE = /^[a-z0-9_.-]{1,32}$/i;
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
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  onModuleInit() { if (process.env.PUSH_WORKER !== 'off' && process.env.NODE_ENV !== 'test' && !process.env.VITEST) this.timer = setInterval(() => { void this.drain().catch(() => undefined); }, 15_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  config() { return { enabled: this.sender.enabled, publicKey: this.sender.publicKey, categories: CATEGORIES }; }

  private async isEligibleForApp(accountId: string, appId: string): Promise<boolean> {
    const r = await this.pool.query(
      `with recursive base_fam as (
         select m.person_id, (array_agg(g.id))[1] as family_id
           from membership m
           join kin_group g on g.id = m.group_id
           join person pr on pr.id = m.person_id
           join account acc on acc.id = pr.account_id
          where pr.account_id = $1::uuid
            and pr.removed_at is null
            and acc.status = 'active'
            and m.basis = 'lineage'
            and m.status = 'active'
            and g.kind = 'family'
            and g.archived_at is null
            and g.merged_into is null
            and not exists (
              select 1 from verification_case vc
               where vc.target_person_id = m.person_id and vc.state in ('open', 'paused', 'rejected')
            )
            and not exists (
              select 1 from relation rel
               join person_record cr on cr.id = rel.to_record
               join person_record fr on fr.id = rel.from_record
               join person f on f.id = fr.person_id and f.gender = 'm'
              where cr.person_id = m.person_id
                and rel.type = 'PARENT_OF'
                and rel.status in ('unconfirmed', 'disputed')
            )
            and not exists (
              select 1 from relation rel
               join person_record cr on cr.id = rel.to_record
               join person_record fr on fr.id = rel.from_record
               join person f on f.id = fr.person_id and f.gender = 'm' and f.removed_at is null
               join membership fm on fm.person_id = f.id and fm.basis = 'lineage' and fm.status = 'active'
               join kin_group fg on fg.id = fm.group_id and fg.kind = 'family' and fg.archived_at is null and fg.merged_into is null
              where cr.person_id = m.person_id
                and rel.type = 'PARENT_OF'
                and rel.status = 'confirmed'
                and fg.id <> g.id
            )
          group by m.person_id
         having count(*) = 1
       ),
       anc as (
         select g.id, g.parent_group_id, array[g.id] as path, false as cyclic, 0 as depth
           from base_fam bf join kin_group g on g.id = bf.family_id
         union all
         select pg.id, pg.parent_group_id, anc.path || pg.id, pg.id = any(anc.path), anc.depth + 1
           from anc join kin_group pg on pg.id = anc.parent_group_id
          where not anc.cyclic and anc.depth < 10 and anc.parent_group_id is not null
            and pg.kind in ('fakhdh', 'tribe') and pg.archived_at is null and pg.merged_into is null
       )
       select 1
         from anc
         join family_app fa on fa.kin_group_id = anc.id
        where fa.id = $2::uuid
          and not anc.cyclic
          and (anc.depth = 0 or not exists (select 1 from anc a2 where a2.cyclic))
          and fa.status = 'published'
          and fa.entitlement_state in ('trial', 'active', 'grace')
        limit 1`,
      [accountId, appId],
    );
    return !!r.rowCount;
  }

  async subscribe(accountId: string, b: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; standalone?: unknown; appId?: unknown }) {
    const ep = typeof b.endpoint === 'string' && /^https:\/\//.test(b.endpoint) && b.endpoint.length < 1000 ? b.endpoint : null;
    const p = typeof b.keys?.p256dh === 'string' ? b.keys.p256dh : null, a = typeof b.keys?.auth === 'string' ? b.keys.auth : null;
    if (!ep || !p || !a || !pushHostAllowed(ep)) throw new BadRequestException({ error: 'subscription_invalid' });
    let appId: string | null = null;
    if (b.appId !== undefined && b.appId !== null && b.appId !== '') {
      if (typeof b.appId !== 'string' || !UUID_RE.test(b.appId)) throw new BadRequestException({ error: 'app_invalid' });
      const appOk = await this.pool.query(
        `select 1 from family_app where id = $1::uuid and status = 'published' and entitlement_state in ('trial', 'active', 'grace')`,
        [b.appId],
      );
      if (!appOk.rowCount) throw new BadRequestException({ error: 'app_invalid' });
      if (!(await this.isEligibleForApp(accountId, b.appId))) {
        throw new ForbiddenException({ error: 'ineligible_app' });
      }
      appId = b.appId;
    }
    // An endpoint already registered to another account is never moved to this one.
    const r = await this.pool.query(
      `insert into device (account_id, endpoint, p256dh, auth, standalone, app_id) values ($1, $2, $3, $4, $5, $6)
       on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, standalone = excluded.standalone, app_id = coalesce(excluded.app_id, device.app_id), last_seen = now()
         where device.account_id = excluded.account_id`,
      [accountId, ep, p, a, b.standalone === true, appId]);
    if (!r.rowCount) throw new BadRequestException({ error: 'subscription_invalid' });
    return { ok: true };
  }

  /** SA8 (Decision 2): record auditable technical/accessibility push exceptions; reject user denial or uninstalled iOS. */
  async recordOnboardingException(accountId: string, b: { appId?: unknown; reason?: unknown; userAgentFamily?: unknown }) {
    const appId = typeof b.appId === 'string' && UUID_RE.test(b.appId) ? b.appId : null;
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (!appId || !PERMITTED_PUSH_EXCEPTIONS.has(reason)) {
      throw new BadRequestException({ error: 'exception_not_permitted' });
    }
    await this.limits.consume({ bucket: 'push:exc', max: 10, windowMinutes: 60 }, `${accountId}:${appId}`);
    if (!(await this.isEligibleForApp(accountId, appId))) {
      throw new BadRequestException({ error: 'app_invalid' });
    }
    const rawUa = typeof b.userAgentFamily === 'string' ? b.userAgentFamily.trim() : '';
    const uaFamily = rawUa && UA_FAMILY_RE.test(rawUa) ? rawUa : null;
    await tx(this.pool, async c => {
      await c.query(
        `insert into onboarding_push_exception (account_id, app_id, reason, user_agent_family) values ($1, $2, $3, $4)`,
        [accountId, appId, reason, uaFamily],
      );
      await c.query(
        `insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, 'push.onboarding_exception', $2, $3::jsonb)`,
        [accountId, `family_app:${appId}`, JSON.stringify({ reason, userAgentFamily: uaFamily })],
      );
    });
    return { ok: true, reason };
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
  /** D-131: «أرسل تنبيهًا تجريبيًا» to my own devices, at most once a minute; not through the outbox (nothing to keep). */
  async test(accountId: string, now = Date.now()): Promise<{ sent: number }> {
    if (!this.sender.enabled) throw new BadRequestException({ error: 'push_disabled' });
    if (now - (this.lastTest.get(accountId) ?? 0) < TEST_GAP_MS) throw new BadRequestException({ error: 'too_soon' });
    this.lastTest.set(accountId, now);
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
              (select count(distinct account_id)::int from device) as with_push,
              (select count(distinct account_id)::int from device where standalone) as installed,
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
    let releaseErr: Error | undefined;
    try {
      if (!(await c.query<{ ok: boolean }>(`select pg_try_advisory_lock(72647) as ok`)).rows[0]!.ok) return { sent: 0, skipped: 0 };
      try {
        return await this.drainLocked(now);
      } finally {
        try {
          await c.query('select pg_advisory_unlock(72647)');
        } catch (err) {
          releaseErr = err as Error;
        }
      }
    } finally {
      c.release(releaseErr);
    }
  }

  private async processOutboxRow(o: { id: string; account_id: string; kind: string }): Promise<'sent' | 'skipped' | 'failed'> {
    const done = (state: string, reason: string) =>
      this.pool.query(`update push_outbox set state = $2, reason = $3, done_at = now() where id = $1`, [o.id, state, reason]);
    try {
      const cat = CATEGORY_OF[o.kind] ?? 'account';
      if (!this.sender.enabled) { await done('skipped', 'no_push_provider'); return 'skipped'; }
      const accOk = await this.pool.query(`select 1 from account where id = $1 and status = 'active'`, [o.account_id]);
      if (!accOk.rowCount) { await done('skipped', 'account_inactive'); return 'skipped'; }
      if (cat !== 'account' && !(await this.prefs(o.account_id))[cat]) { await done('skipped', 'pref_off'); return 'skipped'; }
      const devices = await this.pool.query<{ endpoint: string; p256dh: string; auth: string }>('select endpoint, p256dh, auth from device where account_id = $1', [o.account_id]);
      if (!devices.rowCount) { await done('skipped', 'no_device'); return 'skipped'; }
      let ok = false;
      for (const d of devices.rows) {
        const r = await this.sender.send(d, o.kind === 'message' ? MESSAGE_PAYLOAD : PAYLOAD);
        if (r === 'ok') ok = true;
        if (r === 'gone') await this.pool.query('delete from device where endpoint = $1', [d.endpoint]);
      }
      await done(ok ? 'sent' : 'failed', ok ? 'ok' : 'send_failed');
      return ok ? 'sent' : 'failed';
    } catch {
      await done('failed', 'worker_error').catch(() => undefined);
      return 'failed';
    }
  }

  private async drainLocked(_now: Date): Promise<{ sent: number; skipped: number }> {
    let sent = 0, skipped = 0;
    // Ordinary lane ALWAYS drains before announcement lane (Decision 4 / E4).
    const ord = await this.pool.query<{ id: string; account_id: string; kind: string }>(
      `select o.id, o.account_id, o.kind from push_outbox o where o.state = 'queued' and coalesce(o.lane, 'ordinary') = 'ordinary' order by o.id limit 500`,
    );
    for (const o of ord.rows) {
      const res = await this.processOutboxRow(o);
      if (res === 'sent') sent++;
      else if (res === 'skipped') skipped++;
    }

    const ann = await this.pool.query<{ id: string; account_id: string; kind: string }>(
      `select o.id, o.account_id, o.kind from push_outbox o where o.state = 'queued' and o.lane = 'announcement' order by o.id limit 500`,
    );
    const conc = Math.max(1, Math.min(32, Number.parseInt(process.env.PUSH_ANNOUNCEMENT_CONCURRENCY ?? '8', 10) || 8));
    for (let i = 0; i < ann.rows.length; i += conc) {
      const settled = await Promise.allSettled(ann.rows.slice(i, i + conc).map(o => this.processOutboxRow(o)));
      for (const item of settled) {
        if (item.status === 'fulfilled') {
          if (item.value === 'sent') sent++;
          else if (item.value === 'skipped') skipped++;
        }
      }
    }
    return { sent, skipped };
  }
}

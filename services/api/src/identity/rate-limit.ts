import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { hashToken } from '../invites/tokens';

export interface Limit { bucket: string; max: number; windowMinutes: number }

/** Sign-in limits (D-084). Stored in PostgreSQL so they hold across API instances. */
export const LIMITS = {
  loginPerEmail: { bucket: 'login:email', max: 5, windowMinutes: 15 },
  loginPerIp: { bucket: 'login:ip', max: 30, windowMinutes: 15 },
  mailPerEmail: { bucket: 'mail:email', max: 3, windowMinutes: 60 },
  mailPerIp: { bucket: 'mail:ip', max: 10, windowMinutes: 60 },
  resetPerIp: { bucket: 'reset:ip', max: 10, windowMinutes: 60 },
} satisfies Record<string, Limit>;

export class TooManyAttempts extends HttpException {
  constructor() { super({ error: 'too_many' }, HttpStatus.TOO_MANY_REQUESTS); }
}

@Injectable()
export class RateLimiter {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  /** Throws TooManyAttempts if the key already reached the limit in the window. Does not count. */
  async check(l: Limit, key: string): Promise<void> {
    const r = await this.pool.query<{ n: number }>(
      `select count(*)::int as n from rate_event where bucket = $1 and key_hash = $2 and at > now() - make_interval(mins => $3)`,
      [l.bucket, hashToken(key), l.windowMinutes],
    );
    if (r.rows[0]!.n >= l.max) throw new TooManyAttempts();
  }

  /**
   * Atomic check-and-count (security review #5): a transaction-scoped advisory lock per bucket and key serialises
   * concurrent requests, so parallel attempts cannot all pass the limit. Throws TooManyAttempts when the limit is reached.
   */
  async consume(l: Limit, key: string): Promise<void> {
    const k = hashToken(key);
    const c = await this.pool.connect();
    try {
      await c.query('begin');
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`${l.bucket}:${k}`]);
      const r = await c.query<{ n: number }>(
        `select count(*)::int as n from rate_event where bucket = $1 and key_hash = $2 and at > now() - make_interval(mins => $3)`, [l.bucket, k, l.windowMinutes]);
      if (r.rows[0]!.n >= l.max) { await c.query('rollback'); throw new TooManyAttempts(); }
      await c.query(`delete from rate_event where bucket = $1 and key_hash = $2 and at < now() - interval '1 day'`, [l.bucket, k]);
      await c.query('insert into rate_event (bucket, key_hash) values ($1, $2)', [l.bucket, k]);
      await c.query('commit');
    } catch (e) {
      if (!(e instanceof TooManyAttempts)) await c.query('rollback').catch(() => undefined);
      throw e;
    } finally { c.release(); }
  }

  /** Gives back the newest event (e.g. a refused file or a mistyped name must not use up the allowance). */
  async refund(l: Limit, key: string): Promise<void> {
    await this.pool.query(
      `delete from rate_event where ctid in (select ctid from rate_event where bucket = $1 and key_hash = $2 order by at desc limit 1)`, [l.bucket, hashToken(key)]);
  }

  /** Counts one event and forgets events older than a day for this key. */
  async hit(l: Limit, key: string): Promise<void> {
    const k = hashToken(key);
    await this.pool.query(`delete from rate_event where bucket = $1 and key_hash = $2 and at < now() - interval '1 day'`, [l.bucket, k]);
    await this.pool.query('insert into rate_event (bucket, key_hash) values ($1, $2)', [l.bucket, k]);
  }

  async clear(l: Limit, key: string): Promise<void> {
    await this.pool.query('delete from rate_event where bucket = $1 and key_hash = $2', [l.bucket, hashToken(key)]);
  }
}

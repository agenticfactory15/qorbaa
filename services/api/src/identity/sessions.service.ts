import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { PG } from '../db/db';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { readCookie, SESSION_COOKIE } from './session';

export interface CurrentSession { sessionId: string; accountId: string }

@Injectable()
export class SessionsService {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  /** Opens a session and returns the raw token once (only its hash is stored). */
  async create(accountId: string, deviceLabel: string | null, c: Pool | PoolClient = this.pool): Promise<string> {
    const token = newToken();
    await c.query('insert into session (account_id, token_hash, device_label) values ($1, $2, $3)', [accountId, hashToken(token), deviceLabel]);
    return token;
  }

  /** The signed-in account of this request, or null. Revoked sessions and inactive accounts never count. */
  async current(req: Request, activity: 'touch' | 'read-only' = 'touch'): Promise<CurrentSession | null> {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token || !looksLikeToken(token)) return null;
    const active = `s.token_hash = $1 and s.revoked_at is null and a.id = s.account_id and a.status = 'active'
          and s.last_seen > now() - interval '90 days'`;
    const r = await this.pool.query<{ id: string; account_id: string }>(activity === 'touch'
      ? `update session s set last_seen = now() from account a where ${active} returning s.id, s.account_id`
      : `select s.id, s.account_id from session s join account a on a.id = s.account_id where ${active}`, [hashToken(token)]);

    const row = r.rows[0];
    return row ? { sessionId: row.id, accountId: row.account_id } : null;
  }

  async require(req: Request, activity: 'touch' | 'read-only' = 'touch'): Promise<CurrentSession> {
    const s = await this.current(req, activity);
    if (!s) throw new UnauthorizedException({ error: 'signed_out' });
    return s;
  }

  /** FR-004: the member's sessions, listed with «إنهاء». */
  async list(accountId: string, currentId: string) {
    const r = await this.pool.query<{ id: string; device_label: string | null; created_at: Date; last_seen: Date }>(
      'select id, device_label, created_at, last_seen from session where account_id = $1 and revoked_at is null order by last_seen desc', [accountId]);
    return r.rows.map(x => ({ id: x.id, device: x.device_label, createdAt: x.created_at, lastSeen: x.last_seen, current: x.id === currentId }));
  }

  async revokeOwn(accountId: string, sessionId: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/.test(sessionId)) return false;
    const r = await this.pool.query('update session set revoked_at = now() where id = $1 and account_id = $2 and revoked_at is null', [sessionId, accountId]);
    return !!r.rowCount;
  }

  async revoke(sessionId: string): Promise<void> {
    await this.pool.query('update session set revoked_at = now() where id = $1 and revoked_at is null', [sessionId]);
  }

  async revokeAll(accountId: string, c: Pool | PoolClient = this.pool): Promise<void> {
    await c.query('update session set revoked_at = now() where account_id = $1 and revoked_at is null', [accountId]);
  }
}

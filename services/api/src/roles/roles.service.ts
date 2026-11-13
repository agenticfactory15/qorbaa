import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import type { Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { PG } from '../db/db';
import { SessionsService } from '../identity/sessions.service';
import { RateLimiter } from '../identity/rate-limit';

// Roles are data (FR-091, D-043): role, scope, granted by, dates. No hard-coded hierarchy.
export type Role = 'super_admin' | 'family_moderator' | 'fund_treasurer' | 'fund_reviewer';
export const STEP_UP_MINUTES = 15;

@Injectable()
export class RolesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(SessionsService) private readonly sessions: SessionsService, @Inject(RateLimiter) private readonly limits: RateLimiter) {}

  async has(accountId: string, role: Role, scopeId?: string | null): Promise<boolean> {
    const r = await this.pool.query(
      `select 1 from role_assignment where account_id = $1 and role = $2 and ends is null and starts <= now() and ($3::uuid is null or scope_id = $3)`,
      [accountId, role, scopeId ?? null]);
    return !!r.rowCount;
  }

  async scopes(accountId: string, role: Role): Promise<string[]> {
    const r = await this.pool.query<{ scope_id: string }>(`select scope_id from role_assignment where account_id = $1 and role = $2 and ends is null and scope_id is not null`, [accountId, role]);
    return r.rows.map(x => x.scope_id);
  }

  async audit(c: Pool | PoolClient, actor: string | null, action: string, objectRef: string | null, detail: unknown = {}): Promise<void> {
    await c.query('insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, $2, $3, $4)', [actor, action, objectRef, JSON.stringify(detail)]);
  }

  /** FR-090 step-up: the super admin re-enters his password; the admin console then works on this session for 15 minutes. */
  async stepUp(req: Request, password: unknown): Promise<void> {
    const s = await this.sessions.require(req);
    if (!(await this.has(s.accountId, 'super_admin'))) throw new ForbiddenException({ error: 'not_admin' });
    await this.limits.consume({ bucket: 'admin:step_up', max: 5, windowMinutes: 15 }, s.accountId);
    const c = await this.pool.query<{ password_hash: string }>(`select password_hash from credential where account_id = $1 and kind = 'password' and revoked_at is null`, [s.accountId]);
    const ok = c.rows[0] && typeof password === 'string' && (await verify(c.rows[0].password_hash, password).catch(() => false));
    await this.audit(this.pool, s.accountId, ok ? 'admin.step_up' : 'admin.step_up_failed', null);
    if (!ok) throw new ForbiddenException({ error: 'step_up_failed' });
    await this.pool.query('update session set stepped_up_at = now() where id = $1', [s.sessionId]);
  }

  /** The admin console: super admin with a recent step-up on this very session. */
  async requireAdmin(req: Request): Promise<string> {
    const s = await this.sessions.require(req);
    if (!(await this.has(s.accountId, 'super_admin'))) throw new ForbiddenException({ error: 'not_admin' });
    const r = await this.pool.query<{ ok: boolean }>(`select stepped_up_at > now() - make_interval(mins => $2) as ok from session where id = $1`, [s.sessionId, STEP_UP_MINUTES]);
    if (!r.rows[0]?.ok) throw new ForbiddenException({ error: 'step_up_required' });
    return s.accountId;
  }
}

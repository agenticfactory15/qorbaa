import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { expireDrafts } from '../imports/write';
import { JoinService } from '../join/join.service';
import { runOperation } from '../observability/context';
import { log } from '../observability/log';

// Retention jobs (E-08, GEDCOM-IMPORT.md §4, DATA-MODEL §4). Hourly in the API process; with several instances one runs
// at a time (advisory lock on its own connection). MAINTENANCE_WORKER=off stops it on an instance.

const LOCK = 72648;
export interface MaintenanceResult { helpNarratives: number; importStaging: number; sessions: number; signInRows: number; rateEvents: number; memberships: number }

@Injectable()
export class MaintenanceService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(JoinService) private readonly join: JoinService) {}

  onModuleInit() {
    if (process.env.MAINTENANCE_WORKER === 'off' || process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const tick = () => { void runOperation('maintenance', async () => {
      try { const r = await this.run(); log.info('maintenance_done', { ...(r ?? { skipped: true }) }); } catch (e) { log.error('maintenance_failed', {}, e); }
    }); };
    setTimeout(tick, 60_000).unref();
    this.timer = setInterval(tick, 60 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** One pass. Returns how many rows each job changed (null when another instance holds the lock). */
  async run(): Promise<MaintenanceResult | null> {
    const c = await this.pool.connect();
    try {
      if (!(await c.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [LOCK])).rows[0]!.ok) return null;
      try {
        const n = async (sql: string) => (await c.query(sql)).rowCount ?? 0;
        const r: MaintenanceResult = {
          // A help request's narrative is deleted 90 days after closure or decline; the state, timeline and money records
          // stay, as the law requires (E-08). Withdrawal and refusal already delete it at once.
          helpNarratives: await n(`update help_request set text_ct = null, text_iv = null, text_tag = null, target_note_ct = null, target_note_iv = null, target_note_tag = null
                                    where purge_after is not null and purge_after < now() and text_ct is not null`),
          // Import staging (the parsed file) 30 days after commit or rollback; uncommitted drafts 14 days after their last
          // activity (GAP-R6: state 'expired'; deferred items and audit and rollback records are not touched).
          importStaging: await n(`update import_batch set staging = null where staging is not null and purge_after is not null and purge_after < now()`)
            + await expireDrafts(c),
          // Sessions that ended (revoked, or unused for 90 days) are kept 30 more days for the device list, then deleted.
          sessions: await n(`delete from session where (revoked_at is not null and revoked_at < now() - interval '30 days')
                                or last_seen < now() - interval '120 days'`),
          signInRows: await n(`delete from oauth_flow where expires_at < now() - interval '1 day'`)
            + await n(`delete from oauth_android_result where expires_at < now()`)
            + await n(`delete from email_token where expires_at < now() - interval '30 days'`)
            + await n(`delete from join_challenge where expires_at < now()`),
          // The longest rate-limit window is one day.
          rateEvents: await n(`delete from rate_event where at < now() - interval '7 days'`),
          // Owner's report: links confirmed before the fix left the family membership on the imported copy, so the family
          // page missed people (and its furthest ancestor). The person in the tree takes it; repeated runs add nothing.
          memberships: await n(`insert into membership (person_id, group_id, basis, status)
                                 select distinct on (l.to_person_id, m.group_id) l.to_person_id, m.group_id, m.basis, m.status
                                   from identity_link l join membership m on m.person_id = l.from_person_id
                                  where l.state = 'applied' on conflict do nothing`),
        };
        // WP3 (GAP-R2): waiting lineage claims move to their second wave, then to «expired_unlinked». Idempotent.
        const claims = await this.join.sweepClaims();
        if (claims.nextWave || claims.expiredUnlinked) {
          await c.query('insert into audit_log (actor_account_id, action, detail) values (null, $1, $2)', ['maintenance.claims', JSON.stringify(claims)]);
        }
        if (r.helpNarratives || r.importStaging) {
          await c.query('insert into audit_log (actor_account_id, action, detail) values (null, $1, $2)', ['maintenance.purge', JSON.stringify(r)]);
        }
        return r;
      } finally {
        await c.query('select pg_advisory_unlock($1)', [LOCK]);
      }
    } finally {
      c.release();
    }
  }
}

import type { Pool } from 'pg';

// #81: what the platform admin sees about backups: the last successful backup, its copy in a second place, the last
// restore test, and a warning when one is missing or late. Only what the jobs recorded (ops-cli.js record): when
// nothing was recorded, it says so; it never shows a default.
export const LATE_HOURS = { backup: 26, offsite: 26, restore_test: 35 * 24 } as const;
type Kind = keyof typeof LATE_HOURS;

export async function recordCheck(pool: Pool, kind: string, ok: boolean, o: { bytes?: number; tables?: number; note?: string } = {}) {
  if (!(kind in LATE_HOURS)) throw new Error('kind_invalid');
  await pool.query('insert into ops_check (kind, ok, bytes, tables, note) values ($1, $2, $3, $4, $5)', [kind, ok, o.bytes ?? null, o.tables ?? null, o.note?.slice(0, 300) ?? null]);
}

export async function backupStatus(pool: Pool, now = new Date()) {
  const out: Record<Kind, { lastOk: string | null; lastFail: string | null; bytes: number | null; tables: number | null; state: 'ok' | 'late' | 'failing' | 'never' }> = {} as never;
  for (const kind of Object.keys(LATE_HOURS) as Kind[]) {
    const ok = (await pool.query<{ at: Date; bytes: string | null; tables: number | null }>('select at, bytes, tables from ops_check where kind = $1 and ok order by at desc limit 1', [kind])).rows[0];
    const fail = (await pool.query<{ at: Date }>('select at from ops_check where kind = $1 and not ok order by at desc limit 1', [kind])).rows[0];
    const state = !ok && !fail ? 'never' : fail && (!ok || fail.at > ok.at) ? 'failing' : now.getTime() - ok!.at.getTime() > LATE_HOURS[kind] * 3600_000 ? 'late' : 'ok';
    out[kind] = { lastOk: ok?.at.toISOString() ?? null, lastFail: fail?.at.toISOString() ?? null, bytes: ok?.bytes ? Number(ok.bytes) : null, tables: ok?.tables ?? null, state };
  }
  return { ...out, warning: Object.values(out).some(x => x.state !== 'ok') };
}

import { Pool, PoolClient } from 'pg';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const PG = Symbol('PG');

/** One pool per process. DATABASE_URL is required; there is no in-memory fallback (no fake persistence). */
export function createPool(url = process.env.DATABASE_URL): Pool {
  if (!url) throw new Error('DATABASE_URL is not set');
  return new Pool({ connectionString: url, max: 10 });
}

export async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

/** A read-only transaction that is always rolled back: for previews that must never write (WP2, contract C2). */
export async function readOnlyTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin transaction read only');
    return await fn(c);
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

/** services/api/migrations, found from the source tree (tests) or the build output (dist). */
export function migrationsDir(from = __dirname): string {
  for (let d = from; d !== dirname(d); d = dirname(d)) if (existsSync(join(d, 'migrations', '001_identity_and_tree.sql'))) return join(d, 'migrations');
  throw new Error('migrations directory not found');
}

/** Applies migrations/NNN_*.sql in order, each in its own transaction, recording them in schema_migration. */
export async function migrate(pool: Pool, dir = migrationsDir()): Promise<string[]> {
  await pool.query('create table if not exists schema_migration (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await pool.query<{ name: string }>('select name from schema_migration')).rows.map(r => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort()) {
    if (done.has(f)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    await tx(pool, async c => { await c.query(sql); await c.query('insert into schema_migration (name) values ($1)', [f]); });
    applied.push(f);
  }
  return applied;
}

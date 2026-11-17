import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, copyFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createPool, migrate, migrationsDir } from '../src/db/db';
import { seedDemo } from '../src/dev/seed-demo';
import { HealthController } from '../src/health.controller';
import { testUrl } from './helpers';

// Actual application runner: populated main schema -> additive research schema.
// No real data; this suite shares the serial, disposable API test DB.
describe.skipIf(!testUrl)('lineage deployment upgrade', () => {
 const pool = createPool(testUrl ?? 'postgres://unused@127.0.0.1:1/unused_test');
 afterAll(async () => { await pool.end(); });
 it('upgrades 017 to 018 once, preserves every app table and supports import/withdrawal', async () => {
  const url = new URL(testUrl!);
  const isolatedRunner = process.env.NODE_ENV === 'test' && url.hostname === 'db' && url.pathname === '/qorbaa_ci_test' && url.username === 'qorbaa_pilot';
  if ((!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !isolatedRunner) || !url.pathname.endsWith('_test')) throw new Error('local test database required');
  const dir = mkdtempSync(join(tmpdir(), 'lineage-upgrade-'));
  try {
   const repo = resolve(__dirname, '../../..'); const migrationFiles = readdirSync(migrationsDir()).filter(f => /^\d{3}_.+\.sql$/.test(f)).sort();
   // The research migration is 018; later application migrations may follow it and are applied with it.
   const at = migrationFiles.indexOf('018_lineage_research.sql'); expect(at).toBe(17);
   for (const name of migrationFiles.slice(0, at)) copyFileSync(join(migrationsDir(), name), join(dir, name));
   await pool.query('drop schema public cascade; create schema public');
   expect((await migrate(pool, dir)).length).toBe(17);
   const demo = await seedDemo(pool);
   await pool.query("insert into privacy_setting(person_id,phone_audience,city_audience) values($1,'self','close')", [demo.persons.khalid]);
   const appTables = (await pool.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' and table_name<>'schema_migration' order by table_name")).rows.map(r => r.table_name);
   // The columns as they were before the upgrade: a later migration may add a column (023 adds kin_group.merged_into), never change a value.
   const cols: Record<string, string> = {};
   for (const t of appTables) cols[t] = (await pool.query<{ c: string }>(`select string_agg(quote_ident(column_name), ', ' order by ordinal_position) as c from information_schema.columns where table_schema = 'public' and table_name = $1`, [t])).rows[0]!.c;
   const snapshot = async () => { const rows: Record<string, unknown> = {}; for (const t of appTables) rows[t] = (await pool.query(`select row_to_json(x) as r from (select ${cols[t]} from "${t}") x order by row_to_json(x)::text`)).rows; return rows; };
   const before = await snapshot(); expect((await pool.query('select count(*)::int n from person')).rows[0].n).toBe(7);
   expect(await migrate(pool)).toEqual(migrationFiles.slice(at)); expect(await migrate(pool)).toEqual([]);
   expect(await new HealthController(pool).ready()).toEqual({ status: 'ready', migrations: migrationFiles.length }); expect(await snapshot()).toEqual(before);
   const node = (file: string, args: string[] = []) => execFileSync(process.execPath, [join(repo, 'tools/lineage-research', file), ...args], { env: { ...process.env, LINEAGE_TEST_DATABASE_URL: testUrl!, LINEAGE_TEST_CONTAINER: isolatedRunner ? '1' : '0' }, stdio: 'pipe' });
   const data = join(dir, 'synthetic'); node('demo.mjs', [data]); const statePath = join(data, 'state.json');
   const command = ['import', '--state', statePath];node('cli.mjs', command);expect((await pool.query('select count(*)::int n from lineage_entity')).rows[0].n).toBe(0);
   node('cli.mjs', [...command, '--commit']);node('cli.mjs', [...command, '--commit']);expect((await pool.query('select count(*)::int n from lineage_assertion')).rows[0].n).toBe(24);
   const state = JSON.parse(readFileSync(statePath, 'utf8'));
   node('cli.mjs', ['rollback', '--run', state.lineage_ingest_run[0].id, '--actor', 'synthetic-deployment-test', '--reason', 'withdrawal rehearsal', '--commit']);
   expect((await pool.query('select status from lineage_assertion where run_id=$1', [state.lineage_ingest_run[0].id])).rows[0].status).toBe('withdrawn');
   expect(await snapshot()).toEqual(before);
   expect((await pool.query('select count(*)::int n from lineage_catalog_link')).rows[0].n).toBe(0);
  } finally { rmSync(dir, { recursive: true }); }
 }, 30000);
});

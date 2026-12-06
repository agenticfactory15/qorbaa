import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createPool, migrate, migrationsDir } from '../src/db/db';
import { seedDemo } from '../src/dev/seed-demo';
import { startApp, testUrl } from './helpers';

it('preserves populated 061 state at upgrade and never replays claims without a receipt', async () => {
  if (!testUrl || !new URL(testUrl).pathname.endsWith('_test')) throw new Error('disposable PostgreSQL required');
  const pool = createPool(testUrl);
  const old = await mkdtemp(join(tmpdir(), 'qorbaa-through-061-'));
  try {
    for (const file of await readdir(migrationsDir())) {
      if (/^\d{3}_.+\.sql$/.test(file) && Number(file.slice(0, 3)) <= 61) {
        await copyFile(join(migrationsDir(), file), join(old, file));
      }
    }
    const prior = await migrate(pool, old);
    expect(prior.at(-1)).toBe('061_governance_execution_queue.sql');
    const demo = await seedDemo(pool);
    const family = (await pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    await pool.query(`insert into gov_request
      (family_id, policy_version, category, approval, op, args, target_person_id, author_account_id, idempotency_key, state, failure, execution_queued)
      select $1, 1, 'add_paternal', 'MODERATOR_APPROVAL', 'qa.unregistered_executor', '[]', $2, $3, key, state, failure, queued
      from (values ('pending', 'pending', null, false), ('queued', 'executing', null, true),
        ('legacy-claim', 'executing', null, false), ('claimed-unknown', 'executing', 'execution_outcome_unconfirmed', false),
        ('terminal', 'applied', null, false)) as sample(key, state, failure, queued)`,
      [family, demo.persons.fahd, demo.inviterAccountId]);
    const snapshot = async () => (await pool.query("select to_jsonb(g) - 'execution_receipt' as row from gov_request g order by idempotency_key")).rows;
    const before = await snapshot();
    expect(before).toHaveLength(5);
    expect(await migrate(pool)).toEqual(['062_governance_execution_receipt.sql']);
    expect(await snapshot()).toEqual(before);
    expect(await migrate(pool)).toEqual([]);
    expect((await pool.query('select execution_receipt from gov_request')).rows).toEqual(
      Array.from({ length: 5 }, () => ({ execution_receipt: false })),
    );
    const restarted = await startApp();
    try {
      const rows = async () => (await pool.query('select idempotency_key, state, failure, execution_receipt from gov_request order by idempotency_key')).rows;
      await expect.poll(async () => (await rows()).find(row => row.idempotency_key === 'queued')).toMatchObject({
        state: 'failed', failure: 'op_unknown', execution_receipt: true,
      });
      expect(await rows()).toEqual(expect.arrayContaining([
        { idempotency_key: 'legacy-claim', state: 'executing', failure: null, execution_receipt: false },
        { idempotency_key: 'claimed-unknown', state: 'executing', failure: 'execution_outcome_unconfirmed', execution_receipt: false },
        { idempotency_key: 'pending', state: 'pending', failure: null, execution_receipt: false },
        { idempotency_key: 'terminal', state: 'applied', failure: null, execution_receipt: false },
      ]));
      expect((await pool.query("select count(*)::int as n from inbox_item where kind = 'gov_result'")).rows[0].n).toBe(1);
    } finally {
      await restarted.app.close();
    }
  } finally {
    await pool.end();
    await rm(old, { force: true, recursive: true });
  }
});

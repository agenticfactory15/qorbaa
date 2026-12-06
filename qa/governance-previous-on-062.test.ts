import { expect, it } from 'vitest';
import { createPool, migrate } from '../src/db/db';
import { SESSION_COOKIE } from '../src/identity/session';
import { SessionsService } from '../src/identity/sessions.service';
import { startApp, testUrl } from './helpers';

it('previous release code boots and reads the populated database after the 062 migration', async () => {
  if (!testUrl || !new URL(testUrl).pathname.endsWith('_test')) throw new Error('disposable PostgreSQL required');
  const pool = createPool(testUrl);
  try {
    const snapshot = async () => (await pool.query(`select
      (select jsonb_agg(to_jsonb(r) order by r.id) from gov_request r) requests,
      (select jsonb_agg(to_jsonb(i) order by i.id) from inbox_item i where i.kind = 'gov_result') results,
      (select array_agg(name order by name) from schema_migration) migrations`)).rows[0];
    const before = await snapshot();
    expect(before.migrations.at(-1)).toBe('062_governance_execution_receipt.sql');
    expect(before.requests).toHaveLength(5);
    expect(before.requests).toEqual(expect.arrayContaining([
      expect.objectContaining({ idempotency_key: 'pending', state: 'pending' }),
      expect.objectContaining({ idempotency_key: 'legacy-claim', state: 'executing', execution_receipt: false }),
      expect.objectContaining({ idempotency_key: 'claimed-unknown', state: 'executing', execution_receipt: false }),
      expect.objectContaining({ idempotency_key: 'queued', state: 'failed', execution_receipt: true }),
    ]));
    // Old code recognizes all migrations it owns and keeps the additional migration in place.
    expect(await migrate(pool)).toEqual([]);
    const previous = await startApp();
    try {
      const author = before.requests.find((row: { idempotency_key: string }) => row.idempotency_key === 'pending').author_account_id;
      const token = await previous.app.get(SessionsService).create(author, 'synthetic rollback readback');
      expect((await previous.http().get('/healthz')).status).toBe(200);
      const mine = await previous.http().get('/api/governance/requests/mine').set('cookie', SESSION_COOKIE + '=' + token);
      expect(mine.status).toBe(200);
      expect(mine.body).toHaveLength(5);
      expect(mine.body.map((row: { id: string }) => row.id).sort())
        .toEqual(before.requests.map((row: { id: string }) => row.id).sort());
      expect(await snapshot()).toEqual(before);
    } finally {
      await previous.app.close();
    }
  } finally {
    await pool.end();
  }
});

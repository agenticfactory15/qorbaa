import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { backupStatus, recordCheck } from '../src/ops/ops';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #81: backups and restore tests as the jobs recorded them; nothing shown that was not recorded.
describe.skipIf(!testUrl)('backup status', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); await ctx.pool.query('delete from ops_check'); });

  it('never, ok, late and failing, from the recorded results only; the admin alone sees it', async () => {
    expect(await backupStatus(ctx.pool)).toMatchObject({ backup: { state: 'never', lastOk: null }, restore_test: { state: 'never' }, warning: true });
    await recordCheck(ctx.pool, 'backup', true, { bytes: 1234, tables: 80 });
    await recordCheck(ctx.pool, 'offsite', true);
    await recordCheck(ctx.pool, 'restore_test', true, { tables: 80 });
    expect(await backupStatus(ctx.pool)).toMatchObject({ backup: { state: 'ok', bytes: 1234, tables: 80 }, warning: false });
    expect((await backupStatus(ctx.pool, new Date(Date.now() + 30 * 3600_000))).backup.state).toBe('late');
    await recordCheck(ctx.pool, 'offsite', false, { note: 'copy failed' });
    expect(await backupStatus(ctx.pool)).toMatchObject({ offsite: { state: 'failing' }, warning: true });
    await expect(recordCheck(ctx.pool, 'anything', true)).rejects.toThrow('kind_invalid');
    const cf = await verified(ctx, 'fahd');
    expect((await ctx.http().get('/api/admin/backups').set('cookie', cf)).status).toBeGreaterThanOrEqual(401);
  });
});

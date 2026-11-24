import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MaintenanceService } from '../src/maintenance/maintenance.service';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// Retention jobs (E-08: help-request narratives 90 days after closure; import staging; ended sessions; rate events).
describe.skipIf(!testUrl)('maintenance', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const q = (sql: string, p: unknown[] = []) => ctx.pool.query(sql, p);

  it('purges what is past its time and nothing else; one instance at a time', async () => {
    const acc = (await q('insert into account default values returning id')).rows[0].id;
    const group = (await q(`insert into kin_group (kind, name) values ('family', 'اختبار') returning id`)).rows[0].id;
    const fund = (await q(`insert into fund (group_id, legal_name) values ($1, 'صندوق') returning id`, [group])).rows[0].id;
    const help = async (purge: string | null) => (await q(
      `insert into help_request (fund_id, requester_account_id, subject_person_id, category, text_ct, text_iv, text_tag, target_note_ct, target_note_iv, target_note_tag, amount_sar, state, purge_after)
       values ($1, $2, $3, 'bills', '\\x01', '\\x02', '\\x03', '\\x04', '\\x05', '\\x06', 500, 'closed', ${purge ?? 'null'}) returning id`, [fund, acc, ctx.demo.persons.fahd])).rows[0].id;
    const old = await help(`now() - interval '1 day'`), soon = await help(`now() + interval '1 day'`), open = await help(null);
    await q(`insert into import_batch (kind, uploaded_by, file_sha256, encoding, staging, state, purge_after) values
             ('gedcom', $1, 'a', 'utf-8', '{}', 'committed', now() - interval '1 day'),
             ('gedcom', $1, 'b', 'utf-8', '{}', 'committed', now() + interval '1 day')`, [acc]);
    await q(`insert into import_batch (kind, uploaded_by, file_sha256, encoding, staging, state, created_at) values ('gedcom', $1, 'c', 'utf-8', '{}', 'preview', now() - interval '31 days')`, [acc]);
    await q(`insert into session (account_id, token_hash, revoked_at) values ($1, 'old', now() - interval '31 days'), ($1, 'recent', now() - interval '1 day')`, [acc]);
    await q(`insert into session (account_id, token_hash, last_seen) values ($1, 'idle', now() - interval '121 days'), ($1, 'live', now())`, [acc]);
    await q(`insert into rate_event (bucket, key_hash, at) values ('x', 'k', now() - interval '8 days'), ('x', 'k', now())`);

    const m = ctx.app.get(MaintenanceService);
    // Another instance holding the lock: this one does nothing.
    const other = await ctx.pool.connect();
    await other.query('select pg_advisory_lock(72648)');
    expect(await m.run()).toBeNull();
    await other.query('select pg_advisory_unlock(72648)');
    other.release();

    expect(await m.run()).toEqual({ helpNarratives: 1, importStaging: 2, sessions: 2, signInRows: 0, rateEvents: 1, memberships: 0 });
    const texts = (await q('select id, text_ct is null as gone, target_note_ct is null as note_gone, amount_sar, state from help_request')).rows;
    // The request, its state and the amount (a money record) stay; the narrative and the treasurer's note go.
    expect(texts.find(r => r.id === old)).toMatchObject({ gone: true, note_gone: true, amount_sar: '500.00', state: 'closed' });
    expect(texts.filter(r => r.id === soon || r.id === open).every(r => !r.gone)).toBe(true);
    expect((await q(`select file_sha256, state, staging is null as gone from import_batch order by file_sha256`)).rows)
      .toEqual([{ file_sha256: 'a', state: 'committed', gone: true }, { file_sha256: 'b', state: 'committed', gone: false }, { file_sha256: 'c', state: 'discarded', gone: true }]);
    expect((await q(`select token_hash from session where account_id = $1 order by token_hash`, [acc])).rows.map(r => r.token_hash)).toEqual(['live', 'recent']);
    expect((await q(`select count(*)::int as n from audit_log where action = 'maintenance.purge'`)).rows[0].n).toBe(1);
    // A second pass finds nothing.
    expect(await m.run()).toEqual({ helpNarratives: 0, importStaging: 0, sessions: 0, signInRows: 0, rateEvents: 0, memberships: 0 });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner report 2026-12-13: only who can change the family settings sees them. The tree view says so
// (canEditFamilySettings), with the same rule as the settings page (the family's moderator or the super admin).
describe.skipIf(!testUrl)('family settings are offered only to who can change them', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const q = async <T,>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];

  it('a member does not get it; the family moderator does', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    const fam = (await q<{ group_id: string }>(
      "select m.group_id from membership m join kin_group g on g.id = m.group_id and g.kind = 'family' where m.person_id = $1 limit 1", [ctx.demo.persons.salman]))[0]!.group_id;
    const acc = (await q<{ account_id: string }>('select account_id from person where id = $1', [ctx.demo.persons.salman]))[0]!.account_id;
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)", [acc, fam]);
    expect((await ctx.http().get('/api/tree/focus/me').set('cookie', cf)).body.canEditFamilySettings).toBe(false);
    expect((await ctx.http().get('/api/tree/focus/me').set('cookie', cs)).body.canEditFamilySettings).toBe(true);
  });
});

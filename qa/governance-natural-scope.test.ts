import { expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified } from './helpers';

it('files both families through the real request path and exposes only authorized decision context', async () => {
  if (!testUrl || !new URL(testUrl).pathname.endsWith('_test')) throw new Error('disposable PostgreSQL required');
  const app = await startApp();
  try {
    const ctx = { ...app, demo: await resetDb(app.pool) };
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    const people = ctx.demo.persons;
    const owner = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'QA-FOREIGN-FAMILY') returning id")).rows[0].id;
    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')", [people.fahd, other]);
    for (const [person, family] of [[people.noura, owner], [people.salman, other]]) {
      await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id)
        select account_id, 'family_moderator', 'group', $2 from person where id = $1`, [person, family]);
      await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'conservative', '{}')", [family]);
    }

    const added = await ctx.http().post(`/api/persons/${people.fahd}/relatives`).set('cookie', cf)
      .send({ relation: 'son', name: { given: 'ماجد اختبار' }, alive: true, options: { sameNameOk: true } });
    expect(added.status).toBe(200);
    expect(added.body.pending).toMatchObject({ approval: 'MODERATOR_APPROVAL', category: 'add_paternal' });
    const id = added.body.pending.id;
    const stored = (await ctx.pool.query('select families, summary, state from gov_request where id = $1', [id])).rows[0];
    expect(stored.families).toHaveLength(2);
    expect(stored.families).toEqual(expect.arrayContaining([
      expect.objectContaining({ family: owner, decision: 'new_son' }),
      expect.objectContaining({ family: other }),
    ]));
    expect(stored.families.find((item: { family: string }) => item.family === other)).not.toHaveProperty('decision');
    expect(stored.state).toBe('pending');

    const approval = async (cookie: string) => {
      const res = await ctx.http().get('/api/governance/requests/approvals').set('cookie', cookie);
      expect(res.status).toBe(200);
      const row = res.body.find((item: { id: string }) => item.id === id);
      expect(row).toBeDefined();
      return row;
    };
    const b = await ctx.http().post(`/api/governance/requests/${id}/vote`).set('cookie', cs).send({ answer: 'yes' });
    expect(b.body).toEqual({ state: 'pending' }); // standing vote authorization, including the unattributed scope
    const local = await approval(cn);
    const withheld = await approval(cs);
    expect(local).toMatchObject({ author: null, summary: { action: 'family_scope_new_son' }, progress: { yes: 0, need: 1 }, mine: null });
    expect(local.summary).toEqual({ action: 'family_scope_new_son' });
    expect(withheld).toMatchObject({ author: null, summary: { action: 'family_scope' }, progress: { yes: 1, need: 1 }, mine: 'yes' });
    expect(withheld.summary).toEqual({ action: 'family_scope' });
    for (const response of [local, withheld]) {
      expect(JSON.stringify(response)).not.toContain('QA-FOREIGN-FAMILY');
      expect(JSON.stringify(response)).not.toContain('ماجد اختبار');
      expect(response).not.toHaveProperty('families');
    }

    // Remove only the newly recorded decision metadata to model the historical format. Keep both filed families.
    await ctx.pool.query(`update gov_request set families = (select jsonb_agg(entry - 'decision')
      from jsonb_array_elements(families) as item(entry)) where id = $1`, [id]);
    const legacy = await approval(cn);
    expect(legacy).toMatchObject({ author: null, summary: { action: 'family_scope' }, progress: { yes: 0, need: 1 } });
    expect(legacy.summary).toEqual({ action: 'family_scope' });

    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type)
      select account_id, 'super_admin', 'global' from person where id = $1`, [people.noura]);
    const full = await approval(cn);
    expect(full.summary).toEqual(stored.summary);
    expect(full.author).toBeTruthy();
    expect((await ctx.pool.query("select count(*)::int as n from person_name where given = 'ماجد اختبار'")).rows[0].n).toBe(0);
  } finally {
    await app.app.close();
  }
});

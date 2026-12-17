import { afterAll, beforeAll, expect, it } from 'vitest';
import { recordedLocalChildAdditions } from '../src/contributions/recognition-evidence';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

let app: Omit<Ctx, 'demo'>;
beforeAll(async () => { if (testUrl) app = await startApp(); });
afterAll(async () => { await app?.app.close(); });

it.skipIf(!testUrl)('uses the actual applied local tree write and excludes unmatched scope, links and reverts', async () => {
  const ctx = { ...app, demo: await resetDb(app.pool) };
  const cookie = await verified(ctx, 'fahd');
  const target = ctx.demo.persons.fahd!;
  const member = (await ctx.pool.query('select account_id from person where id = $1', [target])).rows[0].account_id;
  const family = (await ctx.pool.query("select group_id from membership where person_id = $1 and basis = 'lineage'", [target])).rows[0].group_id;
  const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'QA-OTHER') returning id")).rows[0].id;
  const added = await ctx.http().post(`/api/persons/${target}/relatives`).set('cookie', cookie)
    .send({ relation: 'son', name: { given: 'منصور' }, alive: true, options: { sameNameOk: true } });
  expect(added.status).toBe(200);
  const id = added.body.personId;
  expect(id).toBeTruthy();
  const [evidence] = await recordedLocalChildAdditions(ctx.pool, family, member);
  expect(evidence).toMatchObject({ unitId: id, familyId: family, memberId: member, kind: 'relative_added', status: 'verified' });
  expect(evidence!.verifiedAt).toBeGreaterThan(0);
  expect(await recordedLocalChildAdditions(ctx.pool, other, member)).toEqual([]);

  // Duplicate evidence collapses and an existing-person link does not qualify on its own.
  await ctx.pool.query(`insert into change_set (author_account_id, kind, payload_json, state, executed_at, family_id)
    values ($1, 'relative.add_son', jsonb_build_object('added', $2::text), 'applied', now(), $3),
           ($1, 'relative.add_son', jsonb_build_object('added', $2::text, 'matched', $2::text), 'applied', now(), $3)`, [member, id, family]);
  expect(await recordedLocalChildAdditions(ctx.pool, family, member)).toHaveLength(1);
  await ctx.pool.query("update change_set set state = 'reverted' where payload_json->>'added' = $1 and payload_json->>'matched' is null", [id]);
  expect(await recordedLocalChildAdditions(ctx.pool, family, member)).toEqual([]);
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';
import { ATTACHED_FAMILY_PERSONS_SQL } from '../src/access/access.service';

// Owner report 2026-12-12: the super admin's «ابحث عن فرد في العائلة» hung after «ابحث». The people attached to a family
// were found by enumerating every simple path up to 11 steps, which explodes on a real tree where parents and spouses
// interlink. The search must stay fast on such a tree, and still find a non-member attached to the family.
describe.skipIf(!testUrl)('admin family search scales on an interlinked tree', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('returns the attached people of a 10-generation ladder within two seconds', async () => {
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group (kind, name) values ('family', 'السلم') returning id");
    const group = g!.id;
    // 10 generations of 4 members; each member is parent of two in the next generation, and members pair as spouses.
    const gens = 10, width = 4;
    const rec: string[][] = [];
    for (let i = 0; i < gens; i++) {
      rec.push([]);
      for (let j = 0; j < width; j++) {
        const { rows: [p] } = await ctx.pool.query<{ id: string }>("insert into person (gender, life_status) values ($1, 'alive') returning id", [j % 2 ? 'f' : 'm']);
        await ctx.pool.query("insert into person_name (person_id, given, search_key) values ($1, 'مثال', 'مثال')", [p!.id]);
        const { rows: [r] } = await ctx.pool.query<{ id: string }>("insert into person_record (person_id, source) values ($1, 'user') returning id", [p!.id]);
        await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [p!.id, group]);
        rec[i]!.push(r!.id);
      }
    }
    for (let i = 0; i < gens; i++) for (let j = 0; j < width; j++) {
      if (j % 2 === 0) await ctx.pool.query("insert into relation (type, from_record, to_record, status) values ('SPOUSE_OF', $1, $2, 'confirmed')", [rec[i]![j], rec[i]![j + 1]]);
      if (i + 1 < gens) for (const k of [j, (j + 1) % width]) await ctx.pool.query("insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'confirmed')", [rec[i]![j], rec[i + 1]![k]]);
    }
    // One relative outside every family, married to the last generation.
    const { rows: [o] } = await ctx.pool.query<{ id: string }>("insert into person (gender, life_status) values ('f', 'alive') returning id");
    const { rows: [orec] } = await ctx.pool.query<{ id: string }>("insert into person_record (person_id, source) values ($1, 'user') returning id", [o!.id]);
    await ctx.pool.query("insert into relation (type, from_record, to_record, status) values ('SPOUSE_OF', $1, $2, 'confirmed')", [rec[gens - 1]![0], orec!.id]);

    const started = Date.now();
    const client = await ctx.pool.connect();
    try {
      await client.query("set statement_timeout = '5s'");
      const { rows } = await client.query<{ person_id: string }>(ATTACHED_FAMILY_PERSONS_SQL('$1'), [group]);
      expect(rows.map(r => r.person_id)).toEqual([o!.id]);
    } finally { await client.query('reset statement_timeout'); client.release(); }
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

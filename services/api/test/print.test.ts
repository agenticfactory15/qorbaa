import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizeName } from '@qurba/arabic';
import { refreshComponents } from '../src/kinship/graph';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-118 §3: printing a tree to PDF. Acceptance: 10, 100 and 1000 names; long Arabic names; the privacy rules applied on
// the server (no branch or woman the viewer may not see, names only); the root must be a verified relative.
describe.skipIf(!testUrl)('tree printing (D-118 §3)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  /** n invented descendants under `root`: about three sons each, breadth first; every fifth a daughter. */
  async function grow(root: string, n: number, name = (i: number) => `اسم${'ـ'.repeat(i % 3)}${i}`.replace(/\d/g, d => 'أبتثجحخدذر'[Number(d)]!)) {
    const rec = async (pid: string) => (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1 limit 1', [pid])).rows[0]!.id;
    const group = (await ctx.pool.query<{ group_id: string }>('select group_id from membership where person_id = $1', [root])).rows[0]!.group_id;
    const parents = [root]; const made: string[] = [];
    for (let i = 0; i < n; i++) {
      const parent = parents[Math.floor(i / 3)]!;
      const g = i % 5 === 4 ? 'f' : 'm';
      const p = (await ctx.pool.query<{ id: string }>(`insert into person (gender, life_status) values ($1, 'alive') returning id`, [g])).rows[0]!.id;
      const given = name(i);
      await ctx.pool.query('insert into person_name (person_id, given, search_key) values ($1, $2, $3)', [p, given, normalizeName(given)]);
      await ctx.pool.query(`insert into person_record (person_id, source) values ($1, 'user')`, [p]);
      await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [p, group]);
      await ctx.pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'confirmed')`, [await rec(parent), await rec(p)]);
      if (g === 'm') parents.push(p);
      made.push(p);
    }
    await refreshComponents(ctx.pool, [root, ...made]);
    return made;
  }
  const print = (c: string, id: string, q = '') => http().get(`/api/tree/print/${id}${q}`).set('cookie', c);

  it('10, 100 and 1000 names: every one printed, by generation, names only', async () => {
    const c = await verified(ctx, 'salman', 'خالد'); // his own descendants: his daughters and granddaughters are his mahrams
    await grow(P().salman!, 1000);
    for (const [gens, min] of [[2, 4], [5, 60], [8, 600], [15, 1000]] as const) { // about 10, 100 and 1000 names
      const r = await print(c, P().salman!, `?gens=${gens}`);
      expect(r.status).toBe(200);
      expect(r.body.nodes.length).toBeGreaterThanOrEqual(Math.min(min, 1001));
      expect(r.body.generations).toBeLessThanOrEqual(gens);
    }
    const all = (await print(c, P().salman!, '?gens=15')).body;
    expect(all.nodes).toHaveLength(1001);
    expect(all.nodes[0]).toMatchObject({ id: P().salman, depth: 0, parent: null });
    expect(Object.keys(all.nodes[1]).sort()).toEqual(['alive', 'depth', 'gender', 'id', 'name', 'parent']); // no phone, city, birth or photo
    expect(all.nasab).toEqual(['خالد', 'سعد', 'إبراهيم']);
    const ten = await print(c, P().khalid!, '?gens=2');
    expect(ten.body.nodes.map((n: { name: string }) => n.name)).toEqual(['خالد', 'سلمان']);
    // A cousin printing the same line sees their nodes under the substitute name.
    const cf = await verified(ctx, 'fahd');
    const his = (await print(cf, P().salman!, '?gens=15')).body;
    const women = his.nodes.filter((n: { gender: string }) => n.gender === 'f');
    expect(women).toHaveLength(200);
    expect(women.every((n: { name: string }) => n.name === 'كريمة')).toBe(true);
    expect(his.hiddenWomen).toBe(0);
  }, 60000);

  it('long Arabic names are kept whole', async () => {
    const c = await verified(ctx, 'fahd');
    const long = 'عبدالرحمن عبدالعزيز';
    await grow(P().fahd!, 3, () => long);
    expect((await print(c, P().fahd!)).body.nodes.slice(1).map((n: { name: string }) => n.name)).toEqual([long, long, long]);
  });

  it('printing keeps a daughter under the substitute name and requires a verified relative', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    // Noura’s place remains in his printout of her father’s line.
    const r = (await print(cs, P().abdullah!)).body;
    expect(r.nodes.map((n: { name: string }) => n.name)).toEqual(['عبدالله', 'فهد', 'كريمة']);
    expect(r.hiddenWomen).toBe(0);
    expect(JSON.stringify(r)).not.toContain('نورة');
    // Her brother sees her.
    const cf = await verified(ctx, 'fahd');
    expect((await print(cf, P().abdullah!)).body.nodes.map((n: { name: string }) => n.name).sort()).toEqual(['عبدالله', 'فهد', 'نورة'].sort());
    expect((await print(cf, P().abdullah!, '?women=false')).body.nodes.map((n: { name: string }) => n.name).sort()).toEqual(['عبدالله', 'فهد'].sort());
    const stranger = (await ctx.pool.query<{ id: string }>(`insert into person (gender) values ('m') returning id`)).rows[0]!.id;
    expect((await print(cf, stranger)).status).toBe(404);
    expect((await http().get(`/api/tree/print/${P().fahd}`)).status).toBe(401);
  });
});

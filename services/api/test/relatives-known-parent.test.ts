import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizeName } from '@qurba/arabic';
import { refreshAll } from '../src/kinship/graph';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner reports 2026-12-17 (synthetic data only, D-057):
// 1. Adding a son stopped with «له والد أو والدة مسجّلة في هذه الصلة»: the given name matched a relative in the family who
//    has another father, and that link is refused. A record with another recorded parent is not the son being added.
// 2. Adding a son «sometimes asks for the father's name»: the father is the person the son is added to, so it is never asked.
describe.skipIf(!testUrl)('adding a son or brother whose parent is known', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const P = () => ctx.demo.persons;
  const preview = (c: string, target: string, given: string) => ctx.http().post(`/api/persons/${target}/relatives/preview`).set('cookie', c)
    .send({ relation: 'son', name: { given }, options: { match: 'search' } });
  /** A man in the seeded family, with the father given (or none) and an imported name chain (or none). */
  const person = async (given: string, father: string | null, chain: string[] | null = null) => {
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("select id from kin_group where kind = 'family' limit 1");
    const { rows: [p] } = await ctx.pool.query<{ id: string }>("insert into person (gender, life_status) values ('m', 'alive') returning id");
    await ctx.pool.query('insert into person_name (person_id, given, family, search_key, ancestor_names) values ($1, $2, $3, $4, $5)',
      [p!.id, given, ctx.demo.family, normalizeName(given), chain ?? []]);
    const { rows: [r] } = await ctx.pool.query<{ id: string }>("insert into person_record (person_id, source) values ($1, 'user') returning id", [p!.id]);
    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [p!.id, g!.id]);
    if (father) {
      await ctx.pool.query(`insert into relation (type, from_record, to_record)
        values ('PARENT_OF', (select id from person_record where person_id = $1 order by created_at limit 1), $2)`, [father, r!.id]);
    }
    await ctx.pool.connect().then(async c => { try { await refreshAll(c); } finally { c.release(); } });
    return p!.id;
  };

  it('a relative of the same name with another father is not matched: the son is added as a new person', async () => {
    const c = await verified(ctx, 'fahd');
    // سلمان بن خالد is in the seeded family; فهد adds his own son سلمان.
    const r = await preview(c, P().fahd!, 'سلمان');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.outcome).toBe('will_create');
  });

  it('two relatives of the same name with other fathers do not make the form ask for the father', async () => {
    const c = await verified(ctx, 'fahd');
    await person('سلمان', P().saad!);
    const r = await preview(c, P().fahd!, 'سلمان');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.outcome).toBe('will_create');
  });

  it('a loose record of the same name with no father at all is not linked by the first name alone, and nothing is asked', async () => {
    const c = await verified(ctx, 'fahd');
    await person('ماجد', null);
    const r = await preview(c, P().fahd!, 'ماجد');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.outcome).toBe('will_create');
  });

  it('an imported name chain is read: another father is not him, the same father is', async () => {
    const c = await verified(ctx, 'fahd');
    await person('ماجد', null, ['خالد', 'سعد']);
    expect((await preview(c, P().fahd!, 'ماجد')).body.outcome).toBe('will_create');
    await person('ماجد', null, ['فهد', 'عبدالله']);
    const r = await preview(c, P().fahd!, 'ماجد');
    // A loose record (not joined to this tree yet) is linked like any record outside it.
    expect(r.body.outcome, JSON.stringify(r.body)).toMatch(/^will_link_(existing|other_family)$/);
  });

  it('when several records could be him, the grandfather is asked, never the known father', async () => {
    const c = await verified(ctx, 'fahd');
    await person('ماجد', null, ['فهد', 'عبدالله']);
    await person('ماجد', null, ['فهد', 'ناصر']);
    const r = await preview(c, P().fahd!, 'ماجد');
    expect(r.body.outcome).toBe('ask_more_names');
    expect(r.body.ask).toBe(3);
  });
});

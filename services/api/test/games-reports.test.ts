import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';
import { championsAbilities, championsFullIndex } from '../src/games/scoring';

// Owner's reports on the games, 2026-11-24 (synthetic family from seed-demo, D-057):
// إبراهيم → سعد → خالد → سلمان ; إبراهيم → عبدالله → فهد, نورة.
//  1. «تم تقييمي في كل الثلاث قدرات ومع ذلك لم تظهر درجات في الكل.»
//  3. «في الأسر هناك ثلاثة لعبوا من اسرة واحدة ومع ذلك لم تظهر الاسرة»

describe.skipIf(!testUrl)('games: owner reports of 2026-11-24', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  let n = 0;
  const play = (c: string, game: string, score: number) =>
    http().post('/api/games/rounds').set('cookie', c).send({ rules: 2, game, score, seed: 77, clientId: `report-${++n}-xxxx` }).expect(200);
  /** One round in each ability: what makes every ability board show a score. */
  const oneEach = async (c: string, s = { matrix: 3200, eagle: 2600, pattern: 1300 }) => { for (const [g, v] of Object.entries(s)) await play(c, g, v); };
  const optIn = (c: string) => http().put('/api/games/settings').set('cookie', c).send({ championsOptIn: true }).expect(200);
  const champions = async (c: string) => (await http().get('/api/games/champions').set('cookie', c).expect(200)).body;
  type Board = { ability: string; me: { month: number | null; overall: number | null }; month: { top: { title?: string; value?: number } | null }; ranking: { mine: number | null; of: number }; eligibility?: { needed: string[] } };
  type Branch = { name: string; mine?: boolean; players: number; score: number | null };
  const family = (d: { branches: { levels: { list: Branch[] }[] } | null }, name: string) => d.branches?.levels[0]!.list.find(b => b.name === name);

  it('1: scored in all three abilities on the boards → the full score shows, as the mean of the three', async () => {
    const cf = await verified(ctx, 'fahd');
    await optIn(cf);
    await oneEach(cf);
    const d = await champions(cf);
    const [all, ...abilities] = d.perAbility as [Board, ...Board[]];
    expect(abilities.map(a => a.me.month)).not.toContain(null); // every ability board shows him
    const mean = Math.round(abilities.reduce((s, a) => s + a.me.month!, 0) / 3);
    expect(all.me).toEqual({ month: mean, week: mean, overall: mean });
    expect(all.ranking).toMatchObject({ mine: 1, of: 1 });
    expect(all.month.top).toMatchObject({ title: 'أنت', value: mean });
    expect(all.eligibility!.needed).toEqual([]);
  });

  it('1: still none from two abilities; the page names the one missing', async () => {
    const cf = await verified(ctx, 'fahd');
    await play(cf, 'matrix', 3200); await play(cf, 'eagle', 2600);
    const all = (await champions(cf)).perAbility[0] as Board;
    expect(all.me).toMatchObject({ month: null, overall: null });
    expect(all.eligibility!.needed).toEqual(['reasoning']);
  });

  it('1: rounds before the fixed times (rules 1) do not count towards the full score', async () => {
    const cf = await verified(ctx, 'fahd');
    await oneEach(cf);
    await ctx.pool.query(`update game_round set rules = 1 where game = 'pattern'`);
    const all = (await champions(cf)).perAbility[0] as Board;
    expect(all.me.month).toBeNull();
    expect(all.eligibility!.needed).toEqual(['reasoning']);
  });

  it('3: three of one أسرة who played the three abilities this month rank their أسرة', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await oneEach(c);
    const b = family(await champions(cf), 'أسرة عبدالله')!;
    expect(b).toMatchObject({ mine: true, players: 3 });
    expect(b.score).not.toBeNull();
  });

  it('3: a player whose family membership stayed on a linked copy still counts for his أسرة', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await oneEach(c);
    await ctx.pool.query('delete from membership where person_id = $1', [P().fahd]);
    for (const c of [cf, cn]) {
      const b = family(await champions(c), 'أسرة عبدالله')!;
      expect(b).toMatchObject({ mine: true, players: 3 });
      expect(b.score).not.toBeNull();
    }
  });

  it('3: a father without a membership does not cut his children off the family', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await oneEach(c);
    await ctx.pool.query('delete from membership where person_id = $1', [P().abdullah]);
    const b = family(await champions(cf), 'أسرة عبدالله')!;
    expect(b).toMatchObject({ mine: true, players: 3 });
    expect(b.score).not.toBeNull();
  });

  it('3: a member who also kept the family of his earlier own tree sees the family of his tree', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await oneEach(c);
    const island = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'المؤقت') returning id`)).rows[0]!.id;
    // The earlier family first in the table, as after a join from his own small tree.
    const real = (await ctx.pool.query<{ group_id: string }>('delete from membership where person_id = $1 returning group_id', [P().fahd])).rows[0]!.group_id;
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [P().fahd, island]);
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [P().fahd, real]);
    const d = await champions(cf);
    expect(d.branches.family).toBe('الاصطناعي');
    expect(family(d, 'أسرة عبدالله')).toMatchObject({ mine: true, players: 3 });
  });

  it('3: a man of another family is not counted in this one, and two players are not enough', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await oneEach(c);
    const other = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'الأخرى') returning id`)).rows[0]!.id;
    await ctx.pool.query('update membership set group_id = $2 where person_id = $1', [P().noura, other]);
    const b = family(await champions(cf), 'أسرة عبدالله')!;
    expect(b).toMatchObject({ players: 2, score: null });
  });
});

describe('games: champions full score (pure)', () => {
  it('one round in each ability gives a full score; two abilities do not', () => {
    expect(championsFullIndex([{ game: 'matrix', score_pi: 600 }, { game: 'eagle', score_pi: 300 }, { game: 'rotate', score_pi: 900 }])).toBe(600);
    expect(championsFullIndex([{ game: 'matrix', score_pi: 600 }, { game: 'seq', score_pi: 400 }, { game: 'eagle', score_pi: 300 }])).toBeNull();
    expect(championsAbilities([{ game: 'matrix', score_pi: 600 }, { game: 'seq', score_pi: 400 }])).toEqual({ memory: 500, attention: null, reasoning: null });
  });
});

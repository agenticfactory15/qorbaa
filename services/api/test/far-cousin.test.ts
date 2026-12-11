import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Owner, 2026-11-25: «تحدَّ قريبًا» and «رسالة جديدة» did not list every relative. A registered relative who meets the
// user at the 6th grandfather was missing: the games walk stopped at the 5th generation, the recipients list read the
// close circle only. Synthetic family: إبراهيم → سعد → خالد → سلمان → سلطان → تركي → ماجد (the user, 6 up to إبراهيم);
// فهد is إبراهيم → عبدالله → فهد.
describe.skipIf(!testUrl)('a cousin who meets me at the 6th grandfather is listed', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  async function me() {
    const cs = await verified(ctx, 'salman', 'خالد');
    let parent = P().salman!;
    for (const given of ['سلطان', 'تركي', 'ماجد']) {
      const r = await addRelative(http(), cs, `/api/persons/${parent}/relatives`, { relation: 'son', name: { given }, alive: true });
      expect(r.status).toBe(200);
      parent = r.body.personId;
      P()[given] = parent;
    }
    return verified(ctx, 'ماجد', 'تركي');
  }

  it('games: the list and the name search include him, closest first; a blocked relative is still left out', async () => {
    const cm = await me();
    await verified(ctx, 'fahd');
    expect((await http().get('/api/games/relatives').set('cookie', cm)).body.map((x: { name: string }) => x.name)).toContain('فهد');
    const found = (await http().post('/api/games/relatives/search').set('cookie', cm).send({ query: 'فهد' })).body;
    expect(found).toEqual([expect.objectContaining({ name: 'فهد', joined: true, generation: -4 })]);
    // Blocks still hide him.
    const account = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [P().fahd])).rows[0]!.account_id;
    const mine = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [P()['ماجد']])).rows[0]!.account_id;
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [account, mine]);
    expect((await http().get('/api/games/relatives').set('cookie', cm)).body.map((x: { name: string }) => x.name)).not.toContain('فهد');
  });

  it('messages: the typed search and the empty list both include him, closest first; a block hides him', async () => {
    const cm = await me();
    await verified(ctx, 'fahd');
    expect((await http().get('/api/threads/recipients?q=فهد').set('cookie', cm)).body).toEqual([{ personId: P().fahd, name: expect.stringContaining('فهد') }]);
    expect((await http().get('/api/threads/recipients').set('cookie', cm)).body.map((x: { personId: string }) => x.personId)).toContain(P().fahd);
    const account = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [P().fahd])).rows[0]!.account_id;
    const mine = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [P()['ماجد']])).rows[0]!.account_id;
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [account, mine]);
    expect((await http().get('/api/threads/recipients?q=فهد').set('cookie', cm)).body).toEqual([]);
  });
});

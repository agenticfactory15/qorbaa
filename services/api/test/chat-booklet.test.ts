import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #87: WhatsApp group links for the family and its branches (seeing and setting apart); the booklet's biographies.
describe.skipIf(!testUrl)('group links and the booklet', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const LINK = 'https://chat.whatsapp.com/AbCdEfGhIj12345';

  it('the family link: set by its moderator only; a branch link: by its own people; others neither see nor set it', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const g = (await http().get('/api/groups/mine').set('cookie', cf)).body.find((x: { kind: string }) => x.kind === 'family').id;
    expect((await http().put(`/api/groups/${g}/chat`).set('cookie', cf).send({ url: LINK })).body).toEqual({ error: 'not_allowed' });
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) select account_id, 'family_moderator', 'group', $2 from person where id = $1`, [P().fahd, g]);
    expect((await http().put(`/api/groups/${g}/chat`).set('cookie', cf).send({ url: 'https://evil.example/join' })).body).toEqual({ error: 'link_invalid' });
    expect((await http().put(`/api/groups/${g}/chat`).set('cookie', cf).send({ url: LINK })).body.family).toEqual({ url: LINK, canEdit: true });
    expect((await http().get(`/api/groups/${g}/chat`).set('cookie', cs)).body.family).toEqual({ url: LINK, canEdit: false });
    // سلمان sets a link for his own branch (سعد's); عبدالله's branch is not his.
    expect((await http().put(`/api/groups/${g}/chat`).set('cookie', cs).send({ head: P().abdullah, url: LINK })).body).toEqual({ error: 'not_allowed' });
    const sb = (await http().put(`/api/groups/${g}/chat`).set('cookie', cs).send({ head: P().saad, url: 'https://chat.whatsapp.com/Branch1234567' })).body;
    expect(sb.branches).toEqual([expect.objectContaining({ headPersonId: P().saad, name: 'سعد' })]);
    const cn = await verified(ctx, 'noura');
    expect((await http().get(`/api/groups/${g}/chat`).set('cookie', cn)).body.branches).toEqual([]); // not her branch
    expect((await http().get(`/api/groups/${g}/chat`).set('cookie', cf)).body.branches).toHaveLength(1); // the moderator sees it
    expect((await http().put(`/api/groups/${g}/chat`).set('cookie', cs).send({ head: P().saad, url: null })).body.branches).toEqual([]);
  });

  it('the booklet gets only the biographies the member may read', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const g = (await http().get('/api/groups/mine').set('cookie', cf)).body.find((x: { kind: string }) => x.kind === 'family').id;
    await http().put(`/api/persons/${P().abdullah}/bio`).set('cookie', cf).send({ body: 'سيرة عبدالله', reason: 'أول سيرة' });
    await http().put(`/api/persons/${P().fahd}/bio`).set('cookie', cf).send({ body: 'سيرتي' });
    expect((await http().put('/api/privacy').set('cookie', cf).send({ field: 'profile', audience: 'self' })).status).toBe(200);
    const mine = (await http().get(`/api/groups/${g}/bios`).set('cookie', cf)).body.map((x: { name: string }) => x.name).sort();
    expect(mine).toEqual(['عبدالله', 'فهد']);
    const his = (await http().get(`/api/groups/${g}/bios`).set('cookie', cs)).body.map((x: { name: string }) => x.name);
    expect(his).toContain('عبدالله');
    expect(his).not.toContain('فهد'); // his profile is for him only (D-046)
  });
});

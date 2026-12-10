import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InvitesService } from '../src/invites/invites.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// «راسله» (owner, 2026-11-25): every entry point asks the server (`canMessage`), which applies the same rule as
// «الرسائل»: the person's messaging audience, blocks either way, and a woman's name audience (D-154). Demo family
// (synthetic, D-057): إبراهيم → سعد (†) → خالد → سلمان; إبراهيم → عبدالله → فهد، نورة.
describe.skipIf(!testUrl)('«راسله» entry points', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const messaging = (who: string, audience: string) => ctx.pool.query(
    `insert into privacy_setting (person_id, messaging_audience) values ($1, $2) on conflict (person_id) do update set messaging_audience = $2`, [P()[who], audience]);
  const card = async (c: string, who: string) => (await http().get(`/api/tree/focus/${P()[who]}`).set('cookie', c).expect(200)).body.person;
  const quiet = async (c: string, who: string) => { await http().post('/api/blocks').set('cookie', c).send({ personId: P()[who] }).expect(200); };

  it('a) the person card: allowed for a registered relative; not for yourself, an unregistered relative, a block or a closed setting', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    expect((await card(cf, 'salman')).canMessage).toBe(true);
    expect((await card(cf, 'fahd')).canMessage).toBe(false); // yourself
    expect((await card(cf, 'noura')).canMessage).toBe(false); // not joined yet
    await messaging('salman', 'self');
    expect((await card(cf, 'salman')).canMessage).toBe(false); // his own setting decides
    await messaging('salman', 'verified');
    expect((await card(cf, 'salman')).canMessage).toBe(true);
    await quiet(cs, 'fahd'); // a block either way, silently
    expect((await card(cf, 'salman')).canMessage).toBe(false);
    expect((await card(cs, 'fahd')).canMessage).toBe(false);
  });

  it('a woman\'s default audience: her mahrams and the women of the family; a cousin is not offered «راسليها» (D-147)', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman', 'خالد');
    expect((await card(cf, 'noura')).canMessage).toBe(true); // her brother, a mahram
    expect((await card(cs, 'noura')).canMessage).toBe(false); // a male cousin, not a mahram
    expect((await card(cn, 'fahd')).canMessage).toBe(true);
  });

  it('b) the «joined» notice carries a welcome only when he may be written to; the greeting is never sent', async () => {
    const cf = await verified(ctx, 'fahd');
    const joinSalman = async () => {
      const inv = (await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cf)).body;
      await http().post(`/api/invites/${inv.link.split('/').pop()}/verify`).send({ fatherName: 'خالد' });
    };
    await joinSalman();
    const item = (await http().get('/api/inbox').set('cookie', cf)).body.items.find((i: { kind: string }) => i.kind === 'invitee_joined');
    expect(item.welcome).toEqual({ personId: P().salman, name: 'سلمان', gender: 'm' });
    expect((await ctx.pool.query('select count(*)::int as n from message_thread')).rows[0].n).toBe(0); // nothing was written
    await messaging('salman', 'self');
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items.find((i: { kind: string }) => i.kind === 'invitee_joined').welcome).toBeUndefined();
  });

  it('b) a blocked relative who joined gets no «رحّب به»', async () => {
    const cf = await verified(ctx, 'fahd');
    const t = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, P().salman!, 'x');
    const joined = await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'سعد' }); // D-279: the invite from his father asks the grandfather
    const cs = String(joined.headers['set-cookie']).split(';')[0]!;
    await ctx.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) select account_id, 'invitee_joined', $2, 'k1' from person where id = $1 on conflict do nothing`, [P().fahd, `person:${P().salman}`]);
    await quiet(cs, 'fahd');
    const items = (await http().get('/api/inbox').set('cookie', cf)).body.items.filter((i: { kind: string }) => i.kind === 'invitee_joined');
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.welcome).toBeUndefined();
  });

  it('c) a post\'s author: canMessage follows the same rule, and is false on my own post', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    await http().post('/api/posts').set('cookie', cs).send({ kind: 'text', body: 'السلام عليكم' }).expect(200);
    const seen = async () => ((await http().get('/api/feed').set('cookie', cf).expect(200)).body as { author: { personId: string; canMessage: boolean; gender: string } }[]).find(p => p.author.personId === P().salman)!;
    expect((await seen()).author).toMatchObject({ canMessage: true, gender: 'm' });
    const mine = (await http().get('/api/feed').set('cookie', cs).expect(200)).body as { author: { personId: string; canMessage: boolean } }[];
    expect(mine.find(p => p.author.personId === P().salman)!.author.canMessage).toBe(false);
    await messaging('salman', 'self');
    expect((await seen()).author.canMessage).toBe(false);
    await messaging('salman', 'verified');
    await quiet(cf, 'salman');
    expect((await http().get('/api/feed').set('cookie', cf).expect(200)).body).toEqual([]); // a block hides his posts altogether
  });

  it('d) the games challenge result: canMessage with the other player\'s gender', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const r = await http().post('/api/games/rounds').set('cookie', cf).send({ rules: 2, game: 'matrix', score: 3000, seed: 4242, clientId: 'client-w-xxxx' });
    const ch = (await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId })).body;
    expect((await http().get(`/api/games/challenges/${ch.id}`).set('cookie', cf)).body).toMatchObject({ canMessage: true, otherGender: 'm' });
    await messaging('salman', 'self');
    expect((await http().get(`/api/games/challenges/${ch.id}`).set('cookie', cf)).body.canMessage).toBe(false);
    void cs;
  });

  it('e) a gathering\'s organiser: offered when named and allowed; nothing about him when he hid his name', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const QS = [{ text: 'هل ترغب في المشاركة؟', options: ['نعم', 'لا'] }, { text: 'أي الأيام تناسبك؟', multi: true, options: ['الخميس', 'الجمعة'] }];
    const make = async (hide: boolean) => (await http().post('/api/gatherings').set('cookie', cf).send({ title: 'مباراة الأقارب', kind: 'sport', questions: QS, hideOrganizer: hide, target: { ancestorId: P().founder } }).expect(200)).body.id as string;
    const named = await make(false), hidden = await make(true);
    expect((await http().get(`/api/gatherings/${named}`).set('cookie', cs)).body.organizer).toMatchObject({ name: 'فهد', personId: P().fahd, gender: 'm', canMessage: true });
    expect((await http().get(`/api/gatherings/${hidden}`).set('cookie', cs)).body.organizer).toEqual({ name: 'أحد أقاربك', title: null }); // no id, no flag
    await quiet(cs, 'fahd');
    expect((await http().get(`/api/gatherings/${named}`).set('cookie', cs)).body.organizer.canMessage).toBe(false);
    // the organiser sees no button for himself
    expect((await http().get(`/api/gatherings/${named}`).set('cookie', cf)).body.organizer).toEqual({ name: 'أنت', title: null });
  });

  it('opening the named conversation still goes through the same rule: a closed setting or a block is the same silent 404', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().post('/api/threads').set('cookie', cf).send({ context: 'kin', personId: P().salman, named: true })).status).toBe(200);
    await messaging('salman', 'self');
    expect((await http().post('/api/threads').set('cookie', cf).send({ context: 'kin', personId: P().salman, named: true })).status).toBe(404);
    void cs;
  });
});

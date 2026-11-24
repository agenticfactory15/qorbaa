import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner, 2026-11-24: private messages between relatives come back («الرسائل»). A sender may hide his name; writing to
// the same relative with his name is a separate conversation, and nothing the recipient receives ties the two.
// Demo family (synthetic, D-057): إبراهيم → سعد (†) → خالد → سلمان; إبراهيم → عبدالله → فهد, نورة.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const uuids = (x: unknown) => new Set(JSON.stringify(x).match(UUID) ?? []);

describe.skipIf(!testUrl)('private messages between relatives', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const accOf = async (k: string) => (await ctx.pool.query('select account_id from person where id = $1', [P()[k]])).rows[0].account_id as string;
  const open = (c: string, personId: string, named: boolean) => http().post('/api/threads').set('cookie', c).send({ context: 'kin', personId, named });
  const send = (c: string, t: string, body: string) => http().post(`/api/threads/${t}/messages`).set('cookie', c).send({ body });
  const list = async (c: string) => (await http().get('/api/threads').set('cookie', c)).body as { id: string; with: string; personId: string | null; unread: boolean; context: string; contextId: string | null; meNamed: boolean }[];
  const unread = async (c: string) => (await http().get('/api/threads/unread').set('cookie', c)).body.unread as number;

  it('a named conversation: the relative is found by name, named by kinship, and the pair has one named conversation', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman');
    const found = (await http().get('/api/threads/recipients?q=سلمان').set('cookie', cf)).body;
    expect(found).toEqual([{ personId: P().salman, name: expect.stringMatching(/سلمان$/) }]);
    const t = (await open(cf, P().salman!, true)).body.id;
    expect(await list(cf)).toEqual([]); // an empty conversation tells nothing to anyone
    expect((await send(cf, t, 'السلام عليكم يا سلمان')).status).toBe(200);
    expect(await unread(cs)).toBe(1);
    const [row] = await list(cs);
    expect(row).toMatchObject({ id: t, context: 'kin', contextId: null, personId: P().fahd, unread: true, meNamed: true });
    expect(row!.with).toMatch(/فهد$/);
    // he answers: the same conversation, also when he «starts» one with his name
    expect((await open(cs, P().fahd!, true)).body.id).toBe(t);
    await send(cs, t, 'وعليكم السلام');
    expect(await unread(cs)).toBe(0);
    expect((await http().get(`/api/threads/${t}`).set('cookie', cf)).body.messages.map((m: { mine: boolean }) => m.mine)).toEqual([true, false]);
    // nobody else reads it
    const cn = await verified(ctx, 'noura');
    expect((await http().get(`/api/threads/${t}`).set('cookie', cn)).status).toBe(404);
  });

  it('without a name, then with it: two separate conversations that the recipient cannot connect', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman');
    const fahdAccount = await accOf('fahd');
    const anon = (await open(cf, P().salman!, false)).body.id;
    await send(cf, anon, 'رسالة دون اسم');
    const named = (await open(cf, P().salman!, true)).body.id;
    await send(cf, named, 'رسالة باسمي');
    expect(anon).not.toBe(named);
    // writing again without the name continues the same unnamed conversation
    expect((await open(cf, P().salman!, false)).body.id).toBe(anon);

    const rows = await list(cs);
    const a = rows.find(r => r.id === anon)!, n = rows.find(r => r.id === named)!;
    expect(a).toMatchObject({ with: 'قريب لم يذكر اسمه', personId: null, contextId: null, title: 'رسالة خاصة' });
    expect(n).toMatchObject({ personId: P().fahd });
    const anonView = (await http().get(`/api/threads/${anon}`).set('cookie', cs)).body;
    const namedView = (await http().get(`/api/threads/${named}`).set('cookie', cs)).body;
    expect(anonView).toMatchObject({ with: 'قريب لم يذكر اسمه', personId: null, contextId: null });
    expect(Object.keys(anonView).sort()).toEqual(Object.keys(namedView).sort()); // same fields; none extra on either
    // Nothing the recipient gets about the unnamed conversation carries the sender's person or account, his name, or
    // any id that also appears with the named conversation (no shared thread id, subject id or pseudonym).
    const anonSide = [a, anonView];
    const anonText = JSON.stringify(anonSide);
    for (const secret of [P().fahd!, fahdAccount, 'فهد', named]) expect(anonText).not.toContain(secret);
    const shared = [...uuids(anonSide)].filter(x => uuids([n, namedView]).has(x));
    expect(shared).toEqual([]);
    expect(JSON.stringify([n, namedView])).not.toContain(anon);
    // the notifications list carries nothing about either (messages have their own tab)
    expect(JSON.stringify((await http().get('/api/inbox').set('cookie', cs)).body)).not.toMatch(/فهد|message/);
    // the choice is fixed for the conversation: no later reveal of the unnamed one
    expect((await http().post(`/api/threads/${anon}/reveal`).set('cookie', cf)).body).toEqual({ error: 'kin_fixed' });
    // the sender sees whom he wrote to, and that he is unnamed there
    expect((await http().get(`/api/threads/${anon}`).set('cookie', cf)).body).toMatchObject({ meNamed: false, with: expect.stringMatching(/سلمان$/) });
    // the recipient answers inside the unnamed conversation; the sender's name stays hidden
    await send(cs, anon, 'من أنت؟');
    expect((await http().get(`/api/threads/${anon}`).set('cookie', cs)).body.with).toBe('قريب لم يذكر اسمه');
    // the database stores no link between the two either, apart from the two accounts each needs
    const r = (await ctx.pool.query('select id, context_id from message_thread where id = any($1::uuid[])', [[anon, named]])).rows;
    expect(new Set(r.map(x => x.context_id)).size).toBe(2);
  });

  it('a block on an unnamed conversation is silent, keeps his name hidden, and leaves the named conversation alone', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman');
    const anon = (await open(cf, P().salman!, false)).body.id;
    await send(cf, anon, 'أولى');
    const named = (await open(cf, P().salman!, true)).body.id;
    await send(cf, named, 'باسمي');
    expect((await http().post(`/api/threads/${anon}/block`).set('cookie', cs)).body).toEqual({ blocked: true });
    expect((await list(cs)).map(t => t.id)).toEqual([named]);
    expect((await http().get(`/api/threads/${anon}`).set('cookie', cs)).status).toBe(404);
    // the block names nobody: it is not an account block, so his privacy list stays empty
    expect((await http().get('/api/privacy').set('cookie', cs)).body.blocked).toEqual([]);
    expect((await ctx.pool.query(`select count(*)::int as n from audit_log where action = 'member.thread_block' and object_ref = $1`, [`thread:${anon}`])).rows[0].n).toBe(1);
    // the sender is not told: his messages are accepted and shown to him, but never reach the recipient
    const before = (await ctx.pool.query(`select count(*)::int as n from push_outbox where kind = 'message'`)).rows[0].n;
    expect((await send(cf, anon, 'ثانية')).status).toBe(200);
    expect((await http().get(`/api/threads/${anon}`).set('cookie', cf)).body.messages.map((m: { body: string }) => m.body)).toEqual(['أولى', 'ثانية']);
    expect((await ctx.pool.query(`select count(*)::int as n from push_outbox where kind = 'message'`)).rows[0].n).toBe(before);
    expect(await unread(cs)).toBe(1); // only the named conversation
    // writing again without a name reaches the same blocked conversation
    expect((await open(cf, P().salman!, false)).body.id).toBe(anon);
  });

  it('a block from a named conversation is the usual account block: silent, and no new conversation with or without a name', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman');
    const named = (await open(cf, P().salman!, true)).body.id;
    await send(cf, named, 'السلام عليكم');
    await http().post(`/api/threads/${named}/block`).set('cookie', cs).expect(200);
    expect((await http().get('/api/privacy').set('cookie', cs)).body.blocked).toEqual([{ personId: P().fahd, name: 'فهد' }]);
    expect(await list(cs)).toEqual([]);
    expect((await send(cf, named, 'هل وصلت؟')).status).toBe(200); // silent
    expect(await unread(cs)).toBe(0);
    expect((await http().get('/api/threads/recipients?q=سلمان').set('cookie', cf)).body).toEqual([]);
    expect((await open(cf, P().salman!, false)).status).toBe(404);
    // and the blocker cannot write to him either while the block stands
    expect((await open(cs, P().fahd!, false)).status).toBe(404);
  });

  it('women: by default only her mahrams and the women of the family may write to her (D-101, D-147); she may widen it', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman');
    expect((await http().get('/api/threads/recipients?q=نورة').set('cookie', cs)).body).toEqual([]);
    expect((await open(cs, P().noura!, true)).status).toBe(404);
    expect((await open(cs, P().noura!, false)).status).toBe(404); // hiding his name does not get round it
    expect((await http().get('/api/threads/recipients?q=نورة').set('cookie', cf)).body).toEqual([{ personId: P().noura, name: expect.stringMatching(/نورة$/) }]);
    expect((await open(cf, P().noura!, false)).status).toBe(200); // her brother
    // she writes to her cousin's son with her name: her name stays within her name audience (D-154)
    const t = (await open(cn, P().salman!, true)).body.id;
    await send(cn, t, 'السلام عليكم');
    const seen = (await http().get(`/api/threads/${t}`).set('cookie', cs)).body;
    expect(seen.with).not.toContain('نورة');
    expect(seen.personId).toBeNull();
    // she widens who may write to her
    await http().put('/api/privacy').set('cookie', cn).send({ field: 'messaging', audience: 'verified' }).expect(200);
    await http().put('/api/privacy/presence').set('cookie', cn).send({ audience: 'verified' });
    expect((await open(cs, P().noura!, true)).status).toBe(200);
  });

  it('a report on an unnamed message reaches the family moderator with the real sender, audited; the reporter learns nothing', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman'), cn = await verified(ctx, 'noura');
    const g = (await ctx.pool.query(`select id from kin_group where kind = 'family' limit 1`)).rows[0].id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accOf('noura'), g]);
    const anon = (await open(cf, P().salman!, false)).body.id;
    await send(cf, anon, 'كلام مسيء');
    const m = (await http().get(`/api/threads/${anon}`).set('cookie', cs)).body.messages[0].id;
    // only the recipient reports it
    expect((await http().post('/api/reports').set('cookie', cf).send({ objectType: 'message', objectId: m, reason: 'تجربة' })).status).toBe(404);
    expect((await http().post('/api/reports').set('cookie', cn).send({ objectType: 'message', objectId: m, reason: 'تجربة' })).status).toBe(404);
    const rep = await http().post('/api/reports').set('cookie', cs).send({ objectType: 'message', objectId: m, reason: 'رسالة مسيئة' });
    expect(rep.body).toEqual({ ok: true });
    const q = (await http().get('/api/moderation').set('cookie', cn)).body;
    const r = q.reports.find((x: { objectType: string }) => x.objectType === 'message');
    expect(r.excerpt).toBe('من فهد (أرسلها دون اسمه): كلام مسيء');
    expect((await ctx.pool.query(`select actor_account_id from audit_log where action = 'moderation.message_sender_seen' and object_ref = $1`, [`message:${m}`])).rows)
      .toEqual([{ actor_account_id: await accOf('noura') }]);
    // the moderator hides it: gone from the conversation for both, never deleted
    await http().post(`/api/moderation/reports/${r.id}`).set('cookie', cn).send({ action: 'hide' }).expect(200);
    expect((await http().get(`/api/threads/${anon}`).set('cookie', cs)).body.messages).toEqual([]);
    expect((await ctx.pool.query('select hidden from thread_message where id = $1', [m])).rows[0].hidden).toBe(true);
    // and the recipient still does not know who it was
    expect(JSON.stringify((await http().get(`/api/threads/${anon}`).set('cookie', cs)).body)).not.toContain('فهد');
  });

  it('unread counts, limits and invalid requests', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman');
    expect((await http().post('/api/threads').set('cookie', cf).send({ context: 'kin', personId: 'x' })).body).toEqual({ error: 'invalid' });
    expect((await open(cf, P().fahd!, true)).status).toBe(404); // himself
    expect((await open(cf, P().founder!, true)).status).toBe(404); // deceased, no account
    const a = (await open(cf, P().salman!, false)).body.id, n = (await open(cf, P().salman!, true)).body.id;
    await send(cf, a, '١'); await send(cf, n, '٢'); await send(cf, n, '٣');
    expect(await unread(cs)).toBe(2); // conversations, not messages
    await http().get(`/api/threads/${n}`).set('cookie', cs);
    expect(await unread(cs)).toBe(1);
    expect((await http().get('/api/threads?scope=kin').set('cookie', cs)).body).toHaveLength(2);
    expect((await http().get('/api/threads?scope=subjects').set('cookie', cs)).body).toHaveLength(0);
    expect((await send(cf, n, '   ')).body).toEqual({ error: 'body_invalid' });
  });
});

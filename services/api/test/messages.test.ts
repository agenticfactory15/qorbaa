import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-124: messages only about one subject (a bill, a general need, a gathering), each side choosing whether he is named;
// general needs connect the two sides only. Demo family: إبراهيم → سعد (†) → خالد → سلمان; إبراهيم → عبدالله → فهد, نورة.
describe.skipIf(!testUrl)('messages and general needs (D-124)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();

  it('a general need: visible to the chosen relatives without the name; an offer opens a conversation; names only by choice', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().post('/api/needs').set('cookie', cf).send({ kind: 'loan', title: 'x', audience: 'close' })).body).toEqual({ error: 'title_invalid' });
    const n = (await http().post('/api/needs').set('cookie', cf).send({ kind: 'loan', title: 'قرض حسن لإصلاح السيارة', note: 'أردّه خلال ستة أشهر', audience: 'close' })).body.id;
    const seen = (await http().get('/api/needs').set('cookie', cn)).body;
    expect(seen).toEqual([expect.objectContaining({ id: n, kindName: 'قرض حسن', requester: 'أحد أقاربك المقرّبين', mine: false })]);
    expect((await http().get('/api/needs').set('cookie', cs)).body).toEqual([]); // not close to fahd
    expect((await http().post('/api/threads').set('cookie', cs).send({ context: 'need', id: n })).status).toBe(404);
    expect((await http().post('/api/threads').set('cookie', cf).send({ context: 'need', id: n })).body).toEqual({ error: 'own_subject' });
    const t = (await http().post('/api/threads').set('cookie', cn).send({ context: 'need', id: n })).body.id;
    await http().post(`/api/threads/${t}/messages`).set('cookie', cn).send({ body: 'أستطيع إقراضك، كم تحتاج؟' });
    // fahd sees an anonymous helper and one notice without a name
    const mine = (await http().get('/api/threads').set('cookie', cf)).body;
    expect(mine).toEqual([expect.objectContaining({ id: t, title: 'قرض حسن لإصلاح السيارة', with: 'فاعل خير من أقاربك', unread: true })]);
    // owner, 2026-11-24: messages are counted in their own tab (and pushed at once), not repeated in the notifications
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items.filter((i: { kind: string }) => i.kind === 'message')).toEqual([]);
    expect((await http().get('/api/threads/unread').set('cookie', cf)).body).toEqual({ unread: 1 });
    expect((await ctx.pool.query(`select count(*)::int as n from push_outbox where kind = 'message' and account_id = (select account_id from person where id = $1)`, [ctx.demo.persons.fahd])).rows[0].n).toBe(1);
    expect((await http().get('/api/needs').set('cookie', cf)).body[0]).toMatchObject({ mine: true, offers: 1 });
    const view = (await http().get(`/api/threads/${t}`).set('cookie', cf)).body;
    expect(view.messages).toEqual([expect.objectContaining({ mine: false, body: 'أستطيع إقراضك، كم تحتاج؟' })]);
    expect((await http().get('/api/threads').set('cookie', cf)).body[0].unread).toBe(false);
    await http().post(`/api/threads/${t}/messages`).set('cookie', cf).send({ body: 'جزاك الله خيرًا، خمسة آلاف.' });
    expect((await http().get(`/api/threads/${t}`).set('cookie', cn)).body.with).toBe('صاحب الحاجة');
    // noura chooses to show her name to him
    await http().post(`/api/threads/${t}/reveal`).set('cookie', cn);
    expect((await http().get(`/api/threads/${t}`).set('cookie', cf)).body.with).toBe('أختك نورة');
    // nobody else can read it
    expect((await http().get(`/api/threads/${t}`).set('cookie', cs)).status).toBe(404);
    // met: it leaves the others' list
    await http().post(`/api/needs/${n}/close`).set('cookie', cf).send({ state: 'met' });
    expect((await http().get('/api/needs').set('cookie', cn)).body).toEqual([]);
  });

  it('a gathering: an invitee writes to the organiser, named as the organiser chose', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura');
    const g = (await http().post('/api/gatherings').set('cookie', cf).send({ kind: 'coffee', title: 'قهوة الخميس', questions: [{ text: 'أي الأيام تناسبك؟', options: ['الخميس', 'الجمعة'] }] })).body;
    const id = g.id ?? g;
    expect(g.id).toBeTruthy();
    const t = await http().post('/api/threads').set('cookie', cn).send({ context: 'gathering', id });
    expect(t.status).toBe(200);
    await http().post(`/api/threads/${t.body.id}/messages`).set('cookie', cn).send({ body: 'هل أحضر الأطفال؟' });
    const v = (await http().get(`/api/threads/${t.body.id}`).set('cookie', cn)).body;
    expect(v).toMatchObject({ title: 'قهوة الخميس', with: 'أخوك فهد' });
    expect((await http().get(`/api/threads/${t.body.id}`).set('cookie', cf)).body.with).toBe('أحد المدعوين');
  });
});

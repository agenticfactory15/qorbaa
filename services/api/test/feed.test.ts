import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Family news feed (FR-030–035, FR-097, D-074), server-side audience (NFR-020), consent for news about a person (FR-031).
describe.skipIf(!testUrl)('news feed', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const post = (c: string, b: Record<string, unknown>) => http().post('/api/posts').set('cookie', c).send(b);

  it('a text post reaches verified relatives by default; titles come from the kinship engine', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const r = await post(cf, { kind: 'text', body: 'السلام عليكم يا أهل' });
    expect(r.body).toMatchObject({ kind: 'text', state: 'published', audience: 'verified', mine: true });
    const feed = (await http().get('/api/feed').set('cookie', cn)).body;
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ body: 'السلام عليكم يا أهل', author: { name: 'فهد', title: 'أخوك' }, mine: false, likes: 0 });
  });

  it('audience is enforced on the server: close, mahrams_women (women only), and blocks both ways', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد'); // degree 5 from نورة: not close
    await post(cn, { kind: 'text', body: 'للمقربين', audience: 'close' });
    await post(cn, { kind: 'text', body: 'للمحارم والنساء', audience: 'mahrams_women' });
    expect((await post(cf, { kind: 'text', body: 'نص', audience: 'mahrams_women' })).body).toEqual({ error: 'audience_invalid' });
    expect((await http().get('/api/feed').set('cookie', cf)).body.map((p: { body: string }) => p.body).sort()).toEqual(['للمحارم والنساء', 'للمقربين']);
    expect((await http().get('/api/feed').set('cookie', cs)).body).toEqual([]);
    await http().post('/api/blocks').set('cookie', cf).send({ personId: P().noura });
    expect((await http().get('/api/feed').set('cookie', cf)).body).toEqual([]);
    const id = (await http().get('/api/feed').set('cookie', cn)).body[0].id;
    expect((await http().get(`/api/posts/${id}`).set('cookie', cf)).status).toBe(404);
  });

  it('news about a registered relative waits for his consent; «لا» removes it and tells the author', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const r = await post(cf, { kind: 'news', subtype: 'graduation', aboutPersonId: P().noura, body: 'تخرجت أختي نورة' });
    expect(r.body.state).toBe('pending_subject_consent');
    expect((await http().get('/api/feed').set('cookie', cn)).body).toEqual([]); // not visible before consent
    expect((await http().get('/api/feed').set('cookie', cf)).body[0].state).toBe('pending_subject_consent'); // the author sees his own
    const asks = (await http().get('/api/posts/consents').set('cookie', cn)).body;
    expect(asks.map((p: { body: string }) => p.body)).toEqual(['تخرجت أختي نورة']);
    expect((await http().get('/api/inbox').set('cookie', cn)).body.items[0]).toMatchObject({ kind: 'post_consent', href: '/consents' });
    expect((await http().post(`/api/posts/${r.body.id}/consent`).set('cookie', cn).send({ answer: 'yes' })).body).toEqual({ state: 'published' });
    expect((await http().get('/api/feed').set('cookie', cn)).body[0]).toMatchObject({ about: { name: 'نورة', title: 'أنت' } });
    const r2 = await post(cf, { kind: 'news', subtype: 'job', aboutPersonId: P().noura, body: 'وظيفة' });
    expect((await http().post(`/api/posts/${r2.body.id}/consent`).set('cookie', cn).send({ answer: 'no' })).body).toEqual({ state: 'removed' });
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items.map((i: { kind: string }) => i.kind)).toContain('post_declined');
  });

  it('news about himself needs nobody; illness or death needs a close relative; nobody to ask is a clear refusal', async () => {
    const { SessionsService } = await import('../src/identity/sessions.service');
    const ck = `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 'test')}`; // خالد
    expect((await post(ck, { kind: 'news', subtype: 'illness', aboutPersonId: P().salman, body: 'ابني في المستشفى' })).body).toEqual({ error: 'no_consenter' });
    const cf = await verified(ctx, 'fahd');
    expect((await post(cf, { kind: 'news', subtype: 'job', aboutPersonId: P().fahd, body: 'وظيفة جديدة' })).body.state).toBe('published');
    const cn = await verified(ctx, 'noura');
    const d = await post(cf, { kind: 'news', subtype: 'illness', aboutPersonId: P().abdullah, body: 'الوالد في المستشفى' });
    expect(d.body.state).toBe('pending_subject_consent');
    expect((await http().get('/api/posts/consents').set('cookie', cn)).body).toHaveLength(1);
    expect((await http().get('/api/posts/consents').set('cookie', ck)).body).toHaveLength(1); // خالد is close to his uncle too
  });

  it('occasion: a dated, placed post; no RSVP', async () => {
    const cf = await verified(ctx, 'fahd');
    expect((await post(cf, { kind: 'occasion', body: 'عشاء العائلة', occurs: { calendar: 'hijri_umq', y: 1448, m: 7, d: 3 } })).body).toEqual({ error: 'place_required' });
    expect((await post(cf, { kind: 'occasion', body: 'عشاء', place: 'الرياض', occurs: { calendar: 'x', y: 1448 } })).body).toEqual({ error: 'date_invalid' });
    const r = await post(cf, { kind: 'occasion', body: 'عشاء العائلة', place: 'استراحة الوالد، الرياض', occurs: { calendar: 'hijri_umq', y: 1448, m: 7, d: 3 } });
    expect(r.body).toMatchObject({ kind: 'occasion', occurs: { calendar: 'hijri_umq', y: 1448, m: 7, d: 3 }, place: 'استراحة الوالد، الرياض' });
    expect(Object.keys(r.body)).not.toContain('rsvp');
    expect((await http().get('/api/feed?tab=occasion').set('cookie', cf)).body).toHaveLength(1);
    expect((await http().get('/api/feed?tab=news').set('cookie', cf)).body).toHaveLength(0);
  });

  it('comments and likes keyed by post; a comment notice once a day; blocked commenters are hidden', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const id = (await post(cf, { kind: 'text', body: 'رزقني الله بمولود' })).body.id;
    expect((await http().post(`/api/posts/${id}/comments`).set('cookie', cn).send({ body: '  ' })).body).toEqual({ error: 'body_invalid' });
    await http().post(`/api/posts/${id}/comments`).set('cookie', cn).send({ body: 'ألف مبروك' });
    await http().post(`/api/posts/${id}/comments`).set('cookie', cn).send({ body: 'الله يجعله من مواليد السعادة' });
    await http().post(`/api/posts/${id}/like`).set('cookie', cn);
    await http().post(`/api/posts/${id}/like`).set('cookie', cn);
    const p = (await http().get(`/api/posts/${id}`).set('cookie', cf)).body;
    expect(p).toMatchObject({ likes: 1, comments: 2 });
    expect(p.commentList.map((c: { author: string; authorTitle: string }) => [c.author, c.authorTitle])).toEqual([['نورة', 'أختك'], ['نورة', 'أختك']]);
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items.filter((i: { kind: string }) => i.kind === 'comment')).toHaveLength(1);
    await http().post('/api/blocks').set('cookie', cf).send({ personId: P().noura });
    expect((await http().get(`/api/posts/${id}`).set('cookie', cf)).body.commentList).toEqual([]);
    expect((await http().post(`/api/posts/${id}/like`).set('cookie', cn)).status).toBe(404);
  });

  it('inbox renders items and marks them read', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const inv = (await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cf)).body;
    await http().post(`/api/invites/${inv.link.split('/').pop()}/verify`).send({ fatherName: 'خالد' });
    const box = (await http().get('/api/inbox').set('cookie', cf)).body;
    expect(box.unread).toBe(1);
    expect(box.items[0]).toMatchObject({ kind: 'invitee_joined', text: 'انضم ابن عمك سلمان بدعوتك. شكرًا لك على الصلة.', read: false });
    await http().post('/api/inbox/read').set('cookie', cf);
    expect((await http().get('/api/inbox').set('cookie', cf)).body.unread).toBe(0);
    void cn;
  });

  it('scope filters: close relatives, the family, and «المحارم والنساء» for women only (FR-030, D-060)', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await post(cs, { kind: 'text', body: 'من سلمان' });
    await post(cf, { kind: 'text', body: 'من فهد' });
    const bodies = async (c: string, scope: string) => (await http().get(`/api/feed?scope=${scope}`).set('cookie', c)).body.map((p: { body: string }) => p.body).sort();
    expect(await bodies(cn, 'all')).toEqual(['من سلمان', 'من فهد']);
    expect(await bodies(cn, 'close')).toEqual(['من فهد']); // سلمان is degree 5
    expect(await bodies(cn, 'family')).toEqual(['من سلمان', 'من فهد']);
    expect(await bodies(cn, 'women')).toEqual(['من فهد']); // her brother is a mahram, her cousin's son is not
    expect((await http().get('/api/feed/scopes').set('cookie', cn)).body).toEqual(['all', 'close', 'family', 'women']);
    expect((await http().get('/api/feed/scopes').set('cookie', cf)).body).toEqual(['all', 'close', 'family']);
    expect(await bodies(cf, 'women')).toEqual(['من سلمان', 'من فهد']); // not offered to men: falls back to all
  });
});

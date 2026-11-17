import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-118 §4: family pages written like Wikipedia, text only: citations in the text tied to numbered references,
// differing narrations with their references, a visible history with the differences, and reverting.
describe.skipIf(!testUrl)('family page citations and history (D-118 §4)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const group = async () => (await ctx.pool.query<{ group_id: string }>('select group_id from membership where person_id = $1', [ctx.demo.persons.fahd])).rows[0]!.group_id;
  const book = { title: 'كتاب الأنساب المثالي', author: 'مؤلف مثالي', page: '٤٥' };

  it('cites numbered references in the text and keeps differing narrations side by side', async () => {
    const c = await verified(ctx, 'fahd'); const g = await group();
    const edit = (b: Record<string, unknown>) => http().put(`/api/groups/${g}/about`).set('cookie', c).send({ reason: 'توثيق النبذة', ...b });
    expect((await edit({ body: 'نزلت العائلة الأحساء [٢].', refs: [book] })).body).toEqual({ error: 'citation_invalid' });
    expect((await edit({ body: 'نص', refs: [{ title: 'ك', url: 'javascript:alert(1)' }] })).body).toEqual({ error: 'refs_invalid' });
    const r = await edit({
      body: 'نزلت العائلة الأحساء في القرن الثاني عشر [١].', refs: [book, { title: 'مخطوطة مثالية', url: 'https://example.org/m' }],
      narrations: [{ text: 'رواية: أنهم من بطن آل مثال.', refs: [1] }, { text: 'رواية أخرى: أنهم حلفاء لا من صلب القبيلة.', refs: [2] }],
    });
    expect(r.status).toBe(200);
    expect(r.body.about.refs[0]).toMatchObject({ title: book.title, author: book.author, page: '٤٥' });
    expect(r.body.about.narrations.map((n: { refs: number[] }) => n.refs)).toEqual([[1], [2]]); // both kept, neither confirmed
    expect((await edit({ body: 'x', narrations: [{ text: 'رواية بلا مرجع صحيح', refs: [3] }] })).body).toEqual({ error: 'narrations_invalid' });
  });

  it('reuses a catalog source, never one whose rights were denied', async () => {
    const c = await verified(ctx, 'fahd'); const g = await group();
    await ctx.pool.query(`insert into reference_source (source_id, title_ar, author_ar, url, priority) values ('S1', 'معجم مثالي', 'مؤلف', 'https://example.org', 'high'), ('S2', 'كتاب ممنوع', 'مؤلف', 'https://example.org', 'low')`);
    await ctx.pool.query(`update reference_source set rights = 'denied' where source_id = 'S2'`);
    expect((await http().get('/api/sources').set('cookie', c)).body.map((s: { id: string }) => s.id)).toEqual(['S1']);
    const r = await http().put(`/api/groups/${g}/about`).set('cookie', c).send({ body: 'نص [١]', reason: 'مرجع', refs: [{ sourceId: 'S1', page: '١٢' }] });
    expect(r.body.about.refs[0]).toMatchObject({ title: 'معجم مثالي', author: 'مؤلف', page: '١٢', sourceId: 'S1' });
    expect((await http().put(`/api/groups/${g}/about`).set('cookie', c).send({ body: 'نص', reason: 'مرجع', refs: [{ sourceId: 'S2' }] })).body).toEqual({ error: 'refs_invalid' });
  });

  it('history shows who, when and why, with the previous text; reverting needs a reason and keeps everything', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'); const g = await group();
    await http().put(`/api/groups/${g}/about`).set('cookie', cf).send({ body: 'النص الأول [١]', reason: 'البداية', refs: [book] });
    await http().put(`/api/groups/${g}/about`).set('cookie', cn).send({ body: 'نص مخرّب', reason: 'تعديل' });
    const h = (await http().get(`/api/groups/${g}/history`).set('cookie', cf)).body;
    expect(h.map((x: { author: string; reason: string; current: boolean }) => [x.author, x.reason, x.current])).toEqual([['نورة', 'تعديل', true], ['فهد', 'البداية', false]]);
    const rev = (await http().get(`/api/groups/${g}/revisions/${h[0].id}`).set('cookie', cf)).body;
    expect(rev).toMatchObject({ body: 'نص مخرّب', previous: { body: 'النص الأول [١]' } });
    expect((await http().post(`/api/groups/${g}/revert`).set('cookie', cf).send({ revisionId: h[1].id })).body).toEqual({ error: 'reason_required' });
    const back = await http().post(`/api/groups/${g}/revert`).set('cookie', cf).send({ revisionId: h[1].id, reason: 'إعادة النص الموثق' });
    expect(back.body.about).toMatchObject({ body: 'النص الأول [١]', revisions: 3 });
    expect(back.body.about.refs[0].title).toBe(book.title);
    const h2 = (await http().get(`/api/groups/${g}/history`).set('cookie', cf)).body;
    expect(h2[0]).toMatchObject({ author: 'فهد', reason: 'إعادة النص الموثق', reverts: h[1].id, current: true });
    expect((await http().post(`/api/groups/${g}/revert`).set('cookie', cf).send({ revisionId: h2[0].id, reason: 'مرة أخرى' })).body).toEqual({ error: 'already_current' });
  });

  it('history is for the family\'s verified members only', async () => {
    const g = await group();
    expect((await http().get(`/api/groups/${g}/history`)).status).toBe(401);
    const acc = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
    const p = (await ctx.pool.query<{ id: string }>(`insert into person (gender, account_id) values ('m', $1) returning id`, [acc])).rows[0]!.id;
    await ctx.pool.query(`insert into person_name (person_id, given, search_key) values ($1, 'غريب', 'غريب')`, [p]);
    await ctx.pool.query(`insert into person_record (person_id, source) values ($1, 'user')`, [p]);
    const { SessionsService } = await import('../src/identity/sessions.service');
    const ck = `qurba_session=${await ctx.app.get(SessionsService).create(acc, 't')}`;
    expect((await http().get(`/api/groups/${g}/history`).set('cookie', ck)).status).toBe(404);
  });
});

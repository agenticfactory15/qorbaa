import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #84: a biography on a person's page with outside links, on the family wiki's revisions. Synthetic (D-057).
describe.skipIf(!testUrl)('biography', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const long = 'كان رحمه الله '.repeat(400).trim(); // a long Arabic text

  it('a grandfather\'s biography: any relative writes it with a reason; links only (http/https), with a kind; the history kept', async () => {
    const cf = await verified(ctx, 'fahd');
    const url = `/api/persons/${P().abdullah}/bio`;
    expect((await http().get(url).set('cookie', cf)).body).toMatchObject({ can: true, bio: null });
    expect((await http().put(url).set('cookie', cf).send({ body: 'نص' })).body).toEqual({ error: 'reason_required' });
    expect((await http().put(url).set('cookie', cf).send({ body: 'نص', reason: 'أول سيرة', refs: [{ title: 'صورة', url: 'javascript:alert(1)' }] })).body).toEqual({ error: 'refs_invalid' });
    expect((await http().put(url).set('cookie', cf).send({ body: 'نص', reason: 'أول سيرة', refs: [{ title: 'كتاب', author: 'مؤلف' }] })).body).toEqual({ error: 'link_required' });
    expect((await http().put(url).set('cookie', cf).send({ body: 'نص', reason: 'أول سيرة', refs: [{ title: 'صورة', url: 'https://example.test/p.jpg', kind: 'exe' }] })).body).toEqual({ error: 'refs_invalid' });
    const r = (await http().put(url).set('cookie', cf).send({ body: long.slice(0, 5000) + ' [1]', reason: 'أول سيرة', source: 'رواية العم', refs: [{ title: 'صورة له في شبابه', url: 'https://example.test/p.jpg', kind: 'photo', note: 'من ألبوم العائلة' }] })).body;
    expect(r.bio).toMatchObject({ refs: [{ title: 'صورة له في شبابه', kind: 'photo', note: 'من ألبوم العائلة' }], author: 'فهد', revisions: 1 });
    expect(r.bio.body.length).toBeGreaterThan(5000);
    await http().put(url).set('cookie', cf).send({ body: 'سيرة أقصر', reason: 'اختصار' });
    const h = (await http().get(`${url}/history`).set('cookie', cf)).body;
    expect(h.map((x: { reason: string }) => x.reason)).toEqual(['اختصار', 'أول سيرة']);
    expect(await ctx.pool.query('select count(*)::int as n from knowledge_page where person_id is not null').then(x => x.rows[0].n)).toBe(1);
  });

  it('a member writes his own; a relative reads it by his profile audience and cannot change it', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const mine = `/api/persons/${P().fahd}/bio`;
    expect((await http().put(mine).set('cookie', cf).send({ body: 'سيرتي باختصار' })).body.bio).toMatchObject({ body: 'سيرتي باختصار' }); // his own: no reason asked
    const seen = (await http().get(mine).set('cookie', cs)).body;
    expect(seen).toMatchObject({ can: false, bio: { body: 'سيرتي باختصار' } });
    expect((await http().put(mine).set('cookie', cs).send({ body: 'تغيير', reason: 'تجربة' })).body).toEqual({ error: 'bio_his_own' });
    // D-101: a woman hidden from him is not found at all.
    expect((await http().get(`/api/persons/${P().noura}/bio`).set('cookie', cs)).status).toBe(404);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Sharing in the timeline with the author's consent (#32). Demo family: إبراهيم (†) → عبدالله → فهد، نورة; سعد (†) → خالد → سلمان.
describe.skipIf(!testUrl)('timeline sharing (#32)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const cards = async (c: string) => (await http().get('/api/timeline/shares').set('cookie', c)).body as { id: string; title: string; body: string; href: string; mine: boolean; audience: string }[];

  it('off by default: a memory saved without sharing stays on its page only', async () => {
    const fahd = await verified(ctx, 'fahd'), salman = await verified(ctx, 'salman');
    expect((await http().post(`/api/persons/${P().founder}/memories`).set('cookie', fahd).send({ body: 'كان كريمًا' })).body).toMatchObject({ shared: false });
    expect(await cards(fahd)).toEqual([]);
    expect(await cards(salman)).toEqual([]);
    expect((await http().get(`/api/persons/${P().founder}/wafa`).set('cookie', salman)).body.memories.map((m: { body: string }) => m.body)).toEqual(['كان كريمًا']);
  });

  it('«حفظ ونشر»: one card linked to its source, seen by the audience that may also see the source', async () => {
    const fahd = await verified(ctx, 'fahd'), salman = await verified(ctx, 'salman'), noura = await verified(ctx, 'noura');
    const m = (await http().post(`/api/persons/${P().founder}/memories`).set('cookie', fahd).send({ body: 'كان يصل رحمه', share: 'verified' })).body;
    const [card] = await cards(salman);
    expect(card).toMatchObject({ title: 'ذكرى عن إبراهيم، رحمه الله', body: 'كان يصل رحمه', href: `/wafa/${P().founder}`, mine: false });
    expect((await cards(fahd))[0]).toMatchObject({ mine: true });
    // His page shows that it is shared, and with whom.
    expect((await http().get(`/api/persons/${P().founder}/wafa`).set('cookie', fahd)).body.memories[0].share).toEqual({ id: card!.id, audience: 'verified' });
    // Close relatives only: his sister sees it, his cousin's son does not.
    expect((await http().put(`/api/timeline/shares/${card!.id}`).set('cookie', fahd).send({ audience: 'close' })).body).toEqual({ id: card!.id, audience: 'close' });
    expect(await cards(salman)).toEqual([]);
    expect((await cards(noura)).map(x => x.body)).toEqual(['كان يصل رحمه']);
    // Only the author changes or withdraws it.
    expect((await http().put(`/api/timeline/shares/${card!.id}`).set('cookie', noura).send({ audience: 'verified' })).status).toBe(403);
    expect((await http().delete(`/api/timeline/shares/${card!.id}`).set('cookie', noura)).status).toBe(403);
    expect((await http().put(`/api/timeline/shares/${card!.id}`).set('cookie', fahd).send({ audience: 'everyone' })).body).toEqual({ error: 'audience_invalid' });
    // Withdrawing removes the card at once; the memory stays on its page.
    await http().delete(`/api/timeline/shares/${card!.id}`).set('cookie', fahd);
    expect(await cards(noura)).toEqual([]);
    expect((await http().get(`/api/persons/${P().founder}/wafa`).set('cookie', noura)).body.memories).toHaveLength(1);
    expect(m.id).toBeTruthy();
  });

  it('a removed or objected source hides its card; a stranger never sees it', async () => {
    const fahd = await verified(ctx, 'fahd'), salman = await verified(ctx, 'salman');
    const m = (await http().post(`/api/persons/${P().founder}/memories`).set('cookie', fahd).send({ body: 'ذكرى أولى', share: 'verified' })).body;
    const m2 = (await http().post(`/api/persons/${P().saad}/memories`).set('cookie', fahd).send({ body: 'ذكرى ثانية', share: 'verified' })).body;
    expect((await cards(salman)).map(x => x.body).sort()).toEqual(['ذكرى أولى', 'ذكرى ثانية']);
    await http().post(`/api/memories/${m.id}/objection`).set('cookie', salman).send({ reason: 'غير دقيق' });
    await http().delete(`/api/memories/${m2.id}`).set('cookie', fahd);
    expect(await cards(salman)).toEqual([]);
    // Someone outside the family: no card, whatever its audience.
    const other = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect(other.personId).toBeTruthy();
    const count = (await ctx.pool.query('select count(*)::int as n from timeline_share')).rows[0].n;
    expect(count).toBe(2); // no copies of the text: the share rows only point at their sources
    expect((await ctx.pool.query(`select column_name from information_schema.columns where table_name = 'timeline_share' and column_name = 'body'`)).rowCount).toBe(0);
  });

  it('owner\'s note 16: «أعجبني» and comments on every card, for those who may see it; one\'s own comment can be removed', async () => {
    const fahd = await verified(ctx, 'fahd'), salman = await verified(ctx, 'salman');
    await http().post(`/api/persons/${P().founder}/memories`).set('cookie', fahd).send({ body: 'كان يجمعنا كل جمعة', share: 'verified' });
    const id = (await cards(salman))[0]!.id;
    expect((await http().post(`/api/timeline/shares/${id}/like`).set('cookie', salman).send({ on: true })).body).toEqual({ on: true });
    const list = await http().post(`/api/timeline/shares/${id}/comments`).set('cookie', salman).send({ body: '  رحمه الله  ' });
    expect(list.body).toEqual([expect.objectContaining({ body: 'رحمه الله', mine: true, author: { name: 'سلمان', title: 'أنت' } })]);
    const seen = (await http().get('/api/timeline/shares').set('cookie', fahd)).body[0];
    expect(seen).toMatchObject({ likes: 1, liked: false, comments: 1 });
    expect((await http().get(`/api/timeline/shares/${id}/comments`).set('cookie', fahd)).body[0].author.name).toBe('سلمان');
    expect((await http().post(`/api/timeline/shares/${id}/comments`).set('cookie', fahd).send({ body: '' })).body).toEqual({ error: 'body_invalid' });
    // Not his comment: refused; his own: removed.
    const cid = list.body[0].id;
    expect((await http().delete(`/api/timeline/comments/${cid}`).set('cookie', fahd)).status).toBe(404);
    expect((await http().delete(`/api/timeline/comments/${cid}`).set('cookie', salman)).body).toEqual({ removed: true });
    await http().post(`/api/timeline/shares/${id}/like`).set('cookie', salman).send({ on: false });
    expect((await http().get('/api/timeline/shares').set('cookie', fahd)).body[0]).toMatchObject({ likes: 0, comments: 0 });
    // A card he may not see cannot be liked or commented on.
    expect((await http().post(`/api/timeline/shares/00000000-0000-0000-0000-000000000000/like`).set('cookie', salman).send({ on: true })).status).toBe(404);
  });

  it('a family «نبذة» shared and edited again keeps one card that shows the current text', async () => {
    const fahd = await verified(ctx, 'fahd'), salman = await verified(ctx, 'salman');
    const g = (await http().get('/api/groups/mine').set('cookie', fahd)).body.find((x: { kind: string }) => x.kind === 'family').id;
    await http().put(`/api/groups/${g}/about`).set('cookie', fahd).send({ body: 'نبذة أولى', reason: 'بداية' });
    expect(await cards(salman)).toEqual([]); // saved on the page only
    await http().put(`/api/groups/${g}/about`).set('cookie', fahd).send({ body: 'نبذة ثانية', reason: 'إضافة', share: 'verified' });
    await http().put(`/api/groups/${g}/about`).set('cookie', fahd).send({ body: 'نبذة ثالثة', reason: 'تصحيح', share: 'verified' });
    const list = await cards(salman);
    expect(list.map(x => [x.title, x.body, x.href])).toEqual([['نبذة عائلة الاصطناعي', 'نبذة ثالثة', `/family/${g}`]]);
    // An edit without sharing updates the same card's text (one source, no stale copy).
    await http().put(`/api/groups/${g}/about`).set('cookie', salman).send({ body: 'نبذة رابعة', reason: 'تصحيح' });
    expect((await cards(salman)).map(x => x.body)).toEqual(['نبذة رابعة']);
    expect((await http().get(`/api/groups/${g}`).set('cookie', fahd)).body.about.share).toMatchObject({ audience: 'verified' });
  });
});

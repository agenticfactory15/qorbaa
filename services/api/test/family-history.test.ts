import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-118 §5: family history, text only: dated (exact or approximate, هـ or م), sourced, optionally about a person;
// corrected with a reason (kept), removed by its author or the moderator, shared in the timeline only by choice (#32).
describe.skipIf(!testUrl)('family history (D-118 §5)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const group = async () => (await ctx.pool.query<{ group_id: string }>('select group_id from membership where person_id = $1', [P().fahd])).rows[0]!.group_id;

  it('events in date order across calendars, each with its source; a person linked only if visible', async () => {
    const c = await verified(ctx, 'fahd'); const g = await group();
    const add = (b: Record<string, unknown>) => http().post(`/api/groups/${g}/events`).set('cookie', c).send(b);
    expect((await add({ title: 'رحيل', calendar: 'hijri_umq', year: 1300 })).body).toEqual({ error: 'source_required' });
    expect((await add({ title: 'رحيل', calendar: 'hijri_umq', year: 1900, source: 'رواية الكبار' })).body).toEqual({ error: 'date_invalid' }); // future
    await add({ title: 'بناء البيت الكبير', calendar: 'greg', year: 1950, source: 'وثيقة البلدية', approx: true });
    await add({ title: 'نزول الأحساء', calendar: 'hijri_umq', year: 1200, month: 3, source: 'كتاب مثالي ص ١٢', personId: P().founder });
    const list = (await http().get(`/api/groups/${g}/events`).set('cookie', c)).body;
    expect(list.map((e: { title: string }) => e.title)).toEqual(['نزول الأحساء', 'بناء البيت الكبير']); // 1200 هـ ≈ 1786 م
    expect(list[0]).toMatchObject({ person: { id: P().founder, name: 'إبراهيم' }, date: { calendar: 'hijri_umq', year: 1200, month: 3, approx: false }, mine: true, share: null });
    expect(list[1].date.approx).toBe(true);
    // A woman D-101 hides from him cannot be linked by him.
    const cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().post(`/api/groups/${g}/events`).set('cookie', cs).send({ title: 'حدث', calendar: 'greg', year: 2000, source: 'مصدر', personId: P().noura })).body).toEqual({ error: 'person_invalid' });
  });

  it('a correction keeps the previous version with its reason; removal by the author with a reason; others may not remove', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'); const g = await group();
    const { id } = (await http().post(`/api/groups/${g}/events`).set('cookie', cf).send({ title: 'نزول الأحساء', calendar: 'hijri_umq', year: 1200, source: 'رواية' })).body;
    expect((await http().put(`/api/groups/${g}/events/${id}`).set('cookie', cn).send({ title: 'نزول الأحساء', calendar: 'hijri_umq', year: 1210, source: 'كتاب مثالي' })).body).toEqual({ error: 'reason_required' });
    await http().put(`/api/groups/${g}/events/${id}`).set('cookie', cn).send({ title: 'نزول الأحساء', calendar: 'hijri_umq', year: 1210, source: 'كتاب مثالي', reason: 'التاريخ في الكتاب' });
    const v = (await http().get(`/api/groups/${g}/events/${id}/versions`).set('cookie', cf)).body;
    expect(v).toEqual([expect.objectContaining({ author: 'نورة', reason: 'التاريخ في الكتاب', before: expect.objectContaining({ year: 1200, source: 'رواية' }) })]);
    expect((await http().post(`/api/groups/${g}/events/${id}/remove`).set('cookie', cn).send({ reason: 'لا أراه' })).status).toBe(403);
    expect((await http().post(`/api/groups/${g}/events/${id}/remove`).set('cookie', cf).send({ reason: 'مكرر' })).body).toEqual({ ok: true });
    expect((await http().get(`/api/groups/${g}/events`).set('cookie', cf)).body).toEqual([]);
    expect((await ctx.pool.query('select removed_reason from family_event where id = $1', [id])).rows[0].removed_reason).toBe('مكرر'); // kept
  });

  it('shared in the timeline only when the author chooses, without a second copy; a removed event disappears from it', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'); const g = await group();
    await http().post(`/api/groups/${g}/events`).set('cookie', cf).send({ title: 'حدث غير منشور', calendar: 'greg', year: 1990, source: 'مصدر' });
    expect((await http().get('/api/timeline/shares').set('cookie', cn)).body).toEqual([]);
    const { id } = (await http().post(`/api/groups/${g}/events`).set('cookie', cf).send({ title: 'بناء المسجد', calendar: 'greg', year: 1980, source: 'لوحة التأسيس', share: 'verified' })).body;
    const cards = (await http().get('/api/timeline/shares').set('cookie', cn)).body;
    expect(cards).toEqual([expect.objectContaining({ sourceKind: 'family_event', title: 'من تاريخ عائلة الاصطناعي: بناء المسجد', body: 'سنة 1980 م' })]);
    await http().post(`/api/groups/${g}/events/${id}/remove`).set('cookie', cf).send({ reason: 'خطأ' });
    expect((await http().get('/api/timeline/shares').set('cookie', cn)).body).toEqual([]);
  });
});

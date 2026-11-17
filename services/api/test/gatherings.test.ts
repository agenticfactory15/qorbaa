import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionsService } from '../src/identity/sessions.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #30, D-118 §2: family gatherings, first version. Demo family: إبراهيم → سعد → خالد → سلمان; إبراهيم → عبدالله → فهد، نورة.
describe.skipIf(!testUrl)('family gatherings (#30)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const khalid = async () => `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
  const QS = [{ text: 'هل ترغب في لعب كرة القدم؟', options: ['نعم', 'لا'] }, { text: 'أي الأيام تناسبك؟', multi: true, options: ['الخميس', 'الجمعة', 'السبت'] }];
  const create = (c: string, b: Record<string, unknown>) => http().post('/api/gatherings').set('cookie', c).send({ title: 'مباراة الأقارب', kind: 'sport', questions: QS, ...b });

  it('targets by common grandfather, never reaches hidden cities, and only women organise women\'s gatherings', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman', 'خالد'), ck = await khalid();
    const opts = (await http().post('/api/gatherings/options').set('cookie', cf).send({})).body;
    expect(opts.grandfathers.map((g: { name: string }) => g.name)).toEqual(['عبدالله', 'إبراهيم']);
    // At his father عبدالله: his sister only; at إبراهيم: also خالد and سلمان.
    expect((await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { ancestorId: P().abdullah } })).body.reach).toBe(1);
    expect((await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { ancestorId: P().founder } })).body.reach).toBe(3);
    expect((await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { ancestorId: P().khalid } })).body).toEqual({ error: 'target_invalid' }); // not his grandfather
    expect((await create(cf, { target: { gender: 'f' } })).body).toEqual({ error: 'women_only_by_women' });
    expect((await create(cn, { target: { gender: 'f' } })).body).toEqual({ error: 'nobody_reached' }); // no other woman joined
    // City: سلمان shares Riyadh with everyone, خالد keeps it to himself.
    await http().put('/api/profile/city').set('cookie', cs).send({ city: 'الرياض', audience: 'verified' });
    await http().put('/api/profile/city').set('cookie', ck).send({ city: 'الرياض', audience: 'self' });
    const o = (await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { city: 'الرياض' } })).body;
    expect(o.cities).toEqual(['الرياض']);
    expect(o.reach).toBe(1); // سلمان only: a hidden city is never matched
    // Owner's note 20: age bands, only by a birth year the organiser may see. سلمان 1995 (الشباب) shows it, خالد 1960
    // (الأجداد) keeps his profile to himself, نورة has none.
    await http().put('/api/profile/birth').set('cookie', cs).send({ calendar: 'greg', year: 1995 });
    await http().put('/api/profile/birth').set('cookie', ck).send({ calendar: 'greg', year: 1960 });
    await ctx.pool.query(`insert into privacy_setting (person_id, profile_audience) values ($1, 'self') on conflict (person_id) do update set profile_audience = 'self'`, [P().khalid]);
    expect((await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { ages: ['youth'] } })).body.reach).toBe(1);
    expect((await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { ages: ['elders'] } })).body.reach).toBe(0);
    expect((await http().post('/api/gatherings/options').set('cookie', cf).send({ target: { ages: ['youth', 'middle', 'elders'] } })).body.reach).toBe(3); // all = no filter
  });

  it('a hidden organiser, answers counted never named, withdrawing, then date, update, done and an optional card', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman', 'خالد');
    const { id, reached } = (await create(cf, { hideOrganizer: true, target: { ancestorId: P().founder } })).body;
    expect(reached).toBe(3);
    const v = (await http().get(`/api/gatherings/${id}`).set('cookie', cs)).body;
    expect(v.organizer).toEqual({ name: 'أحد أقاربك', title: null });
    expect(JSON.stringify(v)).not.toContain('فهد');
    const inbox = (await http().get('/api/inbox').set('cookie', cs)).body;
    expect(inbox.items.find((i: { text: string }) => i.text.startsWith('لقاء عائلي'))).toBeTruthy();
    expect(JSON.stringify(inbox)).not.toContain('فهد');
    const q = v.questions;
    expect((await http().put(`/api/gatherings/${id}/answers`).set('cookie', cs).send({ answers: [{ questionId: q[0].id, choices: [0, 1] }] })).body).toEqual({ error: 'answer_invalid' }); // single choice
    await http().put(`/api/gatherings/${id}/answers`).set('cookie', cs).send({ answers: [{ questionId: q[0].id, choices: [0] }, { questionId: q[1].id, choices: [0, 2] }], help: true, nameToOrganizer: true });
    await http().put(`/api/gatherings/${id}/answers`).set('cookie', cn).send({ answers: [{ questionId: q[0].id, choices: [1] }], help: true });
    const org = (await http().get(`/api/gatherings/${id}`).set('cookie', cf)).body;
    expect(org.questions.map((x: { counts: number[] }) => x.counts)).toEqual([[1, 1], [1, 0, 1]]);
    expect(org).toMatchObject({ responses: 2, help: 2, helpers: ['سلمان'] }); // نورة did not choose to show her name
    expect((await http().get(`/api/gatherings/${id}`).set('cookie', cs)).body.helpers).toEqual([]); // names to the organiser only
    await http().delete(`/api/gatherings/${id}/answers`).set('cookie', cn);
    expect((await http().get(`/api/gatherings/${id}`).set('cookie', cf)).body.responses).toBe(1);
    expect((await http().post(`/api/gatherings/${id}/confirm`).set('cookie', cs).send({ date: '2099-01-01', place: 'ملعب' })).status).toBe(403);
    expect((await http().post(`/api/gatherings/${id}/done`).set('cookie', cf).send({})).body).toEqual({ error: 'not_confirmed' });
    const c = (await http().post(`/api/gatherings/${id}/confirm`).set('cookie', cf).send({ date: '2099-01-02', time: 'بعد العصر', place: 'ملعب الحي' })).body;
    expect(c).toMatchObject({ state: 'confirmed', when: { date: '2099-01-02', place: 'ملعب الحي' } });
    await http().put(`/api/gatherings/${id}/answers`).set('cookie', cs).send({ coming: 'yes' });
    expect((await http().get(`/api/gatherings/${id}`).set('cookie', cf)).body.coming).toEqual({ yes: 1, maybe: 0, no: 0 });
    await http().post(`/api/gatherings/${id}/done`).set('cookie', cf).send({ attended: 9, share: 'verified' });
    const cards = (await http().get('/api/timeline/shares').set('cookie', cn)).body;
    expect(cards).toEqual([expect.objectContaining({ sourceKind: 'gathering', title: 'أُقيم لقاء: مباراة الأقارب', body: 'اجتمع ٩ من الأقارب.' })]);
    expect(JSON.stringify(cards)).not.toContain('ملعب');
  });

  it('cancelling needs a reason; people outside the target see nothing; the summary counts, without names, from two', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman', 'خالد');
    const { id } = (await create(cf, { target: { ancestorId: P().abdullah } })).body; // his sister only
    expect((await http().get(`/api/gatherings/${id}`).set('cookie', cs)).status).toBe(404);
    expect((await http().get('/api/gatherings').set('cookie', cs)).body).toEqual([]);
    expect((await http().post(`/api/gatherings/${id}/cancel`).set('cookie', cf).send({})).body).toEqual({ error: 'reason_required' });
    expect((await http().post(`/api/gatherings/${id}/cancel`).set('cookie', cf).send({ reason: 'سفر' })).body.state).toBe('cancelled');
    expect((await http().put(`/api/gatherings/${id}/answers`).set('cookie', cn).send({ help: true })).body).toEqual({ error: 'closed' });
    for (let i = 0; i < 2; i++) {
      const g = (await create(cf, { target: { ancestorId: P().founder }, kind: 'coffee', title: `قهوة ${i + 1}` })).body.id;
      await http().post(`/api/gatherings/${g}/confirm`).set('cookie', cf).send({ date: '2099-02-01', place: 'استراحة' });
      await http().post(`/api/gatherings/${g}/done`).set('cookie', cf).send({});
    }
    const s = (await http().get('/api/gatherings/summary').set('cookie', cs)).body;
    expect(s.lately).toEqual({ total: 2, byKind: [{ kind: 'coffee', name: 'جلسة قهوة', n: 2 }] });
    expect(s.mine.map((x: { title: string }) => x.title).sort()).toEqual(['قهوة 1', 'قهوة 2']);
    expect((await http().get(`/api/gatherings/common/${P().khalid}`).set('cookie', cf)).body).toEqual({ ancestorId: P().founder, name: 'إبراهيم' });
  });
});

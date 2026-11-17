import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionsService } from '../src/identity/sessions.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-118 §6: «أقاربي في مدينة» counts only a city the relative shares with the viewer (audience, D-101, blocks), and
// gives a phone only as the policy allows. Demo family: إبراهيم → سعد → خالد → سلمان; إبراهيم → عبدالله → فهد، نورة.
describe.skipIf(!testUrl)('relatives by city (D-118 §6)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();

  it('shared cities only, women by D-101, the phone by its own audience, and a block hides him', async () => {
    const ck = `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman');
    await http().put('/api/profile/city').set('cookie', cf).send({ city: 'الرياض', audience: 'verified' });
    await http().put('/api/profile/phone').set('cookie', cf).send({ phone: '0501234567', audience: 'self' });
    await http().put('/api/profile/city').set('cookie', cs).send({ city: 'الأحساء', audience: 'self' }); // hidden from everyone
    await http().put('/api/profile/city').set('cookie', cn).send({ city: 'الرياض', audience: 'verified' }); // a woman: D-101 for men who are not her mahrams
    // خالد (cousin of فهد and of نورة): sees فهد in Riyadh, not نورة (D-101), not سلمان's hidden city; no phone (kept to himself).
    expect((await http().get('/api/relatives/cities').set('cookie', ck)).body).toEqual([{ name: 'الرياض', n: 1 }]);
    expect((await http().get('/api/relatives/city').query({ name: 'الرياض' }).set('cookie', ck)).body).toEqual([expect.objectContaining({ name: 'فهد', nasab: 'فهد بن عبدالله', phone: null, registered: true })]);
    expect((await http().get('/api/relatives/city').query({ name: 'الأحساء' }).set('cookie', ck)).body).toEqual([]);
    // Once he shares his phone, it comes with him; نورة (his sister) also sees him in Riyadh.
    await http().put('/api/profile/audience').set('cookie', cf).send({ field: 'phone', audience: 'verified' });
    expect((await http().get('/api/relatives/city').query({ name: 'الرياض' }).set('cookie', ck)).body).toEqual([expect.objectContaining({ name: 'فهد', phone: expect.stringContaining('501234567') })]);
    expect((await http().get('/api/relatives/city').query({ name: 'الرياض' }).set('cookie', cn)).body).toEqual([expect.objectContaining({ name: 'فهد', title: 'أخوك' })]);
    // A block either way removes him.
    const fahdId = ctx.demo.persons.fahd!;
    expect((await http().post('/api/blocks').set('cookie', ck).send({ personId: fahdId })).status).toBeLessThan(300);
    expect((await http().get('/api/relatives/cities').set('cookie', ck)).body).toEqual([]);
  });
});

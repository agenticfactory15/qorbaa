import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// Owner report 2026-12-19 («محاولات كثيرة» when joining): looking up public family and tribe names no longer uses the
// name-match limit, so typing a tribe name does not lock the join; the name match keeps its own limit (40 an hour per
// connection). Synthetic family «الاصطناعي» (D-057).
describe.skipIf(!testUrl)('join limits: lookups apart from the name match', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();

  it('many tribe and family lookups leave the name match open; the match still stops at its own limit', async () => {
    for (let i = 0; i < 45; i++) await http().get('/api/join/tribes').query({ q: 'بني' }).expect(200);
    for (let i = 0; i < 10; i++) await http().get('/api/join/families').query({ name: 'الاصطناعي' }).expect(200);
    const match = () => http().post('/api/join/match').send({ family: 'الاصطناعي', name: { given: 'زيد', father: 'عمرو' } });
    for (let i = 0; i < 40; i++) expect((await match()).status).toBe(200);
    const locked = await match();
    expect(locked.status).toBe(429);
    expect(locked.body).toEqual({ error: 'too_many' });
    // The lookups keep their own, wider allowance.
    await http().get('/api/join/tribes').query({ q: 'بني' }).expect(200);
  });
});

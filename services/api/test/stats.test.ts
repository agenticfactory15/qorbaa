import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PEOPLE_TTL_MS } from '../src/stats/stats.service';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// «في قُربى اليوم N فردًا»: a public count of every person row, cached for ten minutes, with no personal data.
describe.skipIf(!testUrl)('public people count', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  afterEach(() => { vi.restoreAllMocks(); });
  const http = () => ctx.http();
  const rows = async () => (await ctx.pool.query<{ n: number }>('select count(*)::int as n from person')).rows[0]!.n;

  it('is public (no sign-in) and returns only the number of people', async () => {
    const res = await http().get('/api/public/stats');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['people']);
    expect(res.body.people).toBe(await rows());
    expect(res.body.people).toBeGreaterThan(0);
  });

  it('is cached in memory for ten minutes, then counted again', async () => {
    const first = await http().get('/api/public/stats');
    const spy = vi.spyOn(ctx.pool, 'query');
    const again = await http().get('/api/public/stats');
    expect(again.body).toEqual(first.body);
    expect(spy.mock.calls.some(([sql]) => String(sql).includes('count(*)'))).toBe(false);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + PEOPLE_TTL_MS + 1000);
    await http().get('/api/public/stats');
    expect(spy.mock.calls.some(([sql]) => String(sql).includes('count(*)'))).toBe(true);
  });
});

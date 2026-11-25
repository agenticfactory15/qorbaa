import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner, 2026-11-25: adding a child never needs the father's name when the father is the man himself or the chosen husband.
describe.skipIf(!testUrl)('the father is known: no father name is required', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const P = () => ctx.demo.persons;

  it('a son of a man, with no names at all but his own', async () => {
    const c = await verified(ctx, 'fahd');
    const res = await ctx.http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'ريان' }, alive: true });
    expect(res.status).toBeLessThan(300);
    expect(res.body.error).toBeUndefined();
    expect((await ctx.app.get(KinshipService).engineFor(P().fahd!))!.children(P().fahd!)).toContain(res.body.personId);
  });

  it('a daughter of a wife whose husband is chosen', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = (await ctx.http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'wife', name: { given: 'منيرة' }, alive: true })).body.personId;
    const res = await ctx.http().post(`/api/persons/${wife}/relatives`).set('cookie', c).send({ relation: 'daughter', name: { given: 'لمى' }, alive: true, otherParent: P().fahd, options: { match: 'search', shareFather: true, ancestors: [] } });
    expect(res.status).toBeLessThan(300);
    expect(res.body.error).toBeUndefined();
    expect((await ctx.app.get(KinshipService).engineFor(P().fahd!))!.children(P().fahd!)).toContain(res.body.personId);
  });
});

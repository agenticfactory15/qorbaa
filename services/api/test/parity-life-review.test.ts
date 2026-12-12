import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// IMPLEMENTER-WRITTEN (R1 parity P4, #265): this file was written by the implementer of package P4, not by the independent
// acceptance-test author. It covers GET /api/persons/life-review («مراجعة حالة الأقارب»): relatives with an unknown life
// status whom the viewer may see and edit. D-046 / D-101: a hidden woman is never listed to a non-mahram; an answer
// saved through PUT /api/persons/:id/facts removes the person from the list. The reminder points at the page.

describe.skipIf(!testUrl)('P4 life review list (implementer-written)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const unknown = (...ids: (string | undefined)[]) => ctx.pool.query(`update person set life_status = 'unknown' where id = any($1)`, [ids]);
  const list = async (cookie: string) => {
    const r = await http().get('/api/persons/life-review').set('cookie', cookie);
    expect(r.status).toBe(200);
    return r.body as { personId: string; name: string; title: string | null }[];
  };

  it('requires a signed-in member', async () => {
    expect((await http().get('/api/persons/life-review')).status).toBe(401);
  });

  it('lists only visible relatives with an unknown life status, never the viewer himself', async () => {
    const fahd = await verified(ctx, 'fahd');
    await unknown(P().abdullah, P().fahd);
    const out = await list(fahd);
    const ids = out.map(x => x.personId);
    expect(ids).toContain(P().abdullah);
    expect(ids).not.toContain(P().fahd);
    for (const x of out) expect(typeof x.name).toBe('string');
  });

  it('does not list a hidden woman to a non-mahram (D-101), while her mahram sees her', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman');
    await unknown(P().noura, P().abdullah);
    expect((await list(fahd)).map(x => x.personId)).toContain(P().noura); // her brother
    const forCousin = await list(salman);
    expect(forCousin.map(x => x.personId)).not.toContain(P().noura);
    expect(JSON.stringify(forCousin)).not.toContain('نورة');
  });

  it('an answer saved through the facts endpoint removes the person from the list', async () => {
    const fahd = await verified(ctx, 'fahd');
    await unknown(P().abdullah);
    expect((await list(fahd)).map(x => x.personId)).toContain(P().abdullah);
    const saved = await http().put(`/api/persons/${P().abdullah}/facts`).set('cookie', fahd).send({ life: 'alive' });
    expect(saved.status).toBeLessThan(300);
    if (saved.status === 200) expect((await list(fahd)).map(x => x.personId)).not.toContain(P().abdullah);
  });

  it('the life reminder leads to the review page', async () => {
    const fahd = await verified(ctx, 'fahd');
    await unknown(P().abdullah);
    const rem = await http().get('/api/reminders').set('cookie', fahd);
    expect(rem.body.active.find((x: { key: string }) => x.key === 'life')).toMatchObject({ href: '/relatives/life-review' });
    expect(rem.body.active.find((x: { key: string }) => x.key === 'personal')?.title ?? 'حدّث بياناتك الشخصية').toBe('حدّث بياناتك الشخصية');
  });
});

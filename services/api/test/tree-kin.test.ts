import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #83: «أقاربه» on a person's page, from Qorbaa's links; D-101 applied. Synthetic family from seed-demo (D-057):
// إبراهيم → سعد → خالد → سلمان ; إبراهيم → عبدالله → فهد، نورة.
describe.skipIf(!testUrl)('a person\'s relatives', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const names = (g: { list: { name: string }[] }) => g.list.map(x => x.name);

  it('brothers and sisters, paternal and maternal uncles and aunts, each once; names masked by D-154 where appropriate', async () => {
    const cf = await verified(ctx, 'fahd');
    // His mother, her brother and sister (added in the app): أخوال وخالات.
    const mom = (await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', cf).send({ relation: 'mother', name: { given: 'هيا', family: 'المثال' }, alive: true })).body.personId;
    await http().post(`/api/persons/${mom}/relatives`).set('cookie', cf).send({ relation: 'father', name: { given: 'سالم' }, alive: false }); // her father first
    await http().post(`/api/persons/${mom}/relatives`).set('cookie', cf).send({ relation: 'brother', name: { given: 'ناصر' }, alive: true });
    await http().post(`/api/persons/${mom}/relatives`).set('cookie', cf).send({ relation: 'sister', name: { given: 'منى' }, alive: true });
    // A half brother through the father.
    await http().post(`/api/persons/${P().abdullah}/relatives`).set('cookie', cf).send({ relation: 'son', name: { given: 'بدر' }, alive: true, options: { sameNameOk: true } });
    const k = (await http().get(`/api/tree/kin/${P().fahd}`).set('cookie', cf)).body;
    expect(names(k.sisters)).toEqual(['نورة']);
    expect(k.brothers.list).toEqual([expect.objectContaining({ name: 'بدر' })]);
    expect(names(k.paternalUncles)).toEqual(['سعد']);
    expect(k.paternalAunts.count).toBe(0);
    expect(names(k.maternalUncles)).toEqual(['ناصر']);
    expect(names(k.maternalAunts)).toEqual(['منى']);
    // سلمان sees her tree record with the substitute name.
    const cs = await verified(ctx, 'salman', 'خالد');
    const k2 = (await http().get(`/api/tree/kin/${P().fahd}`).set('cookie', cs)).body;
    expect(k2.sisters).toMatchObject({ count: 1, hidden: 0, list: [expect.objectContaining({ id: P().noura, name: 'كريمة', veiled: true })] });
    expect(JSON.stringify(k2)).not.toMatch(/نورة|هيا|منى/);
    expect((await http().get(`/api/tree/kin/00000000-0000-0000-0000-000000000000`).set('cookie', cf)).status).toBe(404);
  });
});

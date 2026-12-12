import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #260 REC-06 (found in the real-browser walk): a family stored as «عائلة …» got an invite text reading «عائلة عائلة …».
describe.skipIf(!testUrl)('recovery #260: family invite text', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('names the family once, whether or not its stored name starts with «عائلة»', async () => {
    const c = await verified(ctx, 'fahd');
    const plain = await ctx.http().post('/api/family/share').set('cookie', c).send({ slug: 'ExampleFamily' }).expect(200);
    expect(plain.body.text).toContain('إلى عائلة الاصطناعي في قُربى');
    await ctx.pool.query(`update kin_group set name = 'عائلة الاصطناعي'
      where id = (select group_id from membership where person_id = $1 and basis = 'lineage')`, [ctx.demo.persons.fahd]);
    const prefixed = await ctx.http().get('/api/family/share').set('cookie', c).expect(200);
    expect(prefixed.body.invite.text).toContain('إلى عائلة الاصطناعي في قُربى');
    expect(prefixed.body.invite.text).not.toContain('عائلة عائلة');
  });
});

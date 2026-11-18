import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Profile photo (D-087, D-046, D-050).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a7a10000000049454e44ae426082', 'hex');
describe.skipIf(!testUrl)('profile photo', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const up = (c: string, b: Buffer, type = 'image/png') => http().put('/api/profile/photo').set('cookie', c).set('content-type', type).send(b);

  it('a woman’s photo is never blurred; by default (D-147) only her mahrams and the women see it; her own audience decides', async () => {
    const cn = await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    expect((await up(cn, Buffer.from('not an image'), 'image/png')).body).toEqual({ error: 'photo_invalid' });
    expect((await up(cn, PNG)).status).toBe(200);
    expect((await http().get(`/api/persons/${P().noura}/photo`).set('cookie', cs)).status).toBe(404); // not her mahram
    expect((await http().get(`/api/persons/${P().noura}/photo`).set('cookie', cf)).status).toBe(200); // her brother
    await http().put('/api/privacy').set('cookie', cn).send({ field: 'media', audience: 'verified' });
    const r = await http().get(`/api/persons/${P().noura}/photo`).set('cookie', cs);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(r.body as Buffer, PNG)).toBe(0);
    await http().put('/api/privacy').set('cookie', cn).send({ field: 'media', audience: 'close' });
    expect((await http().get(`/api/persons/${P().noura}/photo`).set('cookie', cs)).status).toBe(404); // degree 5: not close
    expect((await http().get(`/api/persons/${P().noura}/photo`).set('cookie', cf)).status).toBe(200);
    await http().post('/api/blocks').set('cookie', cn).send({ personId: P().fahd });
    expect((await http().get(`/api/persons/${P().noura}/photo`).set('cookie', cf)).status).toBe(404);
  });

  it('too large is refused; delete removes it', async () => {
    const cf = await verified(ctx, 'fahd');
    expect((await up(cf, Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))).status).toBe(413);
    await up(cf, PNG);
    await http().delete('/api/profile/photo').set('cookie', cf);
    expect((await http().get(`/api/persons/${P().fahd}/photo`).set('cookie', cf)).status).toBe(404);
  });
});

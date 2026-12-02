import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #154 §3 «لدي صورة للشجرة»: a photo sent to the platform's team, followed by its sender. Synthetic data (D-057).
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
describe.skipIf(!testUrl)('tree photo help', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const send = (c: string, b: Buffer, note = 'شجرة جدي') => http().post(`/api/help/tree-photo?note=${encodeURIComponent(note)}`).set('cookie', c).set('content-type', 'application/octet-stream').send(b);

  it('accepts only a real image; only its sender and the stepped-up admin read it; closing deletes it and tells the sender', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    expect((await send(cf, Buffer.from('not an image at all'))).body).toEqual({ error: 'photo_invalid' });
    const { id } = (await send(cf, PNG)).body;
    expect((await http().get('/api/help/tree-photo').set('cookie', cf)).body[0]).toMatchObject({ id, state: 'open', note: 'شجرة جدي', image: true });
    expect((await http().get(`/api/help/tree-photo/${id}/image`).set('cookie', cf)).headers['content-type']).toBe('image/png');
    expect((await http().get(`/api/help/tree-photo/${id}/image`).set('cookie', cn)).status).toBe(404); // another member never
    expect((await http().get('/api/admin/tree-photo').set('cookie', cn)).status).toBe(403);
    // the platform admin, after step-up
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ((select account_id from person where id = $1), 'super_admin', 'global')`, [P().noura]);
    await http().post('/api/auth/password').set('cookie', cn).send({ email: 'n@example.test', password: 'admin password' });
    expect((await http().get('/api/admin/tree-photo').set('cookie', cn)).status).toBe(403); // no step-up yet
    await http().post('/api/admin/step-up').set('cookie', cn).send({ password: 'admin password' });
    expect((await http().get('/api/admin/tree-photo').set('cookie', cn)).body).toHaveLength(1);
    expect((await http().get(`/api/admin/tree-photo/${id}/image`).set('cookie', cn)).status).toBe(200);
    expect((await http().post(`/api/admin/tree-photo/${id}`).set('cookie', cn).send({ state: 'done', answer: 'أُدخلت الشجرة.' })).body).toEqual({ state: 'done' });
    expect((await http().get('/api/help/tree-photo').set('cookie', cf)).body[0]).toMatchObject({ state: 'done', answer: 'أُدخلت الشجرة.', image: false });
    expect((await ctx.pool.query(`select 1 from inbox_item where kind = 'tree_photo'`)).rowCount).toBe(1);
    // withdrawing an open one deletes its image
    const two = (await send(cf, PNG)).body.id;
    expect((await http().post(`/api/help/tree-photo/${two}/withdraw`).set('cookie', cf)).body).toEqual({ state: 'withdrawn' });
    expect((await ctx.pool.query('select bytes from tree_photo_help where id = $1', [two])).rows[0].bytes).toBeNull();
  });
});

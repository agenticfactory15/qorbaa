import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-101 (owner): a woman's name and place in the tree are seen by default only by her mahrams and the women of the
// family. Demo: نورة بنت عبدالله; فهد is her brother (mahram); سلمان بن خالد بن سعد is her father's cousin's grandson.
describe.skipIf(!testUrl)('women are seen by their mahrams and the women by default (D-101)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const kids = async (c: string, of: string) => (await http().get(`/api/tree/focus/${of}`).set('cookie', c)).body.children.map((k: { name: string }) => k.name);

  it('her brother sees her; a man who is not her mahram finds no trace of her', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    expect(await kids(cf, P().abdullah!)).toEqual(['فهد', 'نورة']);
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد']);
    expect((await http().get(`/api/tree/focus/${P().noura}`).set('cookie', cs)).status).toBe(404);
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', cs)).body).toEqual([]);
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', cf)).body.map((h: { name: string }) => h.name)).toEqual(['نورة']);
    expect((await http().get(`/api/persons/${P().noura}/profile`).set('cookie', cs)).status).toBe(404);
    expect((await http().get(`/api/persons/${P().noura}/lineage-card`).set('cookie', cs)).status).toBe(404);
    expect((await http().get(`/api/persons/${P().noura}/lineage-card`).set('cookie', cf)).status).toBe(200);
    expect((await http().get('/api/persons/invitable').set('cookie', cs)).body.map((x: { name: string }) => x.name)).not.toContain('نورة');
    expect((await http().post(`/api/persons/${P().noura}/invite`).set('cookie', cs)).status).toBe(404);
    const branch = (await http().get(`/api/tree/branch/${P().fahd}`).set('cookie', cs)).body.nodes.map((n: { name: string }) => n.name);
    expect(branch).toContain('فهد');
    expect(branch).not.toContain('نورة');
  });

  it('she may widen it after she joins; men cannot use the setting', async () => {
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().get('/api/privacy').set('cookie', cn)).body.presence).toBe('mahrams_women');
    expect((await http().get('/api/privacy').set('cookie', cs)).body.presence).toBeNull();
    expect((await http().put('/api/privacy/presence').set('cookie', cs).send({ audience: 'verified' })).body).toEqual({ error: 'women_only' });
    expect((await http().put('/api/privacy/presence').set('cookie', cn).send({ audience: 'self' })).body).toEqual({ error: 'audience_invalid' });
    expect((await http().put('/api/privacy/presence').set('cookie', cn).send({ audience: 'verified' })).body.presence).toBe('verified');
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'نورة']);
  });
});

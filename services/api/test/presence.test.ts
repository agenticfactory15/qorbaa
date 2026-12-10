import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// D-154: the name is private while the tree record remains visible. Synthetic family: فهد is نورة’s brother.
describe.skipIf(!testUrl)('women are seen by their mahrams and the women by default (D-101)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const kids = async (c: string, of: string) => (await http().get(`/api/tree/focus/${of}`).set('cookie', c)).body.children.map((k: { name: string }) => k.name);

  it('her brother sees her name and other viewers see her tree record as «كريمة»', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    expect(await kids(cf, P().abdullah!)).toEqual(['فهد', 'نورة']);
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'كريمة']);
    const focus = await http().get(`/api/tree/focus/${P().noura}`).set('cookie', cs);
    expect(focus.status).toBe(200);
    expect(focus.body.person).toMatchObject({ id: P().noura, name: 'كريمة', veiled: true, gender: 'f', alive: true, family: 'الاصطناعي', nasab: [expect.objectContaining({ name: 'كريمة' }), expect.objectContaining({ name: 'عبدالله' }), expect.objectContaining({ name: 'إبراهيم' })] });
    expect(focus.body.fatherId).toBe(P().abdullah);
    expect(JSON.stringify(focus.body)).not.toContain('نورة');
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', cs)).body).toEqual([]);
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', cf)).body.map((h: { name: string }) => h.name)).toEqual(['نورة']);
    expect((await http().get(`/api/persons/${P().noura}/profile`).set('cookie', cs)).status).toBe(404);
    expect((await http().get(`/api/persons/${P().noura}/lineage-card`).set('cookie', cs)).status).toBe(404);
    expect((await http().get(`/api/persons/${P().noura}/lineage-card`).set('cookie', cf)).status).toBe(200);
    expect((await http().get('/api/persons/invitable').set('cookie', cs)).body.map((x: { name: string }) => x.name)).not.toContain('نورة');
    expect((await http().post(`/api/persons/${P().noura}/invite`).set('cookie', cs)).status).toBe(404);
    const branch = (await http().get(`/api/tree/branch/${P().fahd}`).set('cookie', cs)).body.nodes.map((n: { name: string }) => n.name);
    expect(branch).toContain('فهد');
    expect(branch).toContain('كريمة');
    expect(branch).not.toContain('نورة');
  });

  // Owner, 2026-11-25: a deceased woman's name is shown to every verified relative; the living keep D-101.
  it('a deceased woman’s name is shown to all verified relatives instead of «كريمة»; a living one stays under her setting', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'كريمة']); // alive: as before
    await ctx.pool.query(`update person set life_status = 'deceased' where id = $1`, [P().noura]);
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'نورة']);
    const focus = (await http().get(`/api/tree/focus/${P().noura}`).set('cookie', cs)).body;
    expect(focus.person).toMatchObject({ name: 'نورة', alive: false });
    expect(focus.person.veiled).toBeFalsy();
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', cs)).body.map((h: { name: string }) => h.name)).toEqual(['نورة']);
    expect((await http().get(`/api/tree/branch/${P().fahd}`).set('cookie', cs)).body.nodes.map((n: { name: string }) => n.name)).toContain('نورة');
    expect((await http().get(`/api/persons/${P().noura}/lineage-card`).set('cookie', cs)).status).toBe(200);
    // Marked alive again: hidden again.
    await ctx.pool.query(`update person set life_status = 'alive' where id = $1`, [P().noura]);
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'كريمة']);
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

  it('an explicitly close audience masks the name for distant relatives of both genders', async () => {
    const cn = await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    const added = await addRelative(http(), cs, `/api/persons/${P().khalid}/relatives`, { relation: 'daughter', name: { given: 'أمل' }, alive: true });
    expect(added.status).toBe(200);
    P().distant = added.body.personId;
    const distantWoman = await verified(ctx, 'distant', 'خالد');
    expect(await kids(distantWoman, P().abdullah!)).toEqual(['فهد', 'نورة']);
    expect((await http().put('/api/privacy/presence').set('cookie', cn).send({ audience: 'close' })).body.presence).toBe('close');
    expect(await kids(cf, P().abdullah!)).toEqual(['فهد', 'نورة']);
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'كريمة']);
    expect(await kids(distantWoman, P().abdullah!)).toEqual(['فهد', 'كريمة']);
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', distantWoman)).body).toEqual([]);
  });

  it('personal settings remain private and a legacy public kunya does not replace «كريمة»', async () => {
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    const priv = (await http().get('/api/privacy').set('cookie', cn)).body;
    expect(priv.audiences).toEqual({ profile: 'mahrams_women', media: 'mahrams_women', messaging: 'mahrams_women', phone: 'mahrams_women', city: 'mahrams_women' });
    expect((await http().get('/api/privacy').set('cookie', cs)).body).toMatchObject({ audiences: { profile: 'verified', city: 'verified' }, kunya: null });
    expect(priv.kunya).toEqual({ value: null, public: false });
    expect((await http().put('/api/privacy/kunya').set('cookie', cn).send({ public: true })).body).toEqual({ error: 'kunya_missing' });
    expect((await http().put('/api/privacy/kunya').set('cookie', cs).send({ public: true, value: 'أبو خالد' })).body).toEqual({ error: 'women_only' });
    expect((await http().put('/api/privacy/kunya').set('cookie', cn).send({ public: true, value: 'أم سعد' })).body.kunya).toEqual({ value: 'أم سعد', public: true });
    // D-154 uses the same label even for an account with the previous kunya preference.
    const f = (await http().get(`/api/tree/focus/${P().abdullah}`).set('cookie', cs)).body;
    expect(f.children.map((k: { name: string }) => k.name)).toEqual(['فهد', 'كريمة']);
    expect(f.children.find((k: { name: string }) => k.name === 'كريمة').veiled).toBe(true);
    expect(JSON.stringify(f)).not.toMatch(/نورة|أم سعد/);
    expect((await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', cs)).body).toEqual([]);
    expect((await http().get(`/api/persons/${P().noura}/profile`).set('cookie', cs)).status).toBe(404);
    // The name audience decides whether viewers see the name or the substitute.
    expect(await kids(await verified(ctx, 'fahd'), P().abdullah!)).toEqual(['فهد', 'نورة']);
    await http().put('/api/privacy/kunya').set('cookie', cn).send({ public: false });
    expect(await kids(cs, P().abdullah!)).toEqual(['فهد', 'كريمة']);
  });
});

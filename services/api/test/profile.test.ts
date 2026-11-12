import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Profile completion after verification (FR-007, UX-SPEC §8.1 step 4, D-046, D-059, D-060, D-063, D-064).
describe.skipIf(!testUrl)('profile completion (FR-007)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();

  it('needs a session', async () => {
    expect((await http().get('/api/profile')).status).toBe(401);
  });

  it('starts empty with default audiences and a private 0 % indicator; men are never offered «المحارم والنساء فقط»', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().get('/api/profile').set('cookie', c);
    expect(r.body).toEqual({
      gender: 'm', givenName: 'فهد', birth: null, city: null, phone: null,
      audiences: { phone: 'verified', city: 'verified' }, audienceOptions: ['verified', 'close', 'self'],
      mother: null, spouses: [], milkMothers: [], maternalUncles: [],
      completion: { percent: 0, done: [], missing: ['birth', 'city', 'phone', 'mother'], relatives: { joined: 0, total: 2 } },
    });
    expect((await http().put('/api/profile/audience').set('cookie', c).send({ field: 'phone', audience: 'mahrams_women' })).body).toEqual({ error: 'audience_invalid' });
  });

  it('women are offered «المحارم والنساء فقط» and can choose it', async () => {
    const c = await verified(ctx, 'noura');
    const r = await http().put('/api/profile/phone').set('cookie', c).send({ phone: '٠٥٥١٢٣٤٥٦٧', audience: 'mahrams_women' });
    expect(r.status).toBe(200);
    expect(r.body.audienceOptions).toEqual(['verified', 'close', 'mahrams_women', 'self']);
    expect(r.body.phone).toBe('+966551234567');
    expect(r.body.audiences.phone).toBe('mahrams_women');
  });

  it('saves birth year (هـ or م), city and phone, validates them, and logs each change without the value', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'hijri_umq', year: 1500 })).body).toEqual({ error: 'year_invalid' });
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'greg', year: 2099 })).body).toEqual({ error: 'year_invalid' });
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'x', year: 1400 })).body).toEqual({ error: 'calendar_invalid' });
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'hijri_umq', year: 1410 })).body.birth).toEqual({ calendar: 'hijri_umq', year: 1410 });
    expect((await http().put('/api/profile/phone').set('cookie', c).send({ phone: '123' })).body).toEqual({ error: 'phone_invalid' });
    expect((await http().put('/api/profile/city').set('cookie', c).send({ city: '  ' })).body).toEqual({ error: 'city_invalid' });
    const r = await http().put('/api/profile/city').set('cookie', c).send({ city: ' الرياض ', audience: 'close' });
    expect(r.body.city).toBe('الرياض');
    expect(r.body.audiences).toEqual({ phone: 'verified', city: 'close' });
    const p = await http().put('/api/profile/phone').set('cookie', c).send({ phone: '+971 50 123 4567' });
    expect(p.body.phone).toBe('+971501234567');
    expect(p.body.completion).toEqual({ percent: 38, done: ['birth', 'city', 'phone'], missing: ['mother'], relatives: { joined: 0, total: 2 } }); // (75 % + 0 of 2 joined) / 2
    const log = await ctx.pool.query(`select kind, payload_json::text as p from change_set order by created_at`);
    expect(log.rows.map(x => x.kind)).toEqual(['profile.birth', 'profile.city', 'profile.phone']);
    expect(log.rows.map(x => x.p).join()).not.toMatch(/الرياض|971501234567/);
  });

  it('adds his mother (separate name fields) and wife as new persons; a second mother is refused', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: '' } })).body).toEqual({ error: 'name_invalid' });
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'هيا1' } })).body).toEqual({ error: 'name_invalid' });
    const m = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false });
    expect(m.body.mother).toEqual({ given: 'هيا', alive: false, confirmed: true });
    expect(m.body.completion.percent).toBe(13); // own 1 of 4, relatives 0 of 2
    const n = await ctx.pool.query(`select pn.family, pn.ancestor_names, p.gender from person_name pn join person p on p.id = pn.person_id where pn.given = 'هيا'`);
    expect(n.rows).toEqual([{ family: 'المثالي', ancestor_names: ['محمد'], gender: 'f' }]);
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'سارة' } })).status).toBe(409);
    const w = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'spouse', name: { given: 'ريم' }, alive: true });
    expect(w.body.spouses).toEqual([{ given: 'ريم', alive: true, confirmed: true }]);
    const g = await ctx.pool.query(`select p.gender from person p join person_name pn on pn.person_id = p.id where pn.given = 'ريم'`);
    expect(g.rows[0].gender).toBe('f');
  });

  it('a milk mother stays unconfirmed until she confirms (D-031, FR-014)', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'milk_mother', name: { given: 'لطيفة' } });
    expect(r.body.milkMothers).toEqual([{ given: 'لطيفة', alive: null, confirmed: false }]);
    expect((await ctx.pool.query('select conditions_state from nursing')).rows).toEqual([{ conditions_state: 'unknown' }]);
  });

  it('if his mother is deceased he can add a maternal uncle; her father is created once from her stored father name (D-064)', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'maternal_uncle', name: { given: 'ناصر' } })).body).toEqual({ error: 'mother_missing' });
    await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false });
    await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'maternal_uncle', name: { given: 'ناصر' }, alive: true });
    const r = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'maternal_uncle', name: { given: 'سالم' } });
    expect(r.body.maternalUncles.map((u: { given: string }) => u.given).sort()).toEqual(['سالم', 'ناصر']);
    const gf = await ctx.pool.query(`select pn.given, pn.family from person_name pn where pn.given = 'محمد'`);
    expect(gf.rows).toEqual([{ given: 'محمد', family: 'المثالي' }]); // created once, family taken from her
  });

  it('the indicator counts living relatives of the 1st–3rd degree when they join (D-063), and only he sees it', async () => {
    const c = await verified(ctx, 'fahd');
    await verified(ctx, 'noura'); // his sister joins
    const r = await http().get('/api/profile').set('cookie', c);
    expect(r.body.completion.relatives).toEqual({ joined: 1, total: 2 }); // father عبدالله and sister نورة; the deceased are not counted
    expect(r.body.completion.percent).toBe(25);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Kinship, type Edge, type Gender } from '@qurba/kinship';
import { allowed, type Audience, type Field, type Subject } from '../src/policy/policy.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Policy matrix (TESTING.md §5, D-046, D-047, D-050, D-059, D-060, FR-076): data type × audience × relation × block.
// An invented family: owner هيا (woman, registered). Her brother فهد, her father عبدالله, her cousin خالد (degree 4),
// his son سلمان (degree 5), her sister-in-law ريم (فهد's wife: a woman), her husband's brother ماجد (not mahram),
// an unconfirmed "son" وليد, and غريب in another family.
const persons: [string, Gender][] = [
  ['ibr', 'm'], ['abd', 'm'], ['saad', 'm'], ['haya', 'f'], ['fahd', 'm'], ['reem', 'f'], ['khalid', 'm'], ['salman', 'm'],
  ['husband', 'm'], ['hfather', 'm'], ['majed', 'm'], ['walid', 'm'], ['stranger', 'm'],
];
const P = (from: string, to: string, status: Edge['status'] = 'confirmed'): Edge => ({ kind: 'P', from, to, status });
const edges: Edge[] = [
  P('ibr', 'abd'), P('ibr', 'saad'), P('abd', 'haya'), P('abd', 'fahd'), P('saad', 'khalid'), P('khalid', 'salman'),
  { kind: 'S', from: 'fahd', to: 'reem', status: 'confirmed' }, { kind: 'S', from: 'husband', to: 'haya', status: 'confirmed' },
  P('hfather', 'husband'), P('hfather', 'majed'), P('haya', 'walid', 'unconfirmed'),
];
const kin = new Kinship(persons, edges);
const owner = (a: Audience, accountId: string | null = 'acc-haya', gender: Gender = 'f'): Subject =>
  ({ personId: 'haya', accountId, gender, audiences: { profile: a, media: a, messaging: a, phone: a, city: a } });
const g = (id: string): Gender => persons.find(p => p[0] === id)![1];
const see = (viewer: string, a: Audience, field: Field = 'phone', blocked = false, o = owner(a)) => allowed(kin, viewer, g(viewer), o, field, blocked);

describe('policy matrix (pure rule)', () => {
  const viewers = ['haya', 'fahd', 'abd', 'reem', 'khalid', 'salman', 'husband', 'hfather', 'majed', 'walid', 'stranger'];
  const expected: Record<Audience, string[]> = {
    verified: ['haya', 'fahd', 'abd', 'reem', 'khalid', 'salman', 'husband', 'hfather', 'majed'],
    close: ['haya', 'fahd', 'abd', 'khalid', 'husband', 'hfather'], // degree ≤ 4, spouse, spouse's parent (D-047)
    mahrams_women: ['haya', 'fahd', 'abd', 'reem', 'husband', 'hfather'], // brother, father, a woman, husband, husband's father (M1); not cousins or the husband's brother
    self: ['haya'],
  };
  for (const a of Object.keys(expected) as Audience[]) {
    it(`audience ${a}`, () => {
      for (const f of ['profile', 'phone', 'city', 'media', 'messaging'] as Field[]) {
        expect(viewers.filter(v => see(v, a, f)), `${a}/${f}`).toEqual(expected[a]);
      }
    });
  }

  it('lineage is visible to every verified relative whatever the audience, even when blocked; never to strangers or through unconfirmed links', () => {
    for (const a of ['self', 'close', 'mahrams_women'] as Audience[]) {
      expect(viewers.filter(v => see(v, a, 'lineage', true))).toEqual(expected.verified);
    }
  });

  it('a block hides every personal field in both directions', () => {
    for (const f of ['profile', 'phone', 'city', 'media', 'messaging'] as Field[]) expect(see('fahd', 'verified', f, true)).toBe(false);
  });

  it('unregistered persons show lineage only (D-050)', () => {
    const o = owner('verified', null);
    expect(see('fahd', 'verified', 'phone', false, o)).toBe(false);
    expect(see('fahd', 'verified', 'lineage', false, o)).toBe(true);
  });

  it('«المحارم والنساء فقط» is never honoured for a man (D-060)', () => {
    const o: Subject = { ...owner('mahrams_women'), personId: 'fahd', accountId: 'acc-fahd', gender: 'm' };
    expect(allowed(kin, 'haya', 'f', o, 'phone', false)).toBe(false);
  });
});

describe.skipIf(!testUrl)('privacy through the API', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const D = () => ctx.demo.persons;

  it('a relative sees phone and city by default (D-059); «أنا فقط» hides them; lineage stays', async () => {
    const cn = await verified(ctx, 'noura');
    await http().put('/api/profile/phone').set('cookie', cn).send({ phone: '0551234567' });
    await http().put('/api/profile/city').set('cookie', cn).send({ city: 'الرياض' });
    const cf = await verified(ctx, 'fahd');
    expect((await http().get(`/api/persons/${D().noura}/profile`).set('cookie', cf)).body).toMatchObject({ name: 'نورة', phone: '+966551234567', city: 'الرياض' });
    await http().put('/api/privacy').set('cookie', cn).send({ field: 'phone', audience: 'self' });
    const r = (await http().get(`/api/persons/${D().noura}/profile`).set('cookie', cf)).body;
    expect(r).toMatchObject({ name: 'نورة', phone: null, city: 'الرياض' });
    expect((await http().get(`/api/tree/focus/${D().noura}`).set('cookie', cf)).body.person.name).toBe('نورة');
  });

  it('settings: D-147 a woman\'s fields default to her mahrams and the women; mahrams_women offered to women only; reach counts per option', async () => {
    const cn = await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    const n = (await http().get('/api/privacy').set('cookie', cn)).body;
    const f = (await http().get('/api/privacy').set('cookie', cf)).body;
    expect(f.audiences).toEqual({ profile: 'verified', media: 'verified', messaging: 'verified', phone: 'verified', city: 'verified' });
    expect(n.audiences).toEqual({ profile: 'mahrams_women', media: 'mahrams_women', messaging: 'mahrams_women', phone: 'mahrams_women', city: 'mahrams_women' });
    expect(n.options).toEqual(['verified', 'close', 'mahrams_women', 'self']);
    expect(f.options).toEqual(['verified', 'close', 'self']);
    expect((await http().put('/api/privacy').set('cookie', cf).send({ field: 'phone', audience: 'mahrams_women' })).body).toEqual({ error: 'audience_invalid' });
    // registered relatives of نورة: فهد (brother) and خالد (the inviter, cousin)
    expect(n.reach).toEqual({ verified: 2, close: 2, mahrams_women: 1, self: 0 });
  });

  it('silent block: the blocked person sees no personal data, is never told, lineage stays; unblock restores', async () => {
    const cn = await verified(ctx, 'noura');
    await http().put('/api/profile/phone').set('cookie', cn).send({ phone: '0551234567' });
    const cf = await verified(ctx, 'fahd');
    await http().put('/api/profile/city').set('cookie', cf).send({ city: 'جدة' });
    expect((await http().post('/api/blocks').set('cookie', cn).send({ personId: D().fahd })).body).toEqual({ blocked: true });
    expect((await http().get(`/api/persons/${D().noura}/profile`).set('cookie', cf)).body).toMatchObject({ phone: null, blockedByMe: false });
    expect((await http().get(`/api/persons/${D().fahd}/profile`).set('cookie', cn)).body).toMatchObject({ city: null, blockedByMe: true }); // both directions
    expect((await http().get(`/api/tree/focus/${D().noura}`).set('cookie', cf)).status).toBe(200);
    expect((await http().get('/api/privacy').set('cookie', cn)).body.blocked).toEqual([{ personId: D().fahd, name: 'فهد' }]);
    await http().delete(`/api/blocks/${D().fahd}`).set('cookie', cn);
    expect((await http().get(`/api/persons/${D().noura}/profile`).set('cookie', cf)).body.phone).toBe('+966551234567');
    expect((await ctx.pool.query('select action from block_audit order by id')).rows.map(r => r.action)).toEqual(['block', 'unblock']);
    expect((await http().post('/api/blocks').set('cookie', cn).send({ personId: D().abdullah })).body).toEqual({ error: 'cannot_block' }); // unregistered
  });

  it('contact taps are counted in aggregate only (D-081)', async () => {
    const cf = await verified(ctx, 'fahd');
    expect((await http().post('/api/metrics/tap').set('cookie', cf).send({ kind: 'call' })).status).toBe(204);
    await http().post('/api/metrics/tap').set('cookie', cf).send({ kind: 'call' });
    const r = await ctx.pool.query('select * from metric_daily');
    expect(r.rows.map(x => [x.key, Number(x.count)])).toEqual([['tap_call', 2]]);
    expect(Object.keys(r.rows[0])).toEqual(['day', 'key', 'count']); // no person, no account
  });
});

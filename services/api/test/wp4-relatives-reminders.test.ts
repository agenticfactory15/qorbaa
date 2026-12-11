import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelative, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// WP4 acceptance tests (F5, C6, D-271, D-273):
// - 13 equal completion items (3 self + 10 family) with weighted score (done=1, partial=0.5, missing/unknown=0, none=excluded)
// - Confirming partial category via PUT /api/profile/declarations { category, state: 'complete' }, and 409 no_relatives_recorded when count === 0
// - C6 'none' protection (409 relatives_exist) and auto-invalidation when a relative is added
// - Reminders API (GET /api/reminders, PUT /api/reminders/:key): close/reopen without mutating person/relation/invites,
//   closing incomplete category excludes it from completion denominator, auto-hide when goal is met
// - Join ratio independence & existing GET /api/tree/kin/:id grouping

const ALL_13_KEYS = [
  'birth', 'city', 'phone',
  'father', 'mother', 'spouse', 'brothers', 'sisters', 'children',
  'paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts',
] as const;

type ReminderEntry = string | { key: string };
const reminderKeys = (list: ReminderEntry[]) => list.map(item => (typeof item === 'string' ? item : item.key));

describe.skipIf(!testUrl)('WP4 completion & reminders (F5, C6, D-273)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('requires authentication for reminders endpoints', async () => {
    expect((await http().get('/api/reminders')).status).toBe(401);
    expect((await http().put('/api/reminders/invite').send({ state: 'closed' })).status).toBe(401);
  });

  it('returns 13 equal items with weighted completion, promotes partial -> complete, and refuses complete when count is 0', async () => {
    const c = await verified(ctx, 'fahd');
    const r0 = await http().get('/api/profile').set('cookie', c);
    expect(r0.status).toBe(200);

    const items = r0.body.completion.items as Array<{
      key: string; group: 'self' | 'family'; state: string; count?: number; weight?: number; declarable: boolean;
    }>;
    expect(items).toHaveLength(13);
    expect(items.filter(i => i.group === 'self').map(i => i.key)).toEqual(['birth', 'city', 'phone']);
    expect(new Set(items.map(i => i.key))).toEqual(new Set(ALL_13_KEYS));

    const item = (k: string) => items.find(i => i.key === k)!;
    expect(item('father')).toMatchObject({ group: 'family', state: 'done', weight: 1 });
    expect(item('sisters')).toMatchObject({ group: 'family', state: 'partial', count: 1, weight: 0.5 });
    expect(item('paternal_uncles')).toMatchObject({ group: 'family', state: 'partial', count: 1, weight: 0.5 });

    const beforePercent = r0.body.completion.percent as number;
    expect(beforePercent).toBe(Math.round((100 * 2) / 13));

    // Confirming 'sisters' promotes it to done (weight 1) and increases completion.percent.
    const r1 = await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'sisters', state: 'complete' });
    expect(r1.status).toBe(200);
    const sistersAfter = (r1.body.completion.items as typeof items).find(i => i.key === 'sisters')!;
    expect(sistersAfter).toMatchObject({ key: 'sisters', state: 'done', count: 1, weight: 1 });
    expect(r1.body.completion.percent).toBeGreaterThan(beforePercent);
    expect(r1.body.completion.percent).toBe(Math.round((100 * 2.5) / 13));

    // Confirming 'brothers' when count === 0 fails with 409 no_relatives_recorded.
    const emptyComplete = await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'brothers', state: 'complete' });
    expect(emptyComplete.status).toBe(409);
    expect(emptyComplete.body).toEqual({ error: 'no_relatives_recorded' });
  });

  it("enforces C6 'none' protection when relatives exist and auto-invalidates 'none' to 'partial' when a relative is added", async () => {
    // 1) Protection: fahd already has sister noura, so declaring sisters='none' returns 409 relatives_exist.
    const fahdCookie = await verified(ctx, 'fahd');
    const refused = await http().put('/api/profile/declarations').set('cookie', fahdCookie).send({ category: 'sisters', state: 'none' });
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'relatives_exist' });

    // fahd has 0 paternal aunts -> declaring paternal_aunts='none' succeeds and excludes it from the denominator.
    const beforeFahd = (await http().get('/api/profile').set('cookie', fahdCookie)).body.completion.percent as number;
    const noneAunts = await http().put('/api/profile/declarations').set('cookie', fahdCookie).send({ category: 'paternal_aunts', state: 'none' });
    expect(noneAunts.status).toBe(200);
    expect(noneAunts.body.completion.items.find((i: { key: string }) => i.key === 'paternal_aunts').state).toBe('none');
    expect(noneAunts.body.completion.percent).toBeGreaterThan(beforeFahd);

    await addRelative(http(), fahdCookie, `/api/persons/${P().abdullah}/relatives`, { relation: 'sister', name: { given: 'حصة' } }).expect(200);
    const afterAunt = (await http().get('/api/profile').set('cookie', fahdCookie)).body.completion;
    expect(afterAunt.items.find((i: { key: string }) => i.key === 'paternal_aunts')).toMatchObject({ state: 'partial', count: 1 });

    // 2) salman has 0 paternal uncles (khalid is saad's only child in seedDemo):
    //    paternal_uncles='none' succeeds, excludes from denominator, and adding a brother for khalid overrides 'none' -> 'partial' (count: 1).
    const salmanCookie = await verified(ctx, 'salman');
    await http().put('/api/profile/birth').set('cookie', salmanCookie).send({ calendar: 'greg', year: 1998 });
    const beforeSalman = (await http().get('/api/profile').set('cookie', salmanCookie)).body.completion.percent as number;
    expect(beforeSalman).toBe(Math.round((100 * 2) / 13)); // birth + father = 2 of 13 (15%)

    const noneUncles = await http().put('/api/profile/declarations').set('cookie', salmanCookie).send({ category: 'paternal_uncles', state: 'none' });
    expect(noneUncles.status).toBe(200);
    expect(noneUncles.body.completion.items.find((i: { key: string }) => i.key === 'paternal_uncles').state).toBe('none');
    expect(noneUncles.body.completion.percent).toBe(Math.round((100 * 2) / 12)); // 17% > 15%

    await addRelative(http(), salmanCookie, `/api/persons/${P().khalid}/relatives`, { relation: 'brother', name: { given: 'فواز' } }).expect(200);
    const afterUncle = (await http().get('/api/profile').set('cookie', salmanCookie)).body.completion;
    expect(afterUncle.items.find((i: { key: string }) => i.key === 'paternal_uncles')).toMatchObject({ state: 'partial', count: 1 });
  });

  it('manages reminders (close/reopen) without mutating tree/invites and auto-hides personal & invite when goals are met', async () => {
    const c = await verified(ctx, 'fahd');

    const initialRem = await http().get('/api/reminders').set('cookie', c);
    expect(initialRem.status).toBe(200);
    expect(initialRem.body).toMatchObject({ hasActive: true });
    expect(Array.isArray(initialRem.body.active)).toBe(true);
    expect(Array.isArray(initialRem.body.closed)).toBe(true);

    const active0 = reminderKeys(initialRem.body.active);
    expect(active0).toContain('invite');
    expect(active0).toContain('personal');
    expect(active0).toContain('paternal_aunts');
    expect(active0).not.toContain('father'); // father is already done
    expect(reminderKeys(initialRem.body.closed)).toEqual([]);

    // Snapshot DB rows and completion.invites before closing reminders.
    const counts = async () => ({
      persons: (await ctx.pool.query<{ n: number }>('select count(*)::int as n from person')).rows[0]!.n,
      relations: (await ctx.pool.query<{ n: number }>('select count(*)::int as n from relation')).rows[0]!.n,
      declarations: (await ctx.pool.query<{ n: number }>('select count(*)::int as n from relative_declaration')).rows[0]!.n,
    });
    const beforeCounts = await counts();
    const beforeProfile = (await http().get('/api/profile').set('cookie', c)).body;
    expect(beforeProfile.completion.invites).toEqual({ joined: 0, total: 2 });

    // Close 'invite' -> moves to closed without altering person, relation, or completion.invites.
    const closeInvite = await http().put('/api/reminders/invite').set('cookie', c).send({ state: 'closed' });
    expect(closeInvite.status).toBe(200);

    const afterCloseInvite = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(afterCloseInvite.body.active)).not.toContain('invite');
    expect(reminderKeys(afterCloseInvite.body.closed)).toContain('invite');
    expect(await counts()).toEqual(beforeCounts);

    const profileAfterInviteClose = (await http().get('/api/profile').set('cookie', c)).body;
    expect(profileAfterInviteClose.completion.invites).toEqual({ joined: 0, total: 2 });
    expect(profileAfterInviteClose.completion.percent).toBe(beforeProfile.completion.percent);

    // Close incomplete category 'paternal_aunts' -> placed in closed, no person/relation mutation, and does NOT inflate completion.percent or set allDone (owner 2026-12-11 correction).
    const closeAunts = await http().put('/api/reminders/paternal_aunts').set('cookie', c).send({ state: 'closed' });
    expect(closeAunts.status).toBe(200);
    expect(await counts()).toMatchObject({ persons: beforeCounts.persons, relations: beforeCounts.relations });

    const remAfterAunts = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remAfterAunts.body.active)).not.toContain('paternal_aunts');
    expect(reminderKeys(remAfterAunts.body.closed)).toContain('paternal_aunts');

    const profileClosedAunts = (await http().get('/api/profile').set('cookie', c)).body;
    expect(profileClosedAunts.completion.percent).toBe(beforeProfile.completion.percent);
    expect(profileClosedAunts.completion.allDone).toBe(false);

    // Reopen 'paternal_aunts' -> back in active, completion unchanged.
    const reopenAunts = await http().put('/api/reminders/paternal_aunts').set('cookie', c).send({ state: 'open' });
    expect(reopenAunts.status).toBe(200);
    const remReopened = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remReopened.body.active)).toContain('paternal_aunts');
    expect(reminderKeys(remReopened.body.closed)).not.toContain('paternal_aunts');
    expect((await http().get('/api/profile').set('cookie', c)).body.completion.percent).toBe(beforeProfile.completion.percent);

    // Auto-hide 'personal': close 'personal', then complete birth, city, and phone -> hidden from BOTH active and closed.
    await http().put('/api/reminders/personal').set('cookie', c).send({ state: 'closed' });
    const remPersonalClosed = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remPersonalClosed.body.closed)).toContain('personal');

    await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'greg', year: 1992 });
    await http().put('/api/profile/city').set('cookie', c).send({ city: 'الرياض' });
    await http().put('/api/profile/phone').set('cookie', c).send({ phone: '0551234567' });

    const remPersonalDone = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remPersonalDone.body.active)).not.toContain('personal');
    expect(reminderKeys(remPersonalDone.body.closed)).not.toContain('personal');

    // Also when 'personal' was left open: saving birth, city, and phone hides it from both active and closed.
    const salmanCookie = await verified(ctx, 'salman');
    await http().put('/api/profile/birth').set('cookie', salmanCookie).send({ calendar: 'greg', year: 1998 });
    await http().put('/api/profile/city').set('cookie', salmanCookie).send({ city: 'جدة' });
    await http().put('/api/profile/phone').set('cookie', salmanCookie).send({ phone: '0559876543' });
    const salmanRem = await http().get('/api/reminders').set('cookie', salmanCookie);
    expect(reminderKeys(salmanRem.body.active)).not.toContain('personal');
    expect(reminderKeys(salmanRem.body.closed)).not.toContain('personal');

    // Auto-hide 'invite': once noura and abdullah (the 2 near living relatives of fahd) verify, 'invite' disappears from BOTH active and closed.
    await verified(ctx, 'noura');
    await verified(ctx, 'abdullah', 'إبراهيم');

    const profileAllJoined = (await http().get('/api/profile').set('cookie', c)).body;
    expect(profileAllJoined.completion.invites).toEqual({ joined: 2, total: 2 });

    const remAllJoined = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remAllJoined.body.active)).not.toContain('invite');
    expect(reminderKeys(remAllJoined.body.closed)).not.toContain('invite');
  });

  it('keeps join ratio independent from completion percent and returns grouped relatives from /api/tree/kin/:id', async () => {
    const c = await verified(ctx, 'fahd');
    const before = (await http().get('/api/profile').set('cookie', c)).body.completion;

    // Verifying noura increases invites.joined without changing completion.percent.
    await verified(ctx, 'noura');
    const afterJoin = (await http().get('/api/profile').set('cookie', c)).body.completion;
    expect(afterJoin.invites).toEqual({ joined: 1, total: 2 });
    expect(afterJoin.percent).toBe(before.percent);

    // Closing 'invite' reminder does not change invites.
    await http().put('/api/reminders/invite').set('cookie', c).send({ state: 'closed' });
    const afterClose = (await http().get('/api/profile').set('cookie', c)).body.completion;
    expect(afterClose.invites).toEqual({ joined: 1, total: 2 });
    expect(afterClose.percent).toBe(before.percent);

    // Existing /api/tree/kin/me and /api/tree/kin/:id return grouped relatives.
    const kinMe = await http().get('/api/tree/kin/me').set('cookie', c);
    expect(kinMe.status).toBe(200);
    expect(kinMe.body.parents.list.map((p: { id: string }) => p.id)).toContain(P().abdullah);
    expect(kinMe.body.sisters.list.map((p: { id: string }) => p.id)).toContain(P().noura);
    expect(kinMe.body.paternalUncles.list.map((p: { id: string }) => p.id)).toContain(P().saad);

    const kinById = await http().get(`/api/tree/kin/${P().fahd}`).set('cookie', c);
    expect(kinById.status).toBe(200);
    expect(kinById.body.parents.list.map((p: { id: string }) => p.id)).toContain(P().abdullah);
    expect(kinById.body.sisters.list.map((p: { id: string }) => p.id)).toContain(P().noura);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelative, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// WP4 acceptance tests (F5, C6, D-271, D-273):
// - 9 equal completion items (3 self + 6 family; was 13 before the owner ruling of 2026-12-13) with weighted score (done=1, partial=0.5, missing/unknown=0, none=excluded)
// - Confirming partial category via PUT /api/profile/declarations { category, state: 'complete' }, and 409 no_relatives_recorded when count === 0
// - C6 'none' protection (409 relatives_exist) and auto-invalidation when a relative is added
// - Reminders API (GET /api/reminders, PUT /api/reminders/:key): close/reopen without mutating person/relation/invites,
//   closing incomplete category excludes it from completion denominator, auto-hide when goal is met
// - Join ratio independence & existing GET /api/tree/kin/:id grouping

// Lead, owner ruling 2026-12-13 (batch item 9): uncles, aunts, khals and khalas left the completion list, so it has 9
// items (3 self + 6 family). The declarations API still accepts those keys; they no longer count or remind.
const ALL_9_KEYS = [
  'birth', 'city', 'phone',
  'father', 'mother', 'spouse', 'brothers', 'sisters', 'children',
] as const;
const UNCLE_KEYS = ['paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts'];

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

  it('returns 9 equal items with weighted completion, promotes partial -> complete, and refuses complete when count is 0', async () => {
    const c = await verified(ctx, 'fahd');
    const r0 = await http().get('/api/profile').set('cookie', c);
    expect(r0.status).toBe(200);

    const items = r0.body.completion.items as Array<{
      key: string; group: 'self' | 'family'; state: string; count?: number; weight?: number; declarable: boolean;
    }>;
    expect(items).toHaveLength(9);
    expect(items.filter(i => i.group === 'self').map(i => i.key)).toEqual(['birth', 'city', 'phone']);
    expect(new Set(items.map(i => i.key))).toEqual(new Set(ALL_9_KEYS));

    const item = (k: string) => items.find(i => i.key === k)!;
    expect(item('father')).toMatchObject({ group: 'family', state: 'done', weight: 1 });
    expect(item('sisters')).toMatchObject({ group: 'family', state: 'partial', count: 1, weight: 0.5 });
    for (const k of UNCLE_KEYS) expect(items.find(i => i.key === k)).toBeUndefined();

    const beforePercent = r0.body.completion.percent as number;
    expect(beforePercent).toBe(Math.round((100 * 1.5) / 9)); // father 1 + sisters 0.5

    // Confirming 'sisters' promotes it to done (weight 1) and increases completion.percent.
    const r1 = await http().put('/api/profile/declarations').set('cookie', c).send({ category: 'sisters', state: 'complete' });
    expect(r1.status).toBe(200);
    const sistersAfter = (r1.body.completion.items as typeof items).find(i => i.key === 'sisters')!;
    expect(sistersAfter).toMatchObject({ key: 'sisters', state: 'done', count: 1, weight: 1 });
    expect(r1.body.completion.percent).toBeGreaterThan(beforePercent);
    expect(r1.body.completion.percent).toBe(Math.round((100 * 2) / 9));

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

    // Lead, owner ruling 2026-12-13: aunts left the list; the same C6 path is checked on brothers.
    // fahd has 0 brothers -> declaring brothers='none' succeeds and excludes it from the denominator.
    const beforeFahd = (await http().get('/api/profile').set('cookie', fahdCookie)).body.completion.percent as number;
    const noneBrothers = await http().put('/api/profile/declarations').set('cookie', fahdCookie).send({ category: 'brothers', state: 'none' });
    expect(noneBrothers.status).toBe(200);
    expect(noneBrothers.body.completion.items.find((i: { key: string }) => i.key === 'brothers').state).toBe('none');
    expect(noneBrothers.body.completion.percent).toBeGreaterThan(beforeFahd);

    await addRelative(http(), fahdCookie, `/api/persons/${P().fahd}/relatives`, { relation: 'brother', name: { given: 'ماجد' } }).expect(200);
    const afterBrother = (await http().get('/api/profile').set('cookie', fahdCookie)).body.completion;
    expect(afterBrother.items.find((i: { key: string }) => i.key === 'brothers')).toMatchObject({ state: 'partial', count: 1 });

    // 2) salman has no children recorded: children='none' succeeds, excludes it from the denominator, and adding a son
    //    overrides 'none' -> 'partial' (count: 1). (Lead, owner ruling 2026-12-13: was paternal_uncles, now out of the list.)
    const salmanCookie = await verified(ctx, 'salman');
    await http().put('/api/profile/birth').set('cookie', salmanCookie).send({ calendar: 'greg', year: 1998 });
    const beforeSalman = (await http().get('/api/profile').set('cookie', salmanCookie)).body.completion.percent as number;
    expect(beforeSalman).toBe(Math.round((100 * 2) / 9)); // birth + father = 2 of 9

    const noneChildren = await http().put('/api/profile/declarations').set('cookie', salmanCookie).send({ category: 'children', state: 'none' });
    expect(noneChildren.status).toBe(200);
    expect(noneChildren.body.completion.items.find((i: { key: string }) => i.key === 'children').state).toBe('none');
    expect(noneChildren.body.completion.percent).toBe(Math.round((100 * 2) / 8));

    await addRelative(http(), salmanCookie, `/api/persons/${P().salman}/relatives`, { relation: 'son', name: { given: 'فواز' } }).expect(200);
    const afterChild = (await http().get('/api/profile').set('cookie', salmanCookie)).body.completion;
    expect(afterChild.items.find((i: { key: string }) => i.key === 'children')).toMatchObject({ state: 'partial', count: 1 });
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
    expect(active0).toContain('brothers');
    for (const k of UNCLE_KEYS) expect(active0).not.toContain(k); // Lead, owner ruling 2026-12-13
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

    // Close incomplete category 'brothers' -> placed in closed, no person/relation mutation, and does NOT inflate completion.percent or set allDone (owner 2026-12-11 correction).
    const closeBrothers = await http().put('/api/reminders/brothers').set('cookie', c).send({ state: 'closed' });
    expect(closeBrothers.status).toBe(200);
    expect(await counts()).toMatchObject({ persons: beforeCounts.persons, relations: beforeCounts.relations });

    const remAfterBrothers = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remAfterBrothers.body.active)).not.toContain('brothers');
    expect(reminderKeys(remAfterBrothers.body.closed)).toContain('brothers');

    const profileClosedBrothers = (await http().get('/api/profile').set('cookie', c)).body;
    expect(profileClosedBrothers.completion.percent).toBe(beforeProfile.completion.percent);
    expect(profileClosedBrothers.completion.allDone).toBe(false);

    // Reopen 'brothers' -> back in active, completion unchanged.
    const reopenBrothers = await http().put('/api/reminders/brothers').set('cookie', c).send({ state: 'open' });
    expect(reopenBrothers.status).toBe(200);
    const remReopened = await http().get('/api/reminders').set('cookie', c);
    expect(reminderKeys(remReopened.body.active)).toContain('brothers');
    expect(reminderKeys(remReopened.body.closed)).not.toContain('brothers');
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

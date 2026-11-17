import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';
import { abilityIndex, band, branchScore, gameIndex, priorIndex, validRound, weekStart } from '../src/games/scoring';
import { BAND_NAME } from '../src/games/scoring';

// Qurba Games R1 (D-113 to D-117). Synthetic family from seed-demo (D-057):
// إبراهيم (founder) → سعد → خالد → سلمان ; إبراهيم → عبدالله → فهد, نورة.

describe('games scoring (pure)', () => {
  it('game index = mean of the best three of the last five round indices', () => {
    expect(gameIndex([])).toBeNull();
    expect(gameIndex([100, 900, 200, 800, 300, 700])).toBe(800); // last five: 900 200 800 300 700 → best three 900 800 700
  });
  it('an ability shows only after three rounds in it, as the mean of its game indices', () => {
    expect(abilityIndex([{ index: 600, rounds: 2 }, { index: null, rounds: 0 }])).toBeNull();
    expect(abilityIndex([{ index: 600, rounds: 2 }, { index: 400, rounds: 1 }])).toBe(500);
  });
  it('branch score: 0.7 × top-five strength + 0.3 × participation, from three players', () => {
    expect(branchScore([800, 700], 2)).toBeNull();
    expect(branchScore([800, 700, 600], 3)).toBe(Math.round(0.7 * 700 + 0.3 * 1000));
    expect(branchScore([800, 700, 600], 6)).toBe(Math.round(0.7 * 700 + 0.3 * 500));
  });
  it('the week starts on Friday 00:00 Riyadh time', () => {
    expect(weekStart(new Date('2026-11-15T10:00:00Z')).toISOString()).toBe('2026-11-12T21:00:00.000Z'); // Fri 13 Nov 00:00 +03
    expect(weekStart(new Date('2026-11-12T20:59:00Z')).toISOString()).toBe('2026-11-05T21:00:00.000Z');
  });
  it('age bands and plausible scores', () => {
    const now = new Date('2026-11-15T00:00:00Z');
    expect([band(2012, now), band(1995, now), band(1975, now), band(1950, now), band(null, now)]).toEqual(['young', 'youth', 'middle', 'elders', null]);
    expect(priorIndex('color', 1250)).toBe(500);
    expect(priorIndex('color', 2000)).toBeGreaterThan(priorIndex('color', 1500));
    expect(validRound('color', 6000)).toBe(true);
    expect(validRound('color', 6001)).toBe(false);
    expect(validRound('chess', 10)).toBe(false);
  });
});

describe.skipIf(!testUrl)('games API', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  let n = 0;
  const play = (c: string, game: string, score: number, extra: Record<string, unknown> = {}) =>
    http().post('/api/games/rounds').set('cookie', c).send({ game, score, seed: 77, clientId: `client-${++n}-xxxx`, ...extra });
  const optIn = (c: string, extra: Record<string, unknown> = {}) => http().put('/api/games/settings').set('cookie', c).send({ championsOptIn: true, ...extra });

  it('a round is stored once per client id; abilities appear after three rounds; scores are bounded', async () => {
    const cf = await verified(ctx, 'fahd');
    expect((await play(cf, 'matrix', 999999)).status).toBe(400);
    const first = await play(cf, 'matrix', 3200, { clientId: 'same-client-1' });
    expect(first.body).toMatchObject({ game: 'matrix', scoreIndex: 500, firstRound: true, askOptIn: true, ability: { ability: 'memory', index: null, roundsNeeded: 2 } });
    const again = await play(cf, 'matrix', 3200, { clientId: 'same-client-1' });
    expect(again.body.roundId).toBe(first.body.roundId);
    await play(cf, 'seq', 500);
    const third = await play(cf, 'matrix', 4500);
    expect(third.body).toMatchObject({ newBest: true, ability: { ability: 'memory', roundsNeeded: 0 } });
    expect(third.body.ability.index).toBeGreaterThan(500);
    const s = (await http().get('/api/games').set('cookie', cf)).body;
    expect(s.firstVisit).toBe(false);
    expect(s.abilities.find((a: { ability: string }) => a.ability === 'memory').index).not.toBeNull();
    expect(s.abilities.find((a: { ability: string }) => a.ability === 'attention').index).toBeNull();
    expect(s.workout).toHaveLength(3);
    expect(s.settings).toEqual({ resultsAudience: 'verified', championsOptIn: null, acceptChallenges: true });
  });

  it('champions: opt-in only; a woman is shown to her mahrams and the women, hidden from other men (D-101, D-117)', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman', 'خالد');
    await play(cf, 'color', 1500); await play(cn, 'color', 1900); await play(cs, 'color', 2500);
    await optIn(cf); await optIn(cn);
    const top = async (c: string) => (await http().get('/api/games/champions').set('cookie', c)).body.perGame.find((g: { game: string }) => g.game === 'color').top;
    expect(await top(cf)).toMatchObject({ name: 'نورة', title: 'أختك', score: 1900 });   // her brother is a mahram
    expect(await top(cs)).toEqual({ hidden: true });                                  // her father's cousin's son is not
    await optIn(cs);
    expect(await top(cf)).toMatchObject({ name: 'سلمان', score: 2500 });
    await http().put('/api/games/settings').set('cookie', cs).send({ resultsAudience: 'self' });
    expect(await top(cf)).toEqual({ hidden: true });
    expect((await http().put('/api/games/settings').set('cookie', cf).send({ resultsAudience: 'mahrams_women' })).body).toEqual({ error: 'audience_invalid' });
  });

  it('most improved needs three earlier rounds and compares this week with before', async () => {
    const cf = await verified(ctx, 'fahd');
    await optIn(cf);
    for (let i = 0; i < 3; i++) await play(cf, 'rotate', 600);
    await ctx.pool.query(`update game_round set played_at = now() - interval '9 days'`);
    await play(cf, 'rotate', 1900);
    const g = (await http().get('/api/games/champions').set('cookie', cf)).body.perGame.find((x: { game: string }) => x.game === 'rotate');
    expect(g.improved).toMatchObject({ name: 'فهد', title: 'أنت' });
    expect(g.improved.rise).toBeGreaterThan(0);
  });

  it('branches: lines of the founder\'s children, from three players, with the formula explained', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    const cs = await verified(ctx, 'salman', 'خالد');
    for (const c of [cf, cn, ca, cs]) await play(c, 'pattern', 1300);
    const b = (await http().get('/api/games/champions').set('cookie', cs)).body.branches;
    expect(b.formula).toMatch(/٠٫٧/);
    const byName = Object.fromEntries(b.list.map((x: { name: string }) => [x.name, x]));
    expect(byName['أسرة عبدالله']).toMatchObject({ players: 3, joined: 3, score: Math.round(0.7 * 500 + 0.3 * 1000) });
    expect(byName['أسرة سعد']).toMatchObject({ players: 1, score: null }); // خالد (the seed's inviter) has not played
  });

  it('a challenge to a joined relative: one inbox item, same seed, played once, the challenger is told', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const r = await play(cf, 'matrix', 3000, { seed: 4242 });
    const ch = await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId });
    expect(ch.body).toMatchObject({ joined: true });
    expect(ch.body.link).toMatch(/\/games\/challenge\//);
    const inbox = (await http().get('/api/inbox').set('cookie', cs)).body.items;
    expect(inbox[0]).toMatchObject({ kind: 'game_challenge', text: 'تحدّاك ابن عمك فهد في «ذاكرة المواقع». العب الجولة نفسها متى شئت.' }); // D-121
    const v = (await http().get(`/api/games/challenges/${ch.body.id}`).set('cookie', cs)).body;
    expect(v).toMatchObject({ dir: 'in', seed: 4242, state: 'waiting_me', theirScore: 3000 });
    expect((await play(cs, 'matrix', 3100, { seed: 1, challengeId: ch.body.id })).status).toBe(400);
    expect((await play(cs, 'matrix', 3100, { seed: 4242, challengeId: ch.body.id })).status).toBe(200);
    expect((await play(cs, 'matrix', 3300, { seed: 4242, challengeId: ch.body.id })).body).toEqual({ error: 'challenge_played' });
    expect((await http().get(`/api/games/challenges/${ch.body.id}`).set('cookie', cf)).body).toMatchObject({ state: 'done', myScore: 3000, theirScore: 3100 });
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items.some((i: { kind: string }) => i.kind === 'game_challenge_done')).toBe(true);
    expect((await http().get(`/api/games/challenges/${ch.body.id}`).set('cookie', await verified(ctx, 'noura'))).status).toBe(404);
  });

  it('a relative who has not joined plays from WhatsApp as a guest, then joins through the challenger\'s invitation', async () => {
    const cf = await verified(ctx, 'fahd');
    const r = await play(cf, 'color', 1400, { seed: 9 });
    const ch = (await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().abdullah, roundId: r.body.roundId })).body;
    expect(ch).toMatchObject({ joined: false });
    // D-121: the message names each by the kinship between them.
    expect(ch.text).toMatch(/^والدي عبدالله، لعبتُ «تحدي الألوان»/);
    expect(ch.text).toMatch(/— ابنك فهد$/);
    expect(ch.text).toContain('عبدالله، لعبتُ «تحدي الألوان»');
    const token = ch.link.split('/g/')[1];
    expect((await http().get(`/api/games/guest/${token}`)).body).toMatchObject({ game: 'color', seed: 9, fromName: 'فهد', fromTitled: 'ابنك فهد', fromScore: 1400, guestScore: null });
    expect((await http().post(`/api/games/guest/${token}/round`).send({ game: 'color', score: 1500, seed: 8 })).status).toBe(400);
    expect((await http().post(`/api/games/guest/${token}/round`).send({ game: 'color', score: 1500, seed: 9 })).body).toMatchObject({ guestScore: 1500 });
    expect((await http().post(`/api/games/guest/${token}/round`).send({ game: 'color', score: 1600, seed: 9 })).status).toBe(409);
    const inv = (await http().post(`/api/games/guest/${token}/invite`)).body;
    expect(inv.link).toMatch(/^\/i\//);
    expect((await http().post(`/api/games/guest/${token}/invite`)).status).toBe(409);
    const v = await http().post(`/api/invites/${inv.link.slice(3)}/verify`).send({ fatherName: 'إبراهيم' });
    expect(v.body.verified).toBe(true);
    const ca = String(v.headers['set-cookie']).split(';')[0]!;
    const s = (await http().get('/api/games').set('cookie', ca)).body;
    expect(s.games.find((g: { game: string }) => g.game === 'color')).toMatchObject({ rounds: 1, best: 1500 });
    expect(s.challenges[0]).toMatchObject({ dir: 'in', state: 'done', myScore: 1500, theirScore: 1400 });
  });

  it('no guest challenge for a minor or the deceased; relatives list hides what D-101 hides', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    await ctx.pool.query(`update person set birth_year = 2015, birth_calendar = 'greg' where id = $1`, [P().abdullah]);
    const r = await play(cs, 'seq', 400);
    expect((await http().post('/api/games/challenges').set('cookie', cs).send({ toPersonId: P().abdullah, roundId: r.body.roundId })).status).toBe(403);
    expect((await http().post('/api/games/challenges').set('cookie', cs).send({ toPersonId: P().saad, roundId: r.body.roundId })).status).toBe(403);
    const rel = (await http().get('/api/games/relatives').set('cookie', cs)).body.map((x: { name: string }) => x.name);
    expect(rel).not.toContain('نورة'); // not his mahram; D-101 default
    expect(rel).not.toContain('عبدالله');
    expect(rel).not.toContain('سعد');
  });

  it('congratulations: once a week per pair, only for visible results; «الألعاب» is a notification category', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().post('/api/games/congrats').set('cookie', cf).send({ personId: P().salman })).body).toEqual({ ok: true, already: false });
    expect((await http().post('/api/games/congrats').set('cookie', cf).send({ personId: P().salman })).body).toEqual({ ok: true, already: true });
    expect((await http().get('/api/inbox').set('cookie', cs)).body.items.filter((i: { kind: string }) => i.kind === 'game_congrats')).toHaveLength(1);
    await http().put('/api/games/settings').set('cookie', cs).send({ resultsAudience: 'self' });
    expect((await http().post('/api/games/congrats').set('cookie', cf).send({ personId: P().salman })).status).toBe(403);
    expect((await http().put('/api/notifications/prefs').set('cookie', cs).send({ category: 'games', push: false })).status).toBe(200);
  });

  it('owner\'s notes 17 and 18: champions by ability this week and overall, me against the best, and families ranked', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await optIn(c);
    await play(cf, 'matrix', 2000); await play(cn, 'seq', 300); await play(ca, 'matrix', 4500);
    const d = (await http().get('/api/games/champions').set('cookie', cf)).body;
    const mem = d.perAbility.find((a: { ability: string }) => a.ability === 'memory');
    expect(mem.name).toBe('الذاكرة');
    expect(mem.week.top).toMatchObject({ name: 'عبدالله', title: 'أبوك' });
    expect(mem.me.week).toBeLessThan(mem.week.top.value);
    expect(mem.overall.top).toBeNull(); // overall needs three rounds in the ability
    // Families of Qurba: this family has three players, so it is ranked (aggregates only).
    expect(d.families).toMatchObject({ families: 1, mine: { name: 'الاصطناعي', players: 3, rank: 1 } });
    expect(d.families.mine.href).toMatch(/^\/family\/[0-9a-f-]{36}$/); expect(d.families.best.href).toBe(d.families.mine.href); // D-121: the name opens the family
    expect(d.branches.list.every((b: { personId: string }) => /^[0-9a-f-]{36}$/.test(b.personId))).toBe(true);
    expect(d.branches.list.find((b: { name: string }) => b.name === 'أسرة عبدالله').mine).toBe(true);
    // The results screen carries the same comparison.
    const r = (await play(cf, 'seq', 600)).body;
    expect(r.compare).toMatchObject({ ability: 'memory', name: 'الذاكرة', best: { name: 'عبدالله' } });
    expect(r.compare.families.mine.rank).toBe(1);
  });

  it('owner\'s note 4: a guest sees his standing among all players and his family\'s rank, never another person', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const [c, sc] of [[cf, 1000], [cn, 1200], [ca, 1600]] as const) await play(c, 'color', sc);
    const r = await play(cf, 'color', 1400, { seed: 5 });
    const ch = (await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId })).body;
    const token = ch.link.split('/g/')[1];
    const v = (await http().post(`/api/games/guest/${token}/round`).send({ game: 'color', score: 1500, seed: 5 })).body;
    expect(v).toMatchObject({ abilityName: 'التركيز', standing: { betterThan: 75, players: 4 }, family: { name: 'الاصطناعي', rank: 1, of: 1 } });
    expect(JSON.stringify(v)).not.toMatch(/نورة|عبدالله/);
  });

  it('owner\'s note 16: the 40–59 band has a positive name', () => {
    expect(BAND_NAME.middle).toBe('أهل الخبرة');
  });
});

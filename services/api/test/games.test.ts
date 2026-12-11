import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';
import { abilityIndex, band, championsMonth, familyScore, fullIndex, gameIndex, priorIndex, validRound, weekStart } from '../src/games/scoring';
import { BAND_NAME } from '../src/games/scoring';
import { refreshComponents } from '../src/kinship/graph';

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
  it('#76: the full score is the mean of all three abilities, or nothing', () => {
    expect(fullIndex([900, 600, 300])).toBe(600); // not the best ability
    expect(fullIndex([717, null, null])).toBeNull(); // أمل: memory only
    expect(fullIndex([900, 600, null])).toBeNull(); // two abilities: not eligible
  });
  it('#76: family = 0.90 × strength (best three) + 0.10 × participation (N of 8), the owner\'s table', () => {
    const at = (n: number) => familyScore([800, 800, 800, ...Array(n - 3).fill(500)]);
    expect(familyScore([800, 800])).toBeNull(); // two eligible: not ranked (not zero)
    expect(at(3)).toMatchObject({ strength: 800, participation: 375, score: 758 });
    expect(at(5)).toMatchObject({ participation: 625, score: 783 });
    expect(at(8)).toMatchObject({ participation: 1000, score: 820 });
    expect(at(15)).toMatchObject({ participation: 1000, score: 820 }); // capped at 8
    expect(familyScore([900, 800, 700, 100, 100])!.strength).toBe(800); // the best three, not five
  });
  it('the champions roll over at Riyadh midnight in both 29- and 30-day Hijri months', () => {
    const range = (now: string) => {
      const { start, end } = championsMonth(new Date(now));
      return [start.toISOString(), end.toISOString()];
    };
    expect(range('2026-11-10T20:59:59Z')).toEqual(['2026-10-11T21:00:00.000Z', '2026-11-10T21:00:00.000Z']);
    expect(range('2026-11-10T21:00:00Z')).toEqual(['2026-11-10T21:00:00.000Z', '2026-12-09T21:00:00.000Z']);
    expect(range('2026-12-09T21:00:00Z')).toEqual(['2026-12-09T21:00:00.000Z', '2027-01-08T21:00:00.000Z']);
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
    http().post('/api/games/rounds').set('cookie', c).send({ rules: 2, game, score, seed: 77, clientId: `client-${++n}-xxxx`, ...extra });
  /** Three rounds in each ability, the same scores for everyone (synthetic). */
  const eligible = async (c: string, s = { matrix: 3200, eagle: 2600, pattern: 1300 }) => { for (const [g, v] of Object.entries(s)) for (let i = 0; i < 3; i++) await play(c, g, v); };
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

  it('counts only rounds from the start of this month up to the next month', async () => {
    const cf = await verified(ctx, 'fahd');
    await optIn(cf);
    const { start, end } = championsMonth();
    for (const [score, played] of [[4900, new Date(start.getTime() - 1)], [3100, start], [5200, end]] as const) {
      const result = await play(cf, 'matrix', score).expect(200);
      await ctx.pool.query('update game_round set played_at = $2 where id = $1', [result.body.roundId, played]);
    }
    const { body } = await http().get('/api/games/champions').set('cookie', cf).expect(200);
    expect(body.month).toEqual({ start: start.toISOString(), end: end.toISOString() });
    expect(body.week).toEqual(body.month); // Existing payload readers retain their keys.
    expect(body.family).toEqual({ rounds: 1, players: 1 });
    expect(body.perGame.find((g: { game: string }) => g.game === 'matrix').top.score).toBe(3100);
  });

  it('most improved needs three earlier rounds and compares this month with before', async () => {
    const cf = await verified(ctx, 'fahd');
    await optIn(cf);
    for (let i = 0; i < 3; i++) await play(cf, 'rotate', 600);
    const { start } = championsMonth();
    await ctx.pool.query('update game_round set played_at = $1', [new Date(start.getTime() - 1000)]);
    await play(cf, 'rotate', 1900);
    const g = (await http().get('/api/games/champions').set('cookie', cf)).body.perGame.find((x: { game: string }) => x.game === 'rotate');
    expect(g.improved).toMatchObject({ name: 'فهد', title: 'أنت' });
    expect(g.improved.rise).toBeGreaterThan(0);
  });

  it('branches: lines of the founder\'s children, from three players, with the formula explained', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    const cs = await verified(ctx, 'salman', 'خالد');
    // #76: each eligible (three rounds in each ability) and active this month; their full indices make the family's.
    for (const c of [cf, cn, ca, cs]) await eligible(c);
    const full = (await http().get('/api/games').set('cookie', cf)).body.overall as number;
    expect(full).toBeGreaterThan(0);
    const b = (await http().get('/api/games/champions').set('cookie', cs)).body.branches;
    expect(b.formula).toMatch(/٩٠٪ القوة \+ ١٠٪ المشاركة/);
    const byName = Object.fromEntries(b.list.map((x: { name: string }) => [x.name, x]));
    expect(byName['أسرة عبدالله']).toMatchObject({ players: 3, joined: 3, strength: full, participation: 375, score: Math.round(0.9 * full + 37.5) });
    expect(byName['أسرة سعد']).toMatchObject({ players: 1, score: null }); // one eligible player: not ranked
  });

  it('a challenge to a joined relative: one inbox item, same seed, played once, the challenger is told', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const r = await play(cf, 'matrix', 3000, { seed: 4242 });
    const ch = await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId });
    expect(ch.body).toMatchObject({ joined: true });
    expect(ch.body.link).toMatch(/\/games\/challenge\//);
    const inbox = (await http().get('/api/inbox').set('cookie', cs)).body.items;
    expect(inbox.filter((item: { kind: string }) => item.kind === 'game_challenge')).toEqual([
      expect.objectContaining({ text: 'تحدّاك ابن عمك فهد في «ذاكرة المواقع». العب الجولة نفسها متى شئت.', href: `/games/challenge/${ch.body.id}` }),
    ]); // D-121
    const push = await ctx.pool.query(`select out.state from push_outbox out join person p on p.account_id = out.account_id
      where p.id = $1 and out.kind = 'game_challenge'`, [P().salman]);
    expect(push.rows).toEqual([{ state: 'queued' }]);
    const v = (await http().get(`/api/games/challenges/${ch.body.id}`).set('cookie', cs)).body;
    expect(v).toMatchObject({ dir: 'in', seed: 4242, state: 'waiting_me', theirScore: 3000 });
    expect((await play(cs, 'matrix', 3100, { seed: 1, challengeId: ch.body.id })).status).toBe(400);
    expect((await play(cs, 'matrix', 3100, { seed: 4242, challengeId: ch.body.id })).status).toBe(200);
    expect((await play(cs, 'matrix', 3300, { seed: 4242, challengeId: ch.body.id })).body).toEqual({ error: 'challenge_played' });
    expect((await http().get(`/api/games/challenges/${ch.body.id}`).set('cookie', cf)).body).toMatchObject({ state: 'done', myScore: 3000, theirScore: 3100 });
    expect((await http().get('/api/inbox').set('cookie', cf)).body.items.some((i: { kind: string }) => i.kind === 'game_challenge_done')).toBe(true);
    expect((await http().get(`/api/games/challenges/${ch.body.id}`).set('cookie', await verified(ctx, 'noura'))).status).toBe(404);
  });

  it('#71 B6: a challenge starts once; quitting after seeing it does not allow a second start', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    const r = await play(cf, 'color', 1200, { seed: 99 });
    const ch = (await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId })).body;
    expect((await http().post(`/api/games/challenges/${ch.id}/start`).set('cookie', cs)).body).toEqual({ ok: true });
    await ctx.pool.query(`update game_challenge set to_started_at = now() - interval '5 minutes' where id = $1`, [ch.id]);
    expect((await http().post(`/api/games/challenges/${ch.id}/start`).set('cookie', cs)).body).toEqual({ error: 'challenge_started' });
    expect((await http().post(`/api/games/challenges/${ch.id}/start`).set('cookie', cf)).status).toBe(404); // only the one challenged
  });

  it('#71 D9–D11: the result keeps accuracy, share of a fixed maximum, the index and the percentile apart', async () => {
    const c = await verified(ctx, 'fahd');
    const pat = (await play(c, 'pattern', 950, { detail: { correct: 6, total: 10 } })).body;
    expect(pat.measure).toEqual({ mode: 'progressive_levels', accuracy: { correct: 6, total: 10 }, maxShare: 50, index: pat.scoreIndex, basis: 'starting', percentile: null });
    const col = (await play(c, 'color', 1200, { detail: { correct: 24, total: 30 } })).body;
    expect(col.measure).toMatchObject({ mode: 'time_attack', accuracy: { correct: 24, total: 30 }, maxShare: null, percentile: null }); // open mode: no «% of max»
    expect((await play(c, 'pattern', 900, { detail: { correct: 11, total: 10 } })).body.measure.accuracy).toBeNull(); // not plausible
    expect(pat.newAchievements.map((a: { key: string }) => a.key)).toEqual(['first']);
    expect(pat.previousBest).toBeNull();
    const again = (await play(c, 'pattern', 1000, { detail: { correct: 7, total: 10 } })).body;
    expect(again.previousBest).toBe(950);
    expect(again.trend).toBeNull(); // not from fewer than six rounds
    expect(again.mastery).toMatchObject({ name: expect.any(String) }); // the third round of this game: a level
    expect(pat.mastery).toBeNull(); // one round is not a level
    const sum = (await http().get('/api/games').set('cookie', c)).body;
    expect(sum.achievements.find((a: { key: string }) => a.key === 'first').done).toBe(true);
    expect(sum.weakest).toBe('reasoning'); // the only ability counted (three rounds)
    expect(sum.workout.map((w: { game: string }) => w.game).at(-1)).toMatch(/pattern|rotate/); // abilities not yet measured come first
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
    expect((await http().post(`/api/games/guest/${token}/round`).send({ rules: 2, game: 'color', score: 1500, seed: 8 })).status).toBe(400);
    expect((await http().post(`/api/games/guest/${token}/round`).send({ rules: 2, game: 'color', score: 1500, seed: 9 })).body).toMatchObject({ guestScore: 1500 });
    expect((await http().post(`/api/games/guest/${token}/round`).send({ rules: 2, game: 'color', score: 1600, seed: 9 })).status).toBe(409);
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

  it('searches by first and father name beyond the initial list, and can send to the result', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), cs = await verified(ctx, 'salman');
    await ctx.pool.query(`with children as (
      insert into person (gender, life_status) select 'm', 'alive' from generate_series(1, 300) returning id
    ), names as (
      insert into person_name (person_id, given, search_key) select id, 'مثال', 'مثال' from children
    ), records as (
      insert into person_record (person_id, source) select id, 'user' from children returning id
    ) insert into relation (type, from_record, to_record, status)
      select 'PARENT_OF', (select id from person_record where person_id = $1 limit 1), records.id, 'confirmed' from records`, [P().fahd]);
    await refreshComponents(ctx.pool, [P().fahd!]);
    const list = await http().get('/api/games/relatives').set('cookie', cf);
    expect(list.body).toHaveLength(300);
    expect(list.body).not.toContainEqual(expect.objectContaining({ personId: P().noura }));
    const search = (query: string, cookie = cf) => http().post('/api/games/relatives/search').set('cookie', cookie).send({ query });
    for (const query of ['نورة عبدالله', 'نورة بنت عبد الله']) {
      expect((await search(query)).body).toEqual([expect.objectContaining({ personId: P().noura, joined: true })]);
    }
    expect((await search('نورة خالد')).body).toEqual([]);
    expect((await search('نورة عبدالله', cs)).body).toEqual([]);
    const round = await play(cf, 'seq', 400);
    expect((await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().noura, roundId: round.body.roundId })).body).toMatchObject({ joined: true });
    await http().put('/api/games/settings').set('cookie', cn).send({ acceptChallenges: false });
    expect((await search('نورة عبدالله')).body).toEqual([]);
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

  it('owner\'s notes 17 and 18, then 6–8 (2026-11-17): the full score first, then each ability; «عمومًا» from the first round; results about the game and the branches', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await optIn(c);
    await play(cf, 'matrix', 2000); await play(cn, 'seq', 300); await play(ca, 'matrix', 4500);
    const d = (await http().get('/api/games/champions').set('cookie', cf)).body;
    expect(d.perAbility.map((a: { ability: string }) => a.ability)).toEqual(['all', 'memory', 'attention', 'reasoning']);
    // #76: nobody has played all three abilities: no full champion, and I am told what to complete.
    expect(d.perAbility[0]).toMatchObject({ name: 'الدرجة الكاملة', month: { top: null }, overall: { top: null }, me: { month: null, overall: null }, ranking: { of: 0 } });
    // Owner's report of 2026-11-24: memory already shows a score on its board, so two abilities remain.
    expect(d.perAbility[0].eligibility.needed).toEqual(['attention', 'reasoning']);
    const mem = d.perAbility.find((a: { ability: string }) => a.ability === 'memory');
    expect(mem.month.top).toMatchObject({ name: 'عبدالله', title: 'أبوك' });
    expect(mem.me.month).toBeLessThan(mem.month.top.value);
    expect(mem.overall.top).toMatchObject({ name: 'عبدالله' }); // note 6: no longer empty
    // D-127: the best beside me: the ranking this month and my place in it.
    expect(mem.ranking.of).toBe(3);
    expect(mem.ranking.top[0]).toMatchObject({ name: 'عبدالله', title: 'أبوك' });
    expect(mem.ranking.top.find((x: { me?: boolean }) => x.me)).toMatchObject({ title: 'أنت' });
    expect(mem.ranking.mine).toBeGreaterThan(1);
    expect(d.families).toBeUndefined(); // note 5: branches, not the big family
    expect(d.branches.levels).toHaveLength(1); // a four-generation tree has one level
    expect(d.branches.list.find((b: { name: string }) => b.name === 'أسرة عبدالله').mine).toBe(true);
    // Note 8: after a round, this game's best this month, and my «أسرة» against the best.
    const r = (await play(cf, 'matrix', 2600)).body;
    expect(r.compare).toMatchObject({ game: 'matrix', name: 'ذاكرة المواقع', mine: 2600, best: { name: 'عبدالله', score: 4500 } });
    expect(r.compare.branches[0]).toMatchObject({ level: 'الأسر', mine: { name: 'أسرة عبدالله', score: null }, best: null }); // #76: nobody eligible
  });

  it('owner\'s note 5 (D-122): «الأسر» in three levels by generation from the grandfather', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    const add = async (parent: string, given: string) => (await addRelative(http(), cs, `/api/persons/${parent}/relatives`, { relation: 'son', name: { given }, alive: true })).body.personId as string;
    const g5 = await add(P().salman!, 'ماجد'); await add(g5, 'نايف'); // generations 5 and 6
    await optIn(cs); await play(cs, 'color', 1500);
    const d = (await http().get('/api/games/champions').set('cookie', cs)).body;
    // Deepest generation 6: heads at 2 (sons of إبراهيم), 3 (6 − 3) and 4 (6 − 2).
    expect(d.branches.levels.map((l: { name: string; generation: number }) => [l.name, l.generation])).toEqual([['الأسر الكبرى', 2], ['الأسر الوسطى', 3], ['الأسر الصغرى', 4]]);
    expect(d.branches.levels.map((l: { list: { name: string; mine: boolean }[] }) => l.list.find(b => b.mine)?.name)).toEqual(['أسرة سعد', 'أسرة خالد', 'أسرة سلمان']);
  });

  it('owner\'s note 4: a guest sees his standing among all players and his family\'s rank, never another person', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const [c, sc] of [[cf, 1000], [cn, 1200], [ca, 1600]] as const) await play(c, 'color', sc);
    const r = await play(cf, 'color', 1400, { seed: 5 });
    const ch = (await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId })).body;
    const token = ch.link.split('/g/')[1];
    const v = (await http().post(`/api/games/guest/${token}/round`).send({ rules: 2, game: 'color', score: 1500, seed: 5 })).body;
    expect(v).toMatchObject({ abilityName: 'التركيز', standing: { betterThan: 75, players: 4 }, family: { name: 'أسرة سعد', rank: null, of: 0 } }); // note 5: his «أسرة» (#76: no family has three eligible players yet)
    expect(JSON.stringify(v)).not.toMatch(/نورة|عبدالله/);
  });

  it('owner\'s note 16: the 40–59 band has a positive name', () => {
    expect(BAND_NAME.middle).toBe('أهل الخبرة');
  });

  it('#76: أمل\'s case — one ability at 717 is not the full champion; the full ranking is the mean of three, open to the ability boards', async () => {
    const cf = await verified(ctx, 'fahd'), cn = await verified(ctx, 'noura'), ca = await verified(ctx, 'abdullah', 'إبراهيم');
    for (const c of [cf, cn, ca]) await optIn(c);
    for (let i = 0; i < 3; i++) await play(cn, 'matrix', 4800); // memory only, high
    await eligible(cf, { matrix: 2500, eagle: 2200, pattern: 900 }); // all three, lower
    await eligible(ca, { matrix: 3600, eagle: 3000, pattern: 1500 });
    const d = (await http().get('/api/games/champions').set('cookie', cf)).body;
    const all = d.perAbility[0], mem = d.perAbility.find((a: { ability: string }) => a.ability === 'memory');
    expect(all.month.top).toMatchObject({ name: 'عبدالله' });
    expect(all.ranking.of).toBe(2); // نورة is not in the full ranking
    expect(all.ranking.top.map((x: { name?: string }) => x.name)).not.toContain('نورة');
    expect(mem.month.top).toMatchObject({ name: 'نورة' }); // but leads memory
    const sum = (await http().get('/api/games').set('cookie', cn)).body;
    expect(sum.overall).toBeNull();
    expect(sum.fullMissing).toEqual(['attention', 'reasoning']);
    const mine = (await http().get('/api/games').set('cookie', cf)).body;
    const ab = Object.fromEntries(mine.abilities.map((a: { ability: string; index: number }) => [a.ability, a.index]));
    expect(mine.overall).toBe(Math.round((ab.memory + ab.attention + ab.reasoning) / 3));
  });

  it('#80: rounds before the fixed times are kept but never compared; an old app is asked to reload; an old challenge is not played', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().post('/api/games/rounds').set('cookie', cf).send({ game: 'matrix', score: 3000, seed: 1, clientId: 'old-client-0001' })).body).toEqual({ error: 'app_outdated' });
    const r = await play(cf, 'matrix', 3000, { seed: 4243 });
    const ch = (await http().post('/api/games/challenges').set('cookie', cf).send({ toPersonId: P().salman, roundId: r.body.roundId })).body;
    // Mark the challenger\'s round as one of the old ones (as migration 035 does to rounds before it).
    await ctx.pool.query('update game_round set rules = 1 where id = $1', [r.body.roundId]);
    expect((await http().post(`/api/games/challenges/${ch.id}/start`).set('cookie', cs)).body).toEqual({ error: 'challenge_outdated' });
    const sum = (await http().get('/api/games').set('cookie', cf)).body;
    expect(sum.games.find((g: { game: string }) => g.game === 'matrix').rounds).toBe(0); // not in the current indices
    expect(sum.olderRounds).toBe(1);
    expect(sum.achievements.find((a: { key: string }) => a.key === 'first').done).toBe(true); // what was done still counts
  });
});

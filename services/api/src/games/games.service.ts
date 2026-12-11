import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { normalizeName, splitLineageName } from '@qurba/arabic';
import { AccessService, kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { calledBy, titled } from '../kinship/address';
import { PolicyService, allowed, type Audience, type Subject } from '../policy/policy.service';
import { hiddenFrom } from '../policy/presence';
import { personOfAccount } from '../persons/persons';
import { InvitesService } from '../invites/invites.service';
import { appOrigin } from '../identity/mail';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { RateLimiter, type Limit } from '../identity/rate-limit';
import {
  ABILITIES, ABILITY_NAME, ABILITY_OF, BAND_MIN_PLAYERS, BAND_NAME, GAMES, GAME_NAME, POPULATION_MIN, abilityIndex, band, familyScore, fullIndex, PARTICIPATION_FULL, gameIndex,
  gregorianOf, MASTERY_MIN_ROUNDS, MODE, accuracyOf, achievements, mastery, maxShare, trend, populationIndex, priorIndex, validRound, championsAbilityIndex, championsAbilities, championsFullIndex, championsMonth, weekStart, type Ability, type Band, type Game,
} from './scoring';

// Qurba Games R1 (D-113 to D-117, docs/ux/GAMES-R1.md). Everything the games show about another person passes through
// visibleResults(): his results audience (Qorbaa's audiences; women default to mahrams and women), blocks both ways, and
// D-101 presence. Nothing here touches the tree, lineage or kinship titles beyond reading them.

const CHALLENGE_DAYS = 7;
const toAr = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);
type BranchLevels = { levels: { name: string; list: { name: string; personId: string; mine: boolean; score: number | null }[] }[] };
/** Owner's note 8: at each level, my «أسرة» against the best one. */
function branchCompare(b: BranchLevels) {
  return b.levels.map(l => {
    const mine = l.list.find(x => x.mine) ?? null, best = l.list.find(x => x.score !== null) ?? null;
    return { level: l.name, mine: mine && { name: mine.name, personId: mine.personId, score: mine.score }, best: best && { name: best.name, personId: best.personId, score: best.score } };
  }).filter(x => x.mine || x.best);
}
const LIMIT_CHALLENGES: Limit = { bucket: 'games:challenge', max: 30, windowMinutes: 24 * 60 };
const LIMIT_GUEST: Limit = { bucket: 'games:guest', max: 20, windowMinutes: 60 };
const bad = (error: string) => new BadRequestException({ error });

interface Me { accountId: string; personId: string; gender: 'm' | 'f'; kin: Kinship }
export interface Settings { resultsAudience: Audience; championsOptIn: boolean | null; acceptChallenges: boolean }
interface RoundRow { person_id: string; game: Game; score: number; score_pi: number; played_at: Date; mode: string }

/** A lost answer on a weak connection may start a challenge twice within this time. */
const START_GRACE_MS = 20_000;

@Injectable()
export class GamesService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  private async me(accountId: string): Promise<Me> {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(p.personId);
    if (!kin) throw new ForbiddenException({ error: 'no_person' });
    return { accountId, personId: p.personId, gender: p.gender, kin };
  }

  private async names(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const r = await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [ids]);
    return new Map(r.rows.map(x => [x.person_id, x.given]));
  }

  async settings(personId: string, gender?: 'm' | 'f'): Promise<Settings> {
    const r = await this.pool.query<{ results_audience: Audience | null; champions_opt_in: boolean | null; accept_challenges: boolean | null; gender: 'm' | 'f' }>(
      `select s.results_audience, s.champions_opt_in, s.accept_challenges, p.gender from person p left join game_setting s on s.person_id = p.id where p.id = $1`, [personId]);
    const x = r.rows[0];
    const g = gender ?? x?.gender ?? 'm';
    return { resultsAudience: x?.results_audience ?? (g === 'f' ? 'mahrams_women' : 'verified'), championsOptIn: x?.champions_opt_in ?? null, acceptChallenges: x?.accept_challenges ?? true };
  }

  async updateSettings(accountId: string, b: Record<string, unknown>): Promise<Settings> {
    const me = await this.me(accountId);
    const cur = await this.settings(me.personId, me.gender);
    const aud = b.resultsAudience ?? cur.resultsAudience;
    if (!['verified', 'close', 'mahrams_women', 'self'].includes(aud as string) || (aud === 'mahrams_women' && me.gender !== 'f')) throw bad('audience_invalid');
    const opt = b.championsOptIn === undefined ? cur.championsOptIn : b.championsOptIn;
    const acc = b.acceptChallenges === undefined ? cur.acceptChallenges : b.acceptChallenges;
    if ((opt !== null && typeof opt !== 'boolean') || typeof acc !== 'boolean') throw bad('settings_invalid');
    await this.pool.query(
      `insert into game_setting (person_id, results_audience, champions_opt_in, accept_challenges) values ($1, $2, $3, $4)
       on conflict (person_id) do update set results_audience = excluded.results_audience, champions_opt_in = excluded.champions_opt_in, accept_challenges = excluded.accept_challenges, updated_at = now()`,
      [me.personId, aud, opt, acc]);
    return this.settings(me.personId, me.gender);
  }

  /** May the viewer see this owner's game results? The policy rule with the results audience, plus D-101 presence. */
  private async visibleResults(me: Me, ownerIds: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    const ids = [...new Set(ownerIds)];
    if (!ids.length) return out;
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, ids);
    const r = await this.pool.query<{ id: string; account_id: string | null; gender: 'm' | 'f'; results_audience: Audience | null; blocked: boolean }>(
      `select p.id, p.account_id, p.gender, s.results_audience,
              exists (select 1 from block b where (b.blocker_account_id = p.account_id and b.blocked_account_id = $2) or (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)) as blocked
         from person p left join game_setting s on s.person_id = p.id where p.id = any($1::uuid[])`, [ids, me.accountId]);
    for (const x of r.rows) {
      if (x.id === me.personId) { out.add(x.id); continue; }
      if (hidden.has(x.id) || !me.kin.has(x.id)) continue;
      const aud = x.results_audience ?? (x.gender === 'f' ? 'mahrams_women' : 'verified');
      const subject: Subject = { personId: x.id, accountId: x.account_id, gender: x.gender, audiences: { profile: aud, media: aud, messaging: aud, phone: aud, city: aud } };
      if (allowed(me.kin, me.personId, me.gender, subject, 'profile', x.blocked)) out.add(x.id);
    }
    return out;
  }

  /** Score → index from the Qorbaa population once the game has POPULATION_MIN rounds, else the starting table. */
  async scoreIndex(game: Game, score: number): Promise<number> {
    const r = await this.pool.query<{ below: number; equal: number; total: number }>(
      `select count(*) filter (where score < $2)::int as below, count(*) filter (where score = $2)::int as equal, count(*)::int as total
         from game_round where game = $1 and rules = 2 and played_at > now() - interval '365 days'`, [game, score]);
    const x = r.rows[0]!;
    return x.total >= POPULATION_MIN ? populationIndex(x.below, x.equal, x.total) : priorIndex(game, score);
  }

  /** #71 D9: on what the index rests: the Qorbaa rounds (a real rank) or the starting table (an estimate). */
  async indexBasis(game: Game): Promise<{ basis: 'population' | 'starting'; sample: number }> {
    const n = (await this.pool.query<{ n: number }>(`select count(*)::int as n from game_round where game = $1 and rules = 2 and played_at > now() - interval '365 days'`, [game])).rows[0]!.n;
    return { basis: n >= POPULATION_MIN ? 'population' : 'starting', sample: n };
  }

  private async challengeWins(personId: string): Promise<number> {
    return (await this.pool.query<{ n: number }>(
      `select count(*)::int as n from game_challenge c join game_round f on f.id = c.from_round_id join game_round t on t.id = c.to_round_id
        where (c.to_person_id = $1 and t.score > f.score) or (c.from_person_id = $1 and f.score > t.score)`, [personId])).rows[0]!.n;
  }

  /** A guest round played before he joined becomes his (D-117), once. */
  private async importGuestRounds(me: Me): Promise<void> {
    const r = await this.pool.query<{ id: string; game: Game; seed: number; guest_score: number; guest_detail: unknown; guest_played_at: Date }>(
      `select id, game, seed, guest_score, guest_detail, guest_played_at from game_challenge
        where to_person_id = $1 and guest_score is not null and not guest_imported`, [me.personId]);
    for (const c of r.rows) {
      const pi = await this.scoreIndex(c.game, c.guest_score);
      await tx(this.pool, async q => {
        const ins = await q.query<{ id: string }>(
          `insert into game_round (person_id, account_id, game, mode, seed, score, detail, score_pi, challenge_id, played_at, client_id)
           values ($1, $2, $3, 'guest', $4, $5, $6, $7, $8, $9, $10) on conflict (person_id, client_id) do nothing returning id`,
          [me.personId, me.accountId, c.game, c.seed, c.guest_score, c.guest_detail ?? {}, pi, c.id, c.guest_played_at, `guest:${c.id}`]);
        await q.query('update game_challenge set guest_imported = true, to_round_id = coalesce(to_round_id, $2) where id = $1', [c.id, ins.rows[0]?.id ?? null]);
      });
    }
  }

  private async myRounds(personId: string): Promise<RoundRow[]> {
    return (await this.pool.query<RoundRow>('select person_id, game, score, score_pi, played_at, mode from game_round where person_id = $1 and rules = 2 order by played_at', [personId])).rows;
  }

  private profileOf(rounds: RoundRow[]) {
    const games = GAMES.map(g => {
      const rs = rounds.filter(r => r.game === g);
      return { game: g, rounds: rs.length, index: gameIndex(rs.map(r => r.score_pi)), best: rs.length ? Math.max(...rs.map(r => r.score)) : null, history: rs.slice(-6).map(r => r.score_pi), last: rs.at(-1)?.played_at ?? null };
    });
    const abilities = ABILITIES.map(a => {
      const gs = games.filter(g => ABILITY_OF[g.game] === a);
      const rounds = gs.reduce((n, g) => n + g.rounds, 0);
      return { ability: a, index: abilityIndex(gs), rounds, roundsNeeded: Math.max(0, 3 - rounds) };
    });
    // #76: the full score only when all three abilities are measured; the abilities still missing are named.
    const overall = fullIndex(abilities.map(a => a.index));
    const missing = abilities.filter(a => a.index === null).map(a => a.ability);
    return { games, abilities, overall, fullMissing: missing };
  }

  /**
   * «تمرين اليوم»: one game per ability (variety kept), the weakest ability first (#71 E13), and in each ability the game
   * played least recently, so the same round is not repeated. Optional; no streak (D-113). Any game stays free to play.
   */
  private workout(prof: ReturnType<GamesService['profileOf']>): Game[] {
    const order = [...ABILITIES].sort((a, b) => (prof.abilities.find(x => x.ability === a)!.index ?? -1) - (prof.abilities.find(x => x.ability === b)!.index ?? -1));
    return order.map(a => prof.games.filter(g => ABILITY_OF[g.game] === a).sort((x, y) => (x.last?.getTime() ?? 0) - (y.last?.getTime() ?? 0))[0]!.game);
  }

  async summary(accountId: string) {
    const me = await this.me(accountId);
    await this.importGuestRounds(me);
    const rounds = await this.myRounds(me.personId);
    const prof = this.profileOf(rounds);
    const wins = await this.challengeWins(me.personId);
    return {
      ...prof, firstVisit: rounds.length === 0,
      // #71 D11: mastery of each game and the achievements, from the games only.
      mastery: Object.fromEntries(prof.games.map(g => [g.game, g.rounds >= MASTERY_MIN_ROUNDS ? mastery(g.index) : null])),
      // Achievements are about what was done, so rounds played before the fixed times (#80) still count.
      achievements: achievements((await this.pool.query<RoundRow>('select person_id, game, score, score_pi, played_at, mode from game_round where person_id = $1 order by played_at', [me.personId])).rows, wins),
      olderRounds: (await this.pool.query<{ n: number }>('select count(*)::int as n from game_round where person_id = $1 and rules <> 2', [me.personId])).rows[0]!.n,
      weakest: prof.abilities.every(a => a.index === null) ? null : [...prof.abilities].filter(a => a.index !== null).sort((a, b) => a.index! - b.index!)[0]!.ability,
      workout: this.workout(prof).map(g => ({ game: g, done: rounds.some(r => r.game === g && r.played_at >= new Date(Date.now() - 18 * 3600_000)) })),
      challenges: await this.challengeList(me),
      settings: await this.settings(me.personId, me.gender),
    };
  }

  /** Store a finished round and return what the results screen needs. */
  async submit(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const game = b.game, score = b.score, seed = Number(b.seed);
    if (!validRound(game, score) || !Number.isInteger(seed)) throw bad('round_invalid');
    // #80: a round from an app that predates the fixed times is not stored as a timed one; the page must be reloaded.
    if (b.rules !== 2) throw new ConflictException({ error: 'app_outdated' });
    const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(b.clientId) ? b.clientId : null;
    const detail = b.detail && typeof b.detail === 'object' && JSON.stringify(b.detail).length < 2000 ? b.detail : {};
    const challengeId = typeof b.challengeId === 'string' && /^[0-9a-f-]{36}$/.test(b.challengeId) ? b.challengeId : null;
    const beforeRounds = await this.myRounds(me.personId);
    // Achievements count every round, also those before the fixed times (#80).
    const allRounds = async () => (await this.pool.query<RoundRow>('select person_id, game, score, score_pi, played_at, mode from game_round where person_id = $1 order by played_at', [me.personId])).rows;
    const allBefore = await allRounds();
    const before = this.profileOf(beforeRounds);
    const pi = await this.scoreIndex(game, score as number);
    const id = await tx(this.pool, async c => {
      let ch: { from_account_id: string; seed: number; to_round_id: string | null; expires_at: Date; game: string } | undefined;
      if (challengeId) {
        ch = (await c.query('select from_account_id, seed, to_round_id, expires_at, game from game_challenge where id = $1 and to_person_id = $2 for update', [challengeId, me.personId])).rows[0];
        if (!ch) throw new NotFoundException();
        if (ch.to_round_id) throw new ConflictException({ error: 'challenge_played' });
        if (ch.expires_at < new Date()) throw new ConflictException({ error: 'challenge_expired' });
        if (ch.seed !== seed || ch.game !== game) throw bad('round_invalid');
      }
      const ins = await c.query<{ id: string }>(
        `insert into game_round (person_id, account_id, game, mode, seed, score, detail, score_pi, client_id, challenge_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (person_id, client_id) do nothing returning id`,
        [me.personId, accountId, game, challengeId ? 'challenge' : 'solo', seed, score, detail, pi, clientId, challengeId]);
      const rid = ins.rows[0]?.id ?? (await c.query<{ id: string }>('select id from game_round where person_id = $1 and client_id = $2', [me.personId, clientId])).rows[0]!.id;
      if (ch) {
        await c.query('update game_challenge set to_round_id = $2 where id = $1', [challengeId, rid]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'game_challenge_done', $2, $3) on conflict (account_id, dedupe_key) do nothing`,
          [ch.from_account_id, `challenge:${challengeId}`, `gcd:${challengeId}`]);
      }
      return rid;
    });
    const afterRounds = await this.myRounds(me.personId);
    const after = this.profileOf(afterRounds);
    const wins = await this.challengeWins(me.personId);
    const achBefore = new Set(achievements(allBefore, wins).filter(a => a.done).map(a => a.key));
    const basis = await this.indexBasis(game);
    const g = after.games.find(x => x.game === game)!, gb = before.games.find(x => x.game === game)!;
    const ab = after.abilities.find(a => a.ability === ABILITY_OF[game])!;
    const settings = await this.settings(me.personId, me.gender);
    const champs = await this.championsData(me);
    const fam = champs.perGame.find(x => x.game === game)?.top ?? null;
    // Owner's note 8 (2026-11-17): after a round, the comparison is about this game and about the family's branches.
    const monthGame = champs.monthRounds.filter(r => r.game === game);
    const myMonthBest = monthGame.filter(r => r.person_id === me.personId).reduce<number | null>((m, r) => (m === null || r.score > m ? r.score : m), null);
    const branches = await this.branches(me, champs.monthRounds);
    return {
      roundId: id, game, score, scoreIndex: pi, newBest: gb.best !== null && (score as number) > gb.best, firstRound: gb.rounds === 0,
      history: g.history, gameIndex: g.index, ability: { ability: ab.ability, index: ab.index, roundsNeeded: ab.roundsNeeded, before: before.abilities.find(a => a.ability === ab.ability)!.index },
      familyBest: fam && !('hidden' in fam) && fam.personId !== me.personId ? fam : null, askOptIn: settings.championsOptIn === null,
      compare: { game, name: GAME_NAME[game], mine: myMonthBest, best: fam, branches: branches ? branchCompare(branches) : [] },
      // #71 D9–D11: each number for what it is, the best before this round, the direction, mastery and what was earned.
      measure: {
        mode: MODE[game].mode, accuracy: accuracyOf(game, detail), maxShare: maxShare(game, score as number), index: pi,
        basis: basis.basis, percentile: basis.basis === 'population' ? Math.round(pi / 10) : null,
      },
      previousBest: gb.best, trend: trend(g.history),
      mastery: g.rounds >= MASTERY_MIN_ROUNDS ? mastery(g.index) : null, masteryBefore: gb.rounds >= MASTERY_MIN_ROUNDS ? mastery(gb.index) : null,
      newAchievements: achievements(await allRounds(), wins).filter(a => a.done && !achBefore.has(a.key)).map(a => ({ key: a.key, name: a.name, hint: a.hint })),
    };
  }

  // ───────────── Champions (D-116) ─────────────

  private async championsData(me: Me) {
    const { start: since, end } = championsMonth();
    const inMonth = (r: RoundRow) => r.played_at >= since && r.played_at < end;
    const kinIds = kinNodes(me.kin, me.personId);
    const groupRows = kinIds.length ? (await this.pool.query<{ person_id: string; group_id: string }>(
      `select m.person_id, coalesce(g.merged_into, g.id) as group_id
         from membership m join person p on p.id = m.person_id join kin_group g on g.id = m.group_id left join kin_group c on c.id = g.merged_into
        where p.id = any($1::uuid[]) and p.removed_at is null and m.basis = 'lineage' and m.status = 'active' and g.kind = 'family'
          and g.archived_at is null and c.archived_at is null`, [kinIds])).rows : [];
    const groupsOf = new Map<string, Set<string>>(), groupSize = new Map<string, number>();
    for (const r of groupRows) {
      if (!me.kin.has(r.person_id)) continue;
      const set = groupsOf.get(r.person_id) ?? new Set<string>();
      if (!set.has(r.group_id)) groupSize.set(r.group_id, (groupSize.get(r.group_id) ?? 0) + 1);
      set.add(r.group_id); groupsOf.set(r.person_id, set);
    }
    const maleFather = (x: string) => me.kin.parents(x).find(p => me.kin.male(p));
    let famId: string | null = null;
    for (let x: string | undefined = me.personId, n = 0; x && n < 60 && !famId; x = maleFather(x), n++) {
      const gs = [...(groupsOf.get(x) ?? [])];
      if (gs.length) famId = gs.sort((a, b) => (groupSize.get(b) ?? 0) - (groupSize.get(a) ?? 0) || a.localeCompare(b))[0]!;
    }
    const memo = new Map<string, boolean>();
    const inFamily = (x: string, depth = 0): boolean => {
      if (x === me.personId) return true;
      const known = memo.get(x); if (known !== undefined) return known;
      const gs = groupsOf.get(x);
      let v = false;
      if (gs) v = !!famId && gs.has(famId);
      else if (depth < 60) { const f = maleFather(x); v = !!f && inFamily(f, depth + 1); }
      memo.set(x, v); return v;
    };
    const scopedKinIds = kinIds.filter(id => inFamily(id));
    const rounds = scopedKinIds.length ? (await this.pool.query<RoundRow & { opt: boolean | null }>(
      `select r.person_id, r.game, r.score, r.score_pi, r.played_at, r.mode, s.champions_opt_in as opt
         from game_round r join person p on p.id = r.person_id left join game_setting s on s.person_id = r.person_id
        where p.id = any($1::uuid[]) and p.removed_at is null
          and r.mode <> 'guest' and r.rules = 2 and r.played_at < $2`, [scopedKinIds, end])).rows : [];
    const optIn = new Set(rounds.filter(r => r.opt).map(r => r.person_id));
    const visible = await this.visibleResults(me, [...optIn]);
    const names = await this.names([...optIn]);
    const who = (id: string) => ({ personId: id, name: names.get(id) ?? '', title: id === me.personId ? 'أنت' : me.kin.title(me.personId, id) ?? 'قريبك' });
    const perGame = GAMES.map(game => {
      const month = rounds.filter(r => r.game === game && inMonth(r) && optIn.has(r.person_id));
      let top: (ReturnType<typeof who> & { score: number }) | { hidden: true } | null = null;
      if (month.length) {
        const best = month.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.played_at < a.played_at) ? b : a));
        top = visible.has(best.person_id) ? { ...who(best.person_id), score: best.score } : { hidden: true };
      }
      let improved: (ReturnType<typeof who> & { rise: number }) | { hidden: true } | null = null;
      let bestRise = 0, bestId: string | null = null;
      for (const id of new Set(month.map(r => r.person_id))) {
        const mine = rounds.filter(r => r.person_id === id && r.game === game);
        const prior = mine.filter(r => r.played_at < since);
        if (prior.length < 3) continue;
        const rise = gameIndex(mine.map(r => r.score_pi))! - gameIndex(prior.map(r => r.score_pi))!;
        if (rise > bestRise) { bestRise = rise; bestId = id; }
      }
      if (bestId) improved = visible.has(bestId) ? { ...who(bestId), rise: bestRise } : { hidden: true };
      return { game, name: GAME_NAME[game], top, improved };
    });
    const monthRounds = rounds.filter(inMonth);
    // Owner's notes 17 and 18, then 6 and 7 (2026-11-17): the full score across the three abilities first, then each
    // ability; this month and overall; and where I stand against the best. Every index counts from the first round
    // («عمومًا» used to wait for three rounds per ability and showed nobody).
    const abilityOf = (rs: RoundRow[], a: Ability) => championsAbilityIndex(GAMES.filter(g => ABILITY_OF[g] === a).map(g => { const x = rs.filter(r => r.game === g); return { index: gameIndex(x.map(r => r.score_pi)), rounds: x.length }; }));
    // #76: the full score is cumulative and needs all three abilities; this month's full ranking takes it for those who
    // played at least one valid round this month. Owner's report of 2026-11-24: the three abilities are the ones the
    // ability boards of this page show (from the first round), so a player shown in all three has a full score here.
    const fullOf = new Map<string, number | null>();
    const fullFor = (id: string) => { if (!fullOf.has(id)) fullOf.set(id, championsFullIndex(rounds.filter(r => r.person_id === id))); return fullOf.get(id)!; };
    const scoreOf = (rs: RoundRow[], key: Ability | 'all'): number | null => {
      if (key !== 'all') return abilityOf(rs, key);
      return championsFullIndex(rs);
    };
    const inGroup = (r: RoundRow, key: Ability | 'all') => key === 'all' || ABILITY_OF[r.game] === key;
    const people = [...new Set(rounds.map(r => r.person_id))];
    // D-127: the best beside me: this month's ranking (the first five, then my place among everyone ranked). Others
    // appear only if they opted in to the champions and their results are visible to me; otherwise «hidden».
    const rank = (val: (id: string, which: 'month') => number | null) => {
      const ranked = people.filter(id => optIn.has(id) || id === me.personId).map(id => ({ id, v: val(id, 'month') }))
        .filter((x): x is { id: string; v: number } => x.v !== null).sort((x, y) => y.v - x.v);
      const at = ranked.findIndex(x => x.id === me.personId);
      return {
        of: ranked.length, mine: at >= 0 ? at + 1 : null,
        top: ranked.slice(0, 5).map(x => (x.id === me.personId ? { ...who(x.id), value: x.v, me: true } : visible.has(x.id) ? { ...who(x.id), value: x.v } : { hidden: true as const, value: x.v })),
      };
    };
    const myAbilities = championsAbilities(rounds.filter(r => r.person_id === me.personId));
    const myMissing = ABILITIES.filter(a => myAbilities[a] === null);
    const perAbility = (['all', ...ABILITIES] as const).map(a => {
      const val = (id: string, which: 'month' | 'overall' | 'before') => {
        const mine = rounds.filter(r => r.person_id === id);
        if (a === 'all') {
          if (which === 'overall') return fullFor(id);
          if (which === 'month') return mine.some(inMonth) ? fullFor(id) : null;
          return scoreOf(mine.filter(r => r.played_at < since), 'all');
        }
        return scoreOf(which === 'month' ? mine.filter(inMonth) : which === 'before' ? mine.filter(r => r.played_at < since) : mine, a);
      };
      const pick = (which: 'month' | 'overall') => {
        let best: { id: string; v: number } | null = null;
        for (const id of people) { if (!optIn.has(id)) continue; const v = val(id, which); if (v !== null && (!best || v > best.v)) best = { id, v }; }
        return best ? (visible.has(best.id) ? { ...who(best.id), value: best.v } : { hidden: true as const }) : null;
      };
      let rise: { id: string; v: number } | null = null;
      for (const id of people) {
        if (!optIn.has(id) || !rounds.some(r => r.person_id === id && inMonth(r) && inGroup(r, a))) continue;
        if (rounds.filter(r => r.person_id === id && r.played_at < since && inGroup(r, a)).length < 3) continue; // D-116: needs a history
        const b0 = val(id, 'before'), b1 = val(id, 'overall');
        if (b0 === null || b1 === null) continue;
        if (b1 - b0 > 0 && (!rise || b1 - b0 > rise.v)) rise = { id, v: b1 - b0 };
      }
      const month = { top: pick('month'), improved: rise ? (visible.has(rise.id) ? { ...who(rise.id), rise: rise.v } : { hidden: true as const }) : null };
      const myMonth = val(me.personId, 'month');
      return {
        ability: a, name: a === 'all' ? 'الدرجة الكاملة' : ABILITY_NAME[a],
        month, week: month,
        overall: { top: pick('overall') },
        me: { month: myMonth, week: myMonth, overall: val(me.personId, 'overall') },
        ranking: rank(val),
        ...(a === 'all' ? { eligibility: { needed: myMissing, note: 'يدخل ترتيب الدرجة الكاملة من له درجة في القدرات الثلاث (جولة واحدة على الأقل في كل قدرة)، وفي ترتيب الشهر من لعب منهم جولة واحدة على الأقل هذا الشهر.' } } : {}),
      };
    });
    return { since, end, perGame, perAbility, monthRounds };
  }

  async champions(accountId: string) {
    const me = await this.me(accountId);
    const { since, end, perGame, perAbility, monthRounds } = await this.championsData(me);
    const settings = await this.settings(me.personId, me.gender);
    const month = { start: since.toISOString(), end: end.toISOString() };
    return {
      month, week: month, // Keep the former wire keys for clients loaded before the release.
      perGame, perAbility, optIn: settings.championsOptIn,
      family: { rounds: monthRounds.length, players: new Set(monthRounds.map(r => r.person_id)).size },
      branches: await this.branches(me, monthRounds),
      bands: await this.bands(me, monthRounds),
    };
  }

  /**
   * «الأسر» in three levels (owner's note 5, 2026-11-17; D-122). A «أسرة» is a man and his descendants through his sons.
   * - الأسر الكبرى: the lines of the furthest grandfather's sons;
   * - الأسر الوسطى: headed by men of generation (deepest − 3);
   * - الأسر الصغرى: headed by men of generation (deepest − 2), a man, his children and grandchildren.
   * Generations are counted from the grandfather (1). A level that falls on or above the first is dropped, so a short
   * tree shows one or two levels. Each scored by familyScore (#76).
   */
  private async branches(me: Me, monthRounds: RoundRow[]) {
    // Owner's report of 2026-11-24 («ثلاثة لعبوا من أسرة واحدة ومع ذلك لم تظهر الأسرة»): who belongs to the family is
    // read from the whole tree, not only from one membership row. Every lineage family of each person in my tree, an
    // archived family left out and a merged one read as the family it was merged into.
    const kinIds = kinNodes(me.kin, me.personId);
    if (!kinIds.length) return null;
    const people = (await this.pool.query<{ id: string; joined: boolean }>(
      'select id, account_id is not null as joined from person where id = any($1::uuid[]) and removed_at is null', [kinIds])).rows;
    const groupRows = (await this.pool.query<{ person_id: string; group_id: string; name: string }>(
      `select m.person_id, coalesce(g.merged_into, g.id) as group_id, coalesce(c.name, g.name) as name
         from membership m join person p on p.id = m.person_id join kin_group g on g.id = m.group_id left join kin_group c on c.id = g.merged_into
        where p.id = any($1::uuid[]) and p.removed_at is null and m.basis = 'lineage' and g.kind = 'family'
          and g.archived_at is null and c.archived_at is null`, [kinIds])).rows;
    const groupsOf = new Map<string, Set<string>>(), groupName = new Map<string, string>(), groupSize = new Map<string, number>();
    for (const r of groupRows) {
      if (!me.kin.has(r.person_id)) continue;
      const set = groupsOf.get(r.person_id) ?? new Set<string>();
      if (!set.has(r.group_id)) groupSize.set(r.group_id, (groupSize.get(r.group_id) ?? 0) + 1);
      set.add(r.group_id); groupsOf.set(r.person_id, set); groupName.set(r.group_id, r.name);
    }
    const maleFather = (x: string) => me.kin.parents(x).find(p => me.kin.male(p));
    // My family: my own lineage family (the one with most people in my tree if a former own tree left me two), or, when
    // the membership stayed on a linked copy, the family of my nearest forefather who has one.
    let famId: string | null = null;
    for (let x: string | undefined = me.personId, n = 0; x && n < 60 && !famId; x = maleFather(x), n++) {
      const gs = [...(groupsOf.get(x) ?? [])];
      if (gs.length) famId = gs.sort((a, b) => (groupSize.get(b) ?? 0) - (groupSize.get(a) ?? 0) || a.localeCompare(b))[0]!;
    }
    if (!famId) return null;
    const fam = { group_id: famId, name: groupName.get(famId)! };
    // In this family: its members, and a man or woman with no lineage family at all whose father is in it (a linked
    // person whose membership stayed on the copy, or a forefather recorded without one). A person of another family
    // never counts.
    const memo = new Map<string, boolean>();
    const inFamily = (x: string, depth = 0): boolean => {
      const known = memo.get(x); if (known !== undefined) return known;
      const gs = groupsOf.get(x);
      let v = false;
      if (gs) v = gs.has(famId!);
      else if (depth < 60) { const f = maleFather(x); v = !!f && inFamily(f, depth + 1); }
      memo.set(x, v); return v;
    };
    const members = people.filter(p => inFamily(p.id)).map(p => ({ person_id: p.id, joined: p.joined }));
    const inFam = new Set(members.map(m => m.person_id));
    const fatherOf = (x: string) => { const f = maleFather(x); return f && inFam.has(f) ? f : undefined; };
    const chainOf = new Map<string, string[]>();
    const chain = (x: string) => { let c = chainOf.get(x); if (!c) { c = [x]; for (let f = fatherOf(x), n = 0; f && n < 60; f = fatherOf(f), n++) c.push(f); chainOf.set(x, c); } return c; };
    const tops = new Map<string, number>();
    for (const m of members) { const t = chain(m.person_id).at(-1)!; tops.set(t, (tops.get(t) ?? 0) + 1); }
    const founder = [...tops.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!founder) return null;
    const gen = (x: string) => (chain(x).at(-1) === founder ? chain(x).length : 0);
    const deepest = Math.max(...members.map(m => gen(m.person_id)));
    const heads = [...new Set([2, deepest - 3, deepest - 2].filter(h => h >= 2))].sort((a, b) => a - b);
    const LEVEL = ['الأسر الكبرى', 'الأسر الوسطى', 'الأسر الصغرى'];
    // #76: each member counts once, with his cumulative full index, if he is eligible and played this month.
    const activeIds = [...new Set(monthRounds.filter(r => inFam.has(r.person_id)).map(r => r.person_id))];
    const allRounds = activeIds.length ? (await this.pool.query<RoundRow>(`select person_id, game, score, score_pi, played_at, mode from game_round where person_id = any($1::uuid[]) and mode <> 'guest' and rules = 2 order by played_at`, [activeIds])).rows : [];
    const byPlayer = new Map<string, number>();
    for (const id of activeIds) { const f = championsFullIndex(allRounds.filter(r => r.person_id === id)); if (f !== null) byPlayer.set(id, f); }
    const names = await this.names([founder]);
    const levels = [];
    for (const [i, h] of heads.entries()) {
      // The head of x's «أسرة» at this level: his ancestor (or himself) in generation h.
      const headOf = (x: string): string | null => { const g = gen(x); return g >= h ? chain(x)[g - h]! : null; };
      const joined = new Map<string, number>(), monthly = new Map<string, number[]>();
      for (const m of members) if (m.joined) { const b = headOf(m.person_id); if (b) joined.set(b, (joined.get(b) ?? 0) + 1); }
      for (const [pid, f] of byPlayer) { const b = headOf(pid); if (b) monthly.set(b, [...(monthly.get(b) ?? []), f]); }
      const ids = [...new Set([...joined.keys(), ...monthly.keys()])];
      const nm = await this.names(ids);
      const myHead = headOf(me.personId);
      const list = ids.map(x => { const f = familyScore(monthly.get(x) ?? []); return { personId: x, name: `أسرة ${nm.get(x) ?? ''}`, mine: x === myHead, players: monthly.get(x)?.length ?? 0, joined: joined.get(x) ?? 0, score: f?.score ?? null, strength: f?.strength ?? null, participation: f?.participation ?? null }; })
        .filter(b => b.joined > 0 || b.players > 0)
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.players - a.players);
      const name = heads.length === 1 ? 'الأسر' : i === 0 ? LEVEL[0]! : i === heads.length - 1 ? LEVEL[2]! : LEVEL[1]!;
      const about = h === 2 ? `أسر أبناء الجد ${names.get(founder) ?? ''}` : `رأس كل أسرة من الجيل ${toAr(h)} من الجد ${names.get(founder) ?? ''}`;
      levels.push({ key: `g${h}`, name, about, generation: h, list });
    }
    return { family: fam.name, levels, list: levels[0]?.list ?? [], participationFull: PARTICIPATION_FULL, formula: 'درجة الأسرة من ١٠٠٠ = ٩٠٪ القوة + ١٠٪ المشاركة. القوة: متوسط أعلى ثلاث درجات كاملة لأفرادها المؤهلين الذين لعبوا هذا الشهر. المشاركة: عدد هؤلاء من ٨ (ولا تزيد بعد ٨، أيًّا كان حجم الأسرة). المؤهل من له درجة في القدرات الثلاث (جولة واحدة على الأقل في كل قدرة). تدخل الأسرة الترتيب حين يكون فيها ثلاثة مؤهلون لعبوا هذا الشهر. الأسرة رجل وذريته عبر أبنائه؛ الكبرى لأبناء الجد، والصغرى لرجل وأبنائه وأحفاده.' };
  }

  /** Champions by age band (D-116): only people whose birth year the viewer may see, by its profile audience. */
  private async bands(me: Me, monthRounds: RoundRow[]) {
    const opt = (await this.pool.query<{ person_id: string }>('select person_id from game_setting where champions_opt_in and person_id = any($1::uuid[])', [[...new Set(monthRounds.map(r => r.person_id))]])).rows.map(r => r.person_id);
    const vis = await this.visibleResults(me, opt);
    const births = (await this.pool.query<{ id: string; birth_year: number | null; birth_calendar: string | null }>('select id, birth_year, birth_calendar from person where id = any($1::uuid[])', [[...vis]])).rows;
    const bandOf = new Map<string, Band>();
    for (const b of births) {
      if (!b.birth_year) continue;
      if (b.id !== me.personId && !(await this.policy.visible(me.personId, b.id, ['profile'])).has('profile')) continue;
      const x = band(gregorianOf(b.birth_year, b.birth_calendar)); if (x) bandOf.set(b.id, x);
    }
    const names = await this.names([...bandOf.keys()]);
    return (Object.keys(BAND_NAME) as Band[]).map(bd => {
      const rs = monthRounds.filter(r => bandOf.get(r.person_id) === bd);
      const perGame = GAMES.map(game => {
        const g = rs.filter(r => r.game === game); if (!g.length) return { game, top: null };
        const best = g.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.played_at < a.played_at) ? b : a));
        return { game, top: { personId: best.person_id, name: names.get(best.person_id) ?? '', title: best.person_id === me.personId ? 'أنت' : me.kin.title(me.personId, best.person_id) ?? 'قريبك', score: best.score } };
      });
      return { band: bd, name: BAND_NAME[bd], players: new Set(rs.map(r => r.person_id)).size, perGame };
    });
  }

  /** «قدراتي» with Peak's comparison to the age band, shown only when the band has BAND_MIN_PLAYERS players. */
  async abilities(accountId: string) {
    const me = await this.me(accountId);
    const prof = this.profileOf(await this.myRounds(me.personId));
    const mine = (await this.pool.query<{ birth_year: number | null; birth_calendar: string | null }>('select birth_year, birth_calendar from person where id = $1', [me.personId])).rows[0];
    const myBand = band(mine?.birth_year ? gregorianOf(mine.birth_year, mine.birth_calendar) : null);
    let compare: Record<Ability, number | null> | null = null;
    if (myBand) {
      const all = (await this.pool.query<{ person_id: string; game: Game; score_pi: number; birth_year: number; birth_calendar: string | null }>(
        `select r.person_id, r.game, r.score_pi, p.birth_year, p.birth_calendar from game_round r join person p on p.id = r.person_id
          where p.birth_year is not null and r.rules = 2 and r.played_at > now() - interval '180 days' order by r.played_at`)).rows
        .filter(r => band(gregorianOf(r.birth_year, r.birth_calendar)) === myBand);
      const people = new Map<string, RoundRow[]>();
      for (const r of all) people.set(r.person_id, [...(people.get(r.person_id) ?? []), { ...r, score: 0, played_at: new Date(), mode: 'solo' }]);
      if (people.size >= BAND_MIN_PLAYERS) {
        compare = { memory: null, attention: null, reasoning: null };
        for (const a of ABILITIES) {
          const mineA = prof.abilities.find(x => x.ability === a)!.index;
          if (mineA === null) continue;
          const others = [...people.values()].map(rs => this.profileOf(rs).abilities.find(x => x.ability === a)!.index).filter((x): x is number => x !== null);
          if (others.length >= BAND_MIN_PLAYERS) compare[a] = Math.round(100 * others.filter(x => x < mineA).length / others.length);
        }
      }
    }
    return { ...prof, band: myBand ? BAND_NAME[myBand] : null, compare, settings: await this.settings(me.personId, me.gender) };
  }

  // ───────────── Challenges (asynchronous, D-117) ─────────────

  /** Relatives to challenge: other generations first; women only where D-101 lets the viewer see them. */
  async relatives(accountId: string, query?: unknown) {
    const me = await this.me(accountId);
    const relatives = await this.challengeable(me);
    const term = normalizeName(typeof query === 'string' ? query.slice(0, 80) : '');
    if (!term) return relatives.slice(0, 300);

    const lineage = splitLineageName(term).join(' ');
    const fathers = new Map<string, string>();
    // Only look up fathers after the candidate list has passed the visibility checks.
    for (const r of relatives) {
      const father = me.kin.parents(r.personId).find(id => me.kin.male(id));
      if (father && lineage.startsWith(`${normalizeName(r.name)} `)) fathers.set(r.personId, father);
    }
    const visibleNames = fathers.size ? (await this.pool.query<{ id: string; given: string }>(
      `select p.id, n.given from person p join person_name n on n.person_id = p.id
        where p.id = any($1::uuid[]) and p.removed_at is null
          and not exists (select 1 from block b
            where (b.blocker_account_id = p.account_id and b.blocked_account_id = $2)
               or (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id))`,
      [[...new Set(fathers.values())], accountId])).rows : [];
    const names = new Map(visibleNames.map(r => [r.id, normalizeName(r.given)]));
    return relatives.filter(r => {
      if (normalizeName(r.name).includes(term) || normalizeName(r.title).includes(term)) return true;
      const father = names.get(fathers.get(r.personId) ?? '');
      return !!father && `${normalizeName(r.name)} ${father}`.startsWith(lineage);
    }).slice(0, 300);
  }

  private async challengeable(me: Me, recipient?: string) {
    const gen = new Map<string, number>([[me.personId, 0]]);
    const q = [me.personId];
    while (q.length && gen.size < 4000) {
      const x = q.shift()!, g = gen.get(x)!;
      // Owner, 2026-11-25: no generation limit. It stopped the walk at the 5th grandfather, so a cousin who meets the user
      // at the 6th was never reached. The walk goes closest first and stops at 4000 people.
      for (const p of me.kin.parents(x)) if (!gen.has(p)) { gen.set(p, g - 1); q.push(p); }
      for (const c of me.kin.children(x)) if (!gen.has(c)) { gen.set(c, g + 1); q.push(c); }
      for (const m of me.kin.marriages(x)) if (!m.ended && !gen.has(m.spouse)) { gen.set(m.spouse, g); q.push(m.spouse); }
    }
    gen.delete(me.personId);
    const ids = recipient ? (gen.has(recipient) ? [recipient] : []) : [...gen.keys()];
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, ids);
    const closeIds = ids.filter(i => !hidden.has(i) && me.kin.close(me.personId, i));
    const r = await this.pool.query<{ id: string; given: string; joined: boolean; life_status: string; birth_year: number | null; birth_calendar: string | null; accept: boolean | null }>(
      `select p.id, pn.given, p.account_id is not null as joined, p.life_status, p.birth_year, p.birth_calendar, s.accept_challenges as accept
         from person p join person_name pn on pn.person_id = p.id left join game_setting s on s.person_id = p.id
        where p.id = any($1::uuid[]) and p.removed_at is null and p.life_status <> 'deceased'
          and (${SAME_LINEAGE_FAMILY_SQL('p.id', '$3::uuid')} or p.id = any($4::uuid[]))
          and not exists (select 1 from block b where p.account_id is not null and ((b.blocker_account_id = p.account_id and b.blocked_account_id = $2) or (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)))`,
      [ids.filter(i => !hidden.has(i)), me.accountId, me.personId, closeIds]);
    const minor = (y: number | null, c: string | null) => !!y && new Date().getUTCFullYear() - gregorianOf(y, c) < 18;
    return r.rows
      .filter(x => x.joined ? x.accept !== false : !minor(x.birth_year, x.birth_calendar))
      .map(x => ({ personId: x.id, name: x.given, title: me.kin.title(me.personId, x.id) ?? 'قريبك', joined: x.joined, generation: gen.get(x.id)! }))
      .sort((a, b) => Number(b.generation !== 0) - Number(a.generation !== 0) || Math.abs(a.generation) - Math.abs(b.generation) || Number(b.joined) - Number(a.joined)
        || (me.kin.degree(me.personId, a.personId) ?? 99) - (me.kin.degree(me.personId, b.personId) ?? 99));
  }

  async challenge(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const to = typeof b.toPersonId === 'string' ? b.toPersonId : '', roundId = typeof b.roundId === 'string' ? b.roundId : '';
    if (!/^[0-9a-f-]{36}$/.test(to) || !/^[0-9a-f-]{36}$/.test(roundId) || to === me.personId) throw bad('challenge_invalid');
    const round = (await this.pool.query<{ game: Game; seed: number; score: number }>(
      `select game, seed, score from game_round where id = $1 and person_id = $2 and rules = 2 and played_at > now() - interval '1 day'`, [roundId, me.personId])).rows[0];
    if (!round) throw bad('round_invalid');
    const [allowedTo] = await this.challengeable(me, to);
    if (!allowedTo) throw new ForbiddenException({ error: 'not_challengeable' });
    await this.limiter.consume(LIMIT_CHALLENGES, me.personId);
    const token = allowedTo.joined ? null : newToken();
    const id = await tx(this.pool, async c => {
      const ins = await c.query<{ id: string }>(
        `insert into game_challenge (from_person_id, from_account_id, to_person_id, game, seed, from_round_id, guest_token_hash, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8)) returning id`,
        [me.personId, accountId, to, round.game, round.seed, roundId, token ? hashToken(token) : null, CHALLENGE_DAYS]);
      if (allowedTo.joined) {
        const acc = (await c.query<{ account_id: string }>('select account_id from person where id = $1', [to])).rows[0]!.account_id;
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'game_challenge', $2, $3)`, [acc, `challenge:${ins.rows[0]!.id}`, `gc:${ins.rows[0]!.id}`]);
      }
      return ins.rows[0]!.id;
    });
    const myName = (await this.names([me.personId])).get(me.personId) ?? '';
    const link = token ? `${appOrigin()}/g/${token}` : `${appOrigin()}/games/challenge/${id}`;
    // D-121: «ابن عمي فهد، … — ابن عمك خالد»: each named by the kinship between them.
    const text = `${calledBy(me.kin, me.personId, to, allowedTo.name)}، لعبتُ «${GAME_NAME[round.game]}» في قُربى وأحرزت ${round.score.toLocaleString('ar-SA')}. هل تغلبني؟ العب الجولة نفسها من هنا: ${link} — ${titled(me.kin, to, me.personId, myName)}`;
    return { id, joined: allowedTo.joined, link, text };
  }

  private async challengeList(me: Me) {
    const r = await this.pool.query<{ id: string; from_person_id: string; to_person_id: string; game: Game; created_at: Date; expires_at: Date; from_score: number; to_score: number | null; guest_score: number | null; guest_token_hash: string | null }>(
      `select c.id, c.from_person_id, c.to_person_id, c.game, c.created_at, c.expires_at, fr.score as from_score, tr.score as to_score, c.guest_score, c.guest_token_hash
         from game_challenge c join game_round fr on fr.id = c.from_round_id left join game_round tr on tr.id = c.to_round_id
        where (c.from_person_id = $1 or c.to_person_id = $1) and c.created_at > now() - interval '30 days' order by c.created_at desc limit 30`, [me.personId]);
    const names = await this.names(r.rows.flatMap(x => [x.from_person_id, x.to_person_id]));
    return r.rows.map(x => {
      const mineFrom = x.from_person_id === me.personId, other = mineFrom ? x.to_person_id : x.from_person_id;
      const toScore = x.to_score ?? x.guest_score;
      const state = toScore !== null ? 'done' : x.expires_at < new Date() ? 'expired' : mineFrom ? 'waiting_them' : 'waiting_me';
      return { id: x.id, game: x.game, dir: mineFrom ? 'out' : 'in', other: { personId: other, name: names.get(other) ?? '', title: me.kin.title(me.personId, other) ?? 'قريبك' }, myScore: mineFrom ? x.from_score : toScore, theirScore: mineFrom ? toScore : x.from_score, state, viaWhatsApp: !!x.guest_token_hash, createdAt: x.created_at.toISOString() };
    });
  }

  async challengeView(accountId: string, id: string) {
    const me = await this.me(accountId);
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException();
    const c = (await this.pool.query<{ seed: number }>('select seed from game_challenge where id = $1 and (from_person_id = $2 or to_person_id = $2)', [id, me.personId])).rows[0];
    if (!c) throw new NotFoundException();
    const item = (await this.challengeList(me)).find(x => x.id === id);
    if (!item) throw new NotFoundException();
    const phone = (await this.policy.visible(me.personId, item.other.personId, ['phone'])).has('phone');
    const canMessage = (await this.policy.messageable(me.personId, [item.other.personId])).has(item.other.personId);
    const gender = (await this.pool.query<{ gender: 'm' | 'f' }>('select gender from person where id = $1', [item.other.personId])).rows[0]?.gender ?? 'm';
    return { ...item, seed: c.seed, canCall: phone, canMessage, otherGender: gender };
  }

  // ───────────── Guest play from WhatsApp (D-117) ─────────────

  private async guestRow(token: string) {
    if (!looksLikeToken(token)) throw new NotFoundException();
    const r = await this.pool.query<{ id: string; game: Game; seed: number; from_account_id: string; from_person_id: string; to_person_id: string; guest_score: number | null; guest_invited_at: Date | null; expires_at: Date; from_score: number; joined: boolean }>(
      `select c.id, c.game, c.seed, c.from_account_id, c.from_person_id, c.to_person_id, c.guest_score, c.guest_invited_at, c.expires_at, fr.score as from_score, p.account_id is not null as joined
         from game_challenge c join game_round fr on fr.id = c.from_round_id join person p on p.id = c.to_person_id where c.guest_token_hash = $1`, [hashToken(token)]);
    const x = r.rows[0];
    if (!x) throw new NotFoundException();
    return x;
  }

  async guestView(token: string) {
    const x = await this.guestRow(token);
    const n = await this.names([x.from_person_id, x.to_person_id]);
    const kin = await this.kinship.engineFor(x.to_person_id);
    const base = { fromTitled: titled(kin, x.to_person_id, x.from_person_id, n.get(x.from_person_id) ?? ''), game: x.game, ability: ABILITY_OF[x.game], abilityName: ABILITY_NAME[ABILITY_OF[x.game]], seed: x.seed, fromName: n.get(x.from_person_id) ?? '', toName: n.get(x.to_person_id) ?? '', fromScore: x.from_score, guestScore: x.guest_score, expired: x.expires_at < new Date(), joined: x.joined };
    if (x.guest_score === null) return base;
    // Owner's note 4: where his score stands among all Qurba players of this game, and his family among the families
    // this month. Counts and ranks only: no other person's name or score reaches a guest.
    const st = (await this.pool.query<{ below: number; total: number }>(
      `select count(*) filter (where score < $2)::int as below, count(*)::int as total from game_round where game = $1 and mode <> 'guest' and rules = 2`, [x.game, x.guest_score])).rows[0]!;
    // Owner's note 5 (2026-11-17): his «أسرة» (the widest level) among the family's branches, not the big family.
    const { start, end } = championsMonth();
    const month = (await this.pool.query<RoundRow>(
      `select r.person_id, r.game, r.score, r.score_pi, r.played_at, r.mode from game_round r join person p on p.id = r.person_id
        where p.removed_at is null and (p.id = $1 or ${SAME_LINEAGE_FAMILY_SQL('p.id', '$1::uuid')})
          and r.mode <> 'guest' and r.rules = 2 and r.played_at >= $2 and r.played_at < $3`, [x.to_person_id, start, end])).rows;
    const br = kin ? await this.branches({ accountId: '', personId: x.to_person_id, gender: 'm', kin }, month) : null;
    const lvl = br?.levels[0], scored = lvl?.list.filter(b => b.score !== null) ?? [], mine = lvl?.list.find(b => b.mine);
    return {
      ...base,
      standing: { betterThan: st.total ? Math.round((100 * st.below) / st.total) : null, players: st.total },
      family: mine ? { name: mine.name, rank: mine.score !== null ? scored.indexOf(mine) + 1 : null, of: scored.length } : null,
    };
  }

  async guestRound(token: string, b: Record<string, unknown>, ip: string) {
    await this.limiter.consume(LIMIT_GUEST, ip);
    const x = await this.guestRow(token);
    if (x.expires_at < new Date()) throw new ConflictException({ error: 'challenge_expired' });
    if (x.guest_score !== null || x.joined) throw new ConflictException({ error: 'challenge_played' });
    if (b.game !== x.game || !validRound(b.game, b.score) || Number(b.seed) !== x.seed) throw bad('round_invalid');
    if (b.rules !== 2) throw new ConflictException({ error: 'app_outdated' }); // #80
    const detail = b.detail && typeof b.detail === 'object' && JSON.stringify(b.detail).length < 2000 ? b.detail : {};
    const u = await this.pool.query('update game_challenge set guest_score = $2, guest_detail = $3, guest_played_at = now() where id = $1 and guest_score is null', [x.id, b.score, detail]);
    if (!u.rowCount) throw new ConflictException({ error: 'challenge_played' });
    await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'game_challenge_done', $2, $3) on conflict (account_id, dedupe_key) do nothing`,
      [x.from_account_id, `challenge:${x.id}`, `gcd:${x.id}`]);
    return this.guestView(token);
  }

  /**
   * #71 B6: starting a challenge is recorded. A second start is refused (a few seconds' grace covers a lost answer on a
   * weak connection), so nobody can look at the trials, quit and play them again for a better score.
   */
  async startChallenge(accountId: string, id: string) {
    const me = await this.me(accountId);
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException();
    const x = (await this.pool.query<{ to_round_id: string | null; expires_at: Date; to_started_at: Date | null; rules: number }>('select c.to_round_id, c.expires_at, c.to_started_at, f.rules from game_challenge c join game_round f on f.id = c.from_round_id where c.id = $1 and c.to_person_id = $2', [id, me.personId])).rows[0];
    if (!x) throw new NotFoundException();
    if (x.rules !== 2) throw new ConflictException({ error: 'challenge_outdated' }); // #80: played before the fixed times
    if (x.to_round_id) throw new ConflictException({ error: 'challenge_played' });
    if (x.expires_at < new Date()) throw new ConflictException({ error: 'challenge_expired' });
    if (x.to_started_at && Date.now() - x.to_started_at.getTime() > START_GRACE_MS) throw new ConflictException({ error: 'challenge_started' });
    await this.pool.query('update game_challenge set to_started_at = coalesce(to_started_at, now()) where id = $1', [id]);
    return { ok: true };
  }

  async startGuestChallenge(token: string) {
    const x = await this.guestRow(token);
    if (x.expires_at < new Date()) throw new ConflictException({ error: 'challenge_expired' });
    if (x.guest_score !== null || x.joined) throw new ConflictException({ error: 'challenge_played' });
    if ((await this.pool.query<{ rules: number }>('select f.rules from game_challenge c join game_round f on f.id = c.from_round_id where c.id = $1', [x.id])).rows[0]?.rules !== 2) throw new ConflictException({ error: 'challenge_outdated' });
    const st = (await this.pool.query<{ guest_started_at: Date | null }>('select guest_started_at from game_challenge where id = $1', [x.id])).rows[0]!.guest_started_at;
    if (st && Date.now() - st.getTime() > START_GRACE_MS) throw new ConflictException({ error: 'challenge_started' });
    await this.pool.query('update game_challenge set guest_started_at = coalesce(guest_started_at, now()) where id = $1', [x.id]);
    return { ok: true };
  }

  /** «قبول الدعوة»: the challenger's personal invitation for this relative (the usual father's-name check follows). */
  async guestInvite(token: string) {
    const x = await this.guestRow(token);
    if (x.joined) throw new ConflictException({ error: 'already_joined' });
    if (x.expires_at < new Date()) throw new ConflictException({ error: 'challenge_expired' });
    const u = await this.pool.query('update game_challenge set guest_invited_at = now() where id = $1 and guest_invited_at is null', [x.id]);
    if (!u.rowCount) throw new ConflictException({ error: 'already_invited' });
    const name = (await this.names([x.to_person_id])).get(x.to_person_id) ?? '';
    const inv = await this.invites.createPersonal(x.from_account_id, x.to_person_id, name);
    return { link: `/i/${inv}` };
  }

  // ───────────── Congratulations ─────────────

  async congrats(accountId: string, personId: unknown) {
    const me = await this.me(accountId);
    if (typeof personId !== 'string' || !/^[0-9a-f-]{36}$/.test(personId) || personId === me.personId) throw bad('person_invalid');
    if (!(await this.visibleResults(me, [personId])).has(personId)) throw new ForbiddenException({ error: 'not_visible' });
    const acc = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [personId])).rows[0]?.account_id;
    if (!acc) throw bad('person_invalid');
    const week = weekStart().toISOString().slice(0, 10);
    const ins = await this.pool.query('insert into game_congrats (from_person_id, to_person_id, week) values ($1, $2, $3) on conflict do nothing', [me.personId, personId, week]);
    if (ins.rowCount) await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'game_congrats', $2, $3) on conflict (account_id, dedupe_key) do nothing`,
      [acc, `person:${me.personId}`, `gcg:${me.personId}:${week}`]);
    return { ok: true, already: !ins.rowCount };
  }
}

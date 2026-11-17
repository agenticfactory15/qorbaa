import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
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
  ABILITIES, ABILITY_NAME, ABILITY_OF, BAND_MIN_PLAYERS, BAND_NAME, GAMES, GAME_NAME, POPULATION_MIN, abilityIndex, band, branchScore, gameIndex,
  gregorianOf, populationIndex, priorIndex, validRound, weekAbilityIndex, weekStart, type Ability, type Band, type Game,
} from './scoring';

// Qurba Games R1 (D-113 to D-117, docs/ux/GAMES-R1.md). Everything the games show about another person passes through
// visibleResults(): his results audience (Qorbaa's audiences; women default to mahrams and women), blocks both ways, and
// D-101 presence. Nothing here touches the tree, lineage or kinship titles beyond reading them.

const CHALLENGE_DAYS = 7;
const LIMIT_CHALLENGES: Limit = { bucket: 'games:challenge', max: 30, windowMinutes: 24 * 60 };
const LIMIT_GUEST: Limit = { bucket: 'games:guest', max: 20, windowMinutes: 60 };
const bad = (error: string) => new BadRequestException({ error });

interface Me { accountId: string; personId: string; gender: 'm' | 'f'; kin: Kinship }
export interface Settings { resultsAudience: Audience; championsOptIn: boolean | null; acceptChallenges: boolean }
interface RoundRow { person_id: string; game: Game; score: number; score_pi: number; played_at: Date; mode: string }

@Injectable()
export class GamesService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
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
         from game_round where game = $1 and played_at > now() - interval '365 days'`, [game, score]);
    const x = r.rows[0]!;
    return x.total >= POPULATION_MIN ? populationIndex(x.below, x.equal, x.total) : priorIndex(game, score);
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
    return (await this.pool.query<RoundRow>('select person_id, game, score, score_pi, played_at, mode from game_round where person_id = $1 order by played_at', [personId])).rows;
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
    const known = abilities.filter(a => a.index !== null);
    const overall = known.length ? Math.round(known.reduce((s, a) => s + a.index!, 0) / known.length) : null;
    return { games, abilities, overall };
  }

  /** Peak's «تمرين اليوم»: one game per ability, the one played least recently. Optional; no streak (D-113). */
  private workout(games: ReturnType<GamesService['profileOf']>['games']): Game[] {
    return ABILITIES.map(a => games.filter(g => ABILITY_OF[g.game] === a).sort((x, y) => (x.last?.getTime() ?? 0) - (y.last?.getTime() ?? 0))[0]!.game);
  }

  async summary(accountId: string) {
    const me = await this.me(accountId);
    await this.importGuestRounds(me);
    const rounds = await this.myRounds(me.personId);
    const prof = this.profileOf(rounds);
    return {
      ...prof, firstVisit: rounds.length === 0,
      workout: this.workout(prof.games).map(g => ({ game: g, done: rounds.some(r => r.game === g && r.played_at >= new Date(Date.now() - 18 * 3600_000)) })),
      challenges: await this.challengeList(me),
      settings: await this.settings(me.personId, me.gender),
    };
  }

  /** Store a finished round and return what the results screen needs. */
  async submit(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const game = b.game, score = b.score, seed = Number(b.seed);
    if (!validRound(game, score) || !Number.isInteger(seed)) throw bad('round_invalid');
    const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(b.clientId) ? b.clientId : null;
    const detail = b.detail && typeof b.detail === 'object' && JSON.stringify(b.detail).length < 2000 ? b.detail : {};
    const challengeId = typeof b.challengeId === 'string' && /^[0-9a-f-]{36}$/.test(b.challengeId) ? b.challengeId : null;
    const before = this.profileOf(await this.myRounds(me.personId));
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
    const after = this.profileOf(await this.myRounds(me.personId));
    const g = after.games.find(x => x.game === game)!, gb = before.games.find(x => x.game === game)!;
    const ab = after.abilities.find(a => a.ability === ABILITY_OF[game])!;
    const settings = await this.settings(me.personId, me.gender);
    const champs = await this.championsData(me);
    const fam = champs.perGame.find(x => x.game === game)?.top ?? null;
    const abil = champs.perAbility.find(x => x.ability === ABILITY_OF[game])!;
    const families = await this.familyStandings(await this.familyGroupOf(me.personId), champs.since);
    return {
      roundId: id, game, score, scoreIndex: pi, newBest: gb.best !== null && (score as number) > gb.best, firstRound: gb.rounds === 0,
      history: g.history, gameIndex: g.index, ability: { ability: ab.ability, index: ab.index, roundsNeeded: ab.roundsNeeded, before: before.abilities.find(a => a.ability === ab.ability)!.index },
      familyBest: fam && !('hidden' in fam) && fam.personId !== me.personId ? fam : null, askOptIn: settings.championsOptIn === null,
      // Owner's note 18: me against the best of the family in this ability, and my family against the best family.
      compare: { ability: abil.ability, name: abil.name, mine: abil.me.week, best: abil.week.top, families },
    };
  }

  // ───────────── Champions (D-116) ─────────────

  private async championsData(me: Me) {
    const since = weekStart();
    const comp = (await this.pool.query<{ component_id: string }>('select component_id from person where id = $1', [me.personId])).rows[0]?.component_id;
    const rounds = (await this.pool.query<RoundRow & { opt: boolean | null }>(
      `select r.person_id, r.game, r.score, r.score_pi, r.played_at, r.mode, s.champions_opt_in as opt
         from game_round r join person p on p.id = r.person_id left join game_setting s on s.person_id = r.person_id
        where p.component_id = $1 and r.mode <> 'guest'`, [comp])).rows;
    const optIn = new Set(rounds.filter(r => r.opt).map(r => r.person_id));
    const visible = await this.visibleResults(me, [...optIn]);
    const names = await this.names([...optIn]);
    const who = (id: string) => ({ personId: id, name: names.get(id) ?? '', title: id === me.personId ? 'أنت' : me.kin.title(me.personId, id) ?? 'قريبك' });
    const perGame = GAMES.map(game => {
      const week = rounds.filter(r => r.game === game && r.played_at >= since && optIn.has(r.person_id));
      let top: (ReturnType<typeof who> & { score: number }) | { hidden: true } | null = null;
      if (week.length) {
        const best = week.reduce((a, b) => (b.score > a.score || (b.score === a.score && b.played_at < a.played_at) ? b : a));
        top = visible.has(best.person_id) ? { ...who(best.person_id), score: best.score } : { hidden: true };
      }
      let improved: (ReturnType<typeof who> & { rise: number }) | { hidden: true } | null = null;
      let bestRise = 0, bestId: string | null = null;
      for (const id of new Set(week.map(r => r.person_id))) {
        const mine = rounds.filter(r => r.person_id === id && r.game === game);
        const prior = mine.filter(r => r.played_at < since);
        if (prior.length < 3) continue;
        const rise = gameIndex(mine.map(r => r.score_pi))! - gameIndex(prior.map(r => r.score_pi))!;
        if (rise > bestRise) { bestRise = rise; bestId = id; }
      }
      if (bestId) improved = visible.has(bestId) ? { ...who(bestId), rise: bestRise } : { hidden: true };
      return { game, name: GAME_NAME[game], top, improved };
    });
    const weekRounds = rounds.filter(r => r.played_at >= since);
    // Owner's notes 17 and 18: champions by ability, this week and overall, and where I stand against the best.
    const perAbility = ABILITIES.map(a => {
      const idx = (rs: RoundRow[], loose: boolean) => {
        const gs = GAMES.filter(g => ABILITY_OF[g] === a).map(g => { const x = rs.filter(r => r.game === g); return { index: gameIndex(x.map(r => r.score_pi)), rounds: x.length }; });
        return loose ? weekAbilityIndex(gs) : abilityIndex(gs);
      };
      const people = [...new Set(rounds.map(r => r.person_id))];
      const val = (id: string, which: 'week' | 'overall' | 'before') => {
        const mine = rounds.filter(r => r.person_id === id);
        return which === 'week' ? idx(mine.filter(r => r.played_at >= since), true) : idx(which === 'before' ? mine.filter(r => r.played_at < since) : mine, false);
      };
      const pick = (which: 'week' | 'overall') => {
        let best: { id: string; v: number } | null = null;
        for (const id of people) { if (!optIn.has(id)) continue; const v = val(id, which); if (v !== null && (!best || v > best.v)) best = { id, v }; }
        return best ? (visible.has(best.id) ? { ...who(best.id), value: best.v } : { hidden: true as const }) : null;
      };
      let rise: { id: string; v: number } | null = null;
      for (const id of people) {
        if (!optIn.has(id) || !rounds.some(r => r.person_id === id && r.played_at >= since && ABILITY_OF[r.game] === a)) continue;
        const b0 = val(id, 'before'), b1 = val(id, 'overall');
        if (b0 === null || b1 === null) continue;
        if (b1 - b0 > 0 && (!rise || b1 - b0 > rise.v)) rise = { id, v: b1 - b0 };
      }
      return {
        ability: a, name: ABILITY_NAME[a],
        week: { top: pick('week'), improved: rise ? (visible.has(rise.id) ? { ...who(rise.id), rise: rise.v } : { hidden: true as const }) : null },
        overall: { top: pick('overall') },
        me: { week: val(me.personId, 'week'), overall: val(me.personId, 'overall') },
      };
    });
    return { since, perGame, perAbility, weekRounds, comp };
  }

  /**
   * Owner's notes 4 and 18: families of Qurba compared inside the games (D-113), with the branch formula of D-116:
   * 0.7 × the mean of the best five players' weekly indices + 0.3 × participation × 1000, from three players. Only
   * aggregates leave this function: a family's score and rank, never a person.
   */
  async familyStandings(groupId: string | null, since = weekStart()) {
    const rows = (await this.pool.query<{ group_id: string; name: string; person_id: string; avg: number }>(
      `select g.id as group_id, g.name, r.person_id, avg(r.score_pi)::float as avg
         from game_round r join membership m on m.person_id = r.person_id and m.basis = 'lineage'
         join kin_group g on g.id = m.group_id and g.kind = 'family' and g.merged_into is null
        where r.played_at >= $1 and r.mode <> 'guest' group by g.id, g.name, r.person_id`, [since])).rows;
    const joined = new Map((await this.pool.query<{ group_id: string; n: number }>(
      `select m.group_id, count(*)::int as n from membership m join person p on p.id = m.person_id
        where m.basis = 'lineage' and p.account_id is not null and m.group_id = any($1::uuid[]) group by m.group_id`, [[...new Set(rows.map(r => r.group_id))]])).rows.map(r => [r.group_id, r.n]));
    const byGroup = new Map<string, { name: string; xs: number[] }>();
    for (const r of rows) { const g = byGroup.get(r.group_id) ?? { name: r.name, xs: [] }; g.xs.push(Math.round(r.avg)); byGroup.set(r.group_id, g); }
    const scored = [...byGroup.entries()].map(([id, g]) => ({ id, name: g.name, players: g.xs.length, score: branchScore(g.xs, joined.get(id) ?? g.xs.length) }))
      .filter((x): x is typeof x & { score: number } => x.score !== null).sort((a, b) => b.score - a.score);
    const at = groupId ? scored.findIndex(x => x.id === groupId) : -1;
    const mineRow = groupId ? byGroup.get(groupId) : undefined;
    // D-121: a family's name opens it: one's own family page, or another family's entry in the references (D-107) when
    // a member linked it; another tree is never opened.
    const href = async (id: string) => (id === groupId ? `/family/${id}`
      : ((x: string | undefined) => (x ? `/lineage/${x}` : null))((await this.pool.query<{ entity_id: string }>('select entity_id from lineage_catalog_link where group_id = $1 limit 1', [id])).rows[0]?.entity_id));
    return {
      families: scored.length,
      mine: groupId ? { name: mineRow?.name ?? null, href: `/family/${groupId}`, players: mineRow?.xs.length ?? 0, score: at >= 0 ? scored[at]!.score : null, rank: at >= 0 ? at + 1 : null } : null,
      best: scored[0] ? { name: scored[0].name, href: await href(scored[0].id), score: scored[0].score } : null,
    };
  }

  private async familyGroupOf(personId: string): Promise<string | null> {
    return (await this.pool.query<{ id: string }>(
      `select coalesce(g.merged_into, g.id) as id from membership m join kin_group g on g.id = m.group_id
        where m.person_id = $1 and m.basis = 'lineage' and g.kind = 'family' limit 1`, [personId])).rows[0]?.id ?? null;
  }

  async champions(accountId: string) {
    const me = await this.me(accountId);
    const { since, perGame, perAbility, weekRounds } = await this.championsData(me);
    const settings = await this.settings(me.personId, me.gender);
    return {
      week: { start: since.toISOString(), end: new Date(since.getTime() + 7 * 86400_000).toISOString() },
      perGame, perAbility, optIn: settings.championsOptIn,
      families: await this.familyStandings(await this.familyGroupOf(me.personId), since),
      family: { rounds: weekRounds.length, players: new Set(weekRounds.map(r => r.person_id)).size },
      branches: await this.branches(me, weekRounds),
      bands: await this.bands(me, weekRounds),
    };
  }

  /** «الأسر»: the lines of the family founder's children, scored by branchScore (D-116). */
  private async branches(me: Me, weekRounds: RoundRow[]) {
    const fam = (await this.pool.query<{ group_id: string; name: string }>(
      `select g.id as group_id, g.name from membership m join kin_group g on g.id = m.group_id
        where m.person_id = $1 and m.basis = 'lineage' and g.kind = 'family' limit 1`, [me.personId])).rows[0];
    if (!fam) return null;
    const members = (await this.pool.query<{ person_id: string; joined: boolean }>(
      `select m.person_id, p.account_id is not null as joined from membership m join person p on p.id = m.person_id where m.group_id = $1 and m.basis = 'lineage'`, [fam.group_id])).rows;
    const inFam = new Set(members.map(m => m.person_id));
    const fatherOf = (x: string) => me.kin.parents(x).find(p => me.kin.male(p) && inFam.has(p));
    const chain = (x: string) => { const out = [x]; for (let f = fatherOf(x), n = 0; f && n < 60; f = fatherOf(f), n++) out.push(f); return out; };
    const tops = new Map<string, number>();
    for (const m of members) if (me.kin.has(m.person_id)) { const c = chain(m.person_id); tops.set(c.at(-1)!, (tops.get(c.at(-1)!) ?? 0) + 1); }
    const founder = [...tops.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!founder) return null;
    const branchOf = (x: string): string | null => { const c = chain(x); return c.at(-1) === founder && c.length >= 2 ? c.at(-2)! : null; };
    const joined = new Map<string, number>(), weekly = new Map<string, number[]>();
    for (const m of members) if (m.joined && me.kin.has(m.person_id)) { const b = branchOf(m.person_id); if (b) joined.set(b, (joined.get(b) ?? 0) + 1); }
    const byPlayer = new Map<string, number[]>();
    for (const r of weekRounds) if (inFam.has(r.person_id)) byPlayer.set(r.person_id, [...(byPlayer.get(r.person_id) ?? []), r.score_pi]);
    for (const [pid, xs] of byPlayer) { const b = branchOf(pid); if (b) weekly.set(b, [...(weekly.get(b) ?? []), Math.round(xs.reduce((a, c) => a + c, 0) / xs.length)]); }
    const heads = [...new Set([...joined.keys(), ...weekly.keys()])];
    const names = await this.names(heads);
    const myBranch = branchOf(me.personId);
    const list = heads.map(h => ({ personId: h, name: `أسرة ${names.get(h) ?? ''}`, mine: h === myBranch, players: weekly.get(h)?.length ?? 0, joined: joined.get(h) ?? 0, score: branchScore(weekly.get(h) ?? [], joined.get(h) ?? 0) }))
      .filter(b => b.joined > 0 || b.players > 0)
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.players - a.players);
    return { family: fam.name, list, formula: 'نتيجة الأسرة = ٠٫٧ × متوسط مؤشر أفضل خمسة لاعبين فيها هذا الأسبوع + ٠٫٣ × نسبة من لعب من أفرادها المنضمين × ١٠٠٠. تظهر الأسرة حين يلعب منها ثلاثة على الأقل.' };
  }

  /** Champions by age band (D-116): only people whose birth year the viewer may see, by its profile audience. */
  private async bands(me: Me, weekRounds: RoundRow[]) {
    const opt = (await this.pool.query<{ person_id: string }>('select person_id from game_setting where champions_opt_in and person_id = any($1::uuid[])', [[...new Set(weekRounds.map(r => r.person_id))]])).rows.map(r => r.person_id);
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
      const rs = weekRounds.filter(r => bandOf.get(r.person_id) === bd);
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
          where p.birth_year is not null and r.played_at > now() - interval '180 days' order by r.played_at`)).rows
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
  async relatives(accountId: string) {
    const me = await this.me(accountId);
    const gen = new Map<string, number>([[me.personId, 0]]);
    const q = [me.personId];
    while (q.length && gen.size < 4000) {
      const x = q.shift()!, g = gen.get(x)!;
      if (Math.abs(g) > 4) continue;
      for (const p of me.kin.parents(x)) if (!gen.has(p)) { gen.set(p, g - 1); q.push(p); }
      for (const c of me.kin.children(x)) if (!gen.has(c)) { gen.set(c, g + 1); q.push(c); }
      for (const m of me.kin.marriages(x)) if (!m.ended && !gen.has(m.spouse)) { gen.set(m.spouse, g); q.push(m.spouse); }
    }
    gen.delete(me.personId);
    const ids = [...gen.keys()];
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, ids);
    const r = await this.pool.query<{ id: string; given: string; joined: boolean; life_status: string; birth_year: number | null; birth_calendar: string | null; accept: boolean | null }>(
      `select p.id, pn.given, p.account_id is not null as joined, p.life_status, p.birth_year, p.birth_calendar, s.accept_challenges as accept
         from person p join person_name pn on pn.person_id = p.id left join game_setting s on s.person_id = p.id
        where p.id = any($1::uuid[]) and p.life_status <> 'deceased'
          and not exists (select 1 from block b where p.account_id is not null and ((b.blocker_account_id = p.account_id and b.blocked_account_id = $2) or (b.blocker_account_id = $2 and b.blocked_account_id = p.account_id)))`,
      [ids.filter(i => !hidden.has(i)), accountId]);
    const minor = (y: number | null, c: string | null) => !!y && new Date().getUTCFullYear() - gregorianOf(y, c) < 18;
    return r.rows
      .filter(x => x.joined ? x.accept !== false : !minor(x.birth_year, x.birth_calendar))
      .map(x => ({ personId: x.id, name: x.given, title: me.kin.title(me.personId, x.id) ?? 'قريبك', joined: x.joined, generation: gen.get(x.id)! }))
      .sort((a, b) => Number(b.generation !== 0) - Number(a.generation !== 0) || Math.abs(a.generation) - Math.abs(b.generation) || Number(b.joined) - Number(a.joined))
      .slice(0, 300);
  }

  async challenge(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const to = typeof b.toPersonId === 'string' ? b.toPersonId : '', roundId = typeof b.roundId === 'string' ? b.roundId : '';
    if (!/^[0-9a-f-]{36}$/.test(to) || !/^[0-9a-f-]{36}$/.test(roundId) || to === me.personId) throw bad('challenge_invalid');
    const round = (await this.pool.query<{ game: Game; seed: number; score: number }>(
      `select game, seed, score from game_round where id = $1 and person_id = $2 and played_at > now() - interval '1 day'`, [roundId, me.personId])).rows[0];
    if (!round) throw bad('round_invalid');
    const allowedTo = (await this.relatives(accountId)).find(r => r.personId === to);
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
      return { id: x.id, game: x.game, dir: mineFrom ? 'out' : 'in', other: { personId: other, name: names.get(other) ?? '', title: me.kin.title(me.personId, other) ?? 'قريبك' }, myScore: mineFrom ? x.from_score : toScore, theirScore: mineFrom ? toScore : x.from_score, state, viaWhatsApp: !!x.guest_token_hash };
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
    return { ...item, seed: c.seed, canCall: phone };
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
    // this week. Counts and ranks only: no other person's name or score reaches a guest.
    const st = (await this.pool.query<{ below: number; total: number }>(
      `select count(*) filter (where score < $2)::int as below, count(*)::int as total from game_round where game = $1 and mode <> 'guest'`, [x.game, x.guest_score])).rows[0]!;
    const fam = await this.familyStandings(await this.familyGroupOf(x.to_person_id));
    return {
      ...base,
      standing: { betterThan: st.total ? Math.round((100 * st.below) / st.total) : null, players: st.total },
      family: fam.mine ? { name: fam.mine.name, rank: fam.mine.rank, of: fam.families } : null,
    };
  }

  async guestRound(token: string, b: Record<string, unknown>, ip: string) {
    await this.limiter.consume(LIMIT_GUEST, ip);
    const x = await this.guestRow(token);
    if (x.expires_at < new Date()) throw new ConflictException({ error: 'challenge_expired' });
    if (x.guest_score !== null || x.joined) throw new ConflictException({ error: 'challenge_played' });
    if (b.game !== x.game || !validRound(b.game, b.score) || Number(b.seed) !== x.seed) throw bad('round_invalid');
    const detail = b.detail && typeof b.detail === 'object' && JSON.stringify(b.detail).length < 2000 ? b.detail : {};
    const u = await this.pool.query('update game_challenge set guest_score = $2, guest_detail = $3, guest_played_at = now() where id = $1 and guest_score is null', [x.id, b.score, detail]);
    if (!u.rowCount) throw new ConflictException({ error: 'challenge_played' });
    await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'game_challenge_done', $2, $3) on conflict (account_id, dedupe_key) do nothing`,
      [x.from_account_id, `challenge:${x.id}`, `gcd:${x.id}`]);
    return this.guestView(token);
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

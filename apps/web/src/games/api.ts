import { RULES } from './engines';
// Client for Qurba Games (services/api/src/games, D-113 to D-117).
import { ApiError } from '../auth/api';
import type { Ability, GameId } from './engines';

export type Audience = 'verified' | 'close' | 'mahrams_women' | 'self';
export interface Settings { resultsAudience: Audience; championsOptIn: boolean | null; acceptChallenges: boolean }
export interface GameStat { game: GameId; rounds: number; index: number | null; best: number | null; history: number[] }
export interface AbilityStat { ability: Ability; index: number | null; rounds: number; roundsNeeded: number }
export interface Person { personId: string; name: string; title: string }
export interface ChallengeItem { id: string; game: GameId; dir: 'in' | 'out'; other: Person; myScore: number | null; theirScore: number | null; state: 'waiting_me' | 'waiting_them' | 'done' | 'expired'; viaWhatsApp: boolean; createdAt: string }
export interface Mastery { level: number; name: string; next: { name: string; at: number } | null }
export interface Achievement { key: string; name: string; hint: string; done?: boolean }
export interface Summary { games: GameStat[]; abilities: AbilityStat[]; overall: number | null; fullMissing?: Ability[]; firstVisit: boolean; workout: { game: GameId; done: boolean }[]; challenges: ChallengeItem[]; settings: Settings;
  mastery?: Partial<Record<GameId, Mastery | null>>; achievements?: Achievement[]; weakest?: Ability | null }
/** #71 D9: each number for what it is (services/api/src/games/scoring.ts). */
export interface Measure { mode: string; accuracy: { correct: number; total: number } | null; maxShare: number | null; index: number; basis: 'population' | 'starting'; percentile: number | null }
export interface RoundAnswer {
  roundId: string; game: GameId; score: number; scoreIndex: number; newBest: boolean; firstRound: boolean; history: number[]; gameIndex: number | null;
  ability: { ability: Ability; index: number | null; roundsNeeded: number; before: number | null };
  familyBest: (Person & { score: number }) | null; askOptIn: boolean;
  /** Owner's note 8 (2026-11-17): this game's best this month, and my «أسرة» against the best at each level. */
  compare?: { game: GameId; name: string; mine: number | null; best: Champ; branches: BranchCompare[] };
  measure?: Measure; previousBest?: number | null; trend?: 'up' | 'down' | 'steady' | null; mastery?: Mastery | null; masteryBefore?: Mastery | null; newAchievements?: Achievement[];
}
/** Owner's notes 17 and 18. */
export type AbilityChamp = (Person & { value?: number; rise?: number }) | { hidden: true } | null;
export interface BranchRef { name: string; personId: string; score: number | null }
export interface BranchCompare { level: string; mine: BranchRef | null; best: BranchRef | null }
export interface Branch { personId?: string; name: string; mine?: boolean; players: number; joined: number; score: number | null; strength?: number | null; participation?: number | null }
export interface Families { families: number; mine: { name: string | null; href?: string | null; players: number; score: number | null; rank: number | null } | null; best: { name: string; href?: string | null; score: number } | null }
export interface PerAbility { ability: Ability | 'all'; name: string; month: { top: AbilityChamp; improved: AbilityChamp }; overall: { top: AbilityChamp }; me: { month: number | null; overall: number | null }; ranking?: { of: number; mine: number | null; top: ((Person & { value: number; me?: boolean }) | { hidden: true; value: number })[] }; eligibility?: { needed: Ability[]; note: string } }
export type Champ = (Person & { score?: number; rise?: number }) | { hidden: true } | null;
export interface Champions {
  month: { start: string; end: string }; optIn: boolean | null; family: { rounds: number; players: number };
  perGame: { game: GameId; name: string; top: Champ; improved: Champ }[];
  perAbility?: PerAbility[];
  branches: { family: string; formula: string; list: Branch[]; levels?: { key: string; name: string; about: string; generation: number; list: Branch[] }[] } | null;
  bands: { band: string; name: string; players: number; perGame: { game: GameId; top: (Person & { score: number }) | null }[] }[];
}
export interface Abilities { games: GameStat[]; abilities: AbilityStat[]; overall: number | null; fullMissing?: Ability[]; band: string | null; compare: Record<Ability, number | null> | null; settings: Settings }
export interface Relative extends Person { joined: boolean; generation: number }
export interface ChallengeView extends ChallengeItem { seed: number; canCall: boolean; canMessage?: boolean; otherGender?: 'm' | 'f' }
export interface GuestView {
  game: GameId; seed: number; fromName: string; fromTitled?: string; toName: string; fromScore: number; guestScore: number | null; expired: boolean; joined: boolean;
  ability?: Ability; abilityName?: string;
  standing?: { betterThan: number | null; players: number }; family?: { name: string | null; rank: number | null; of: number } | null;
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}

export interface RoundIn { rules?: number; game: GameId; score: number; seed: number; detail: Record<string, number>; clientId: string; challengeId?: string }
export async function getSummary(): Promise<Summary> {
  const summary = await call<Summary>('games');
  if (!summary || !Array.isArray(summary.games) || !Array.isArray(summary.abilities)
    || !Array.isArray(summary.workout) || !Array.isArray(summary.challenges) || !summary.settings) {
    throw new ApiError(502, 'games_summary_unavailable');
  }
  return summary;
}
export const getAbilities = () => call<Abilities>('games/abilities');
export async function getChampions(): Promise<Champions> {
  const champions = await call<Champions>('games/champions');
  // An installed client and its API may be on different versions during an upgrade.
  if (typeof champions?.month?.start !== 'string' || typeof champions.month.end !== 'string'
    || (champions.perAbility != null && (!Array.isArray(champions.perAbility)
      || champions.perAbility.some(ability => !ability?.month || !ability.overall || !ability.me)))) {
    throw new ApiError(502, 'games_champions_unavailable');
  }
  return champions;
}
export const getRelatives = (query = '') => query
  ? call<Relative[]>('games/relatives/search', 'POST', { query })
  : call<Relative[]>('games/relatives');
export const submitRound = (b: RoundIn) => call<RoundAnswer>('games/rounds', 'POST', { rules: RULES, ...b });
export const saveSettings = (b: Partial<Settings>) => call<Settings>('games/settings', 'PUT', b);
export interface SentChallenge { id: string; joined: boolean; link: string; text: string }
export const sendChallenge = (toPersonId: string, roundId: string) => call<SentChallenge>('games/challenges', 'POST', { toPersonId, roundId });
// #71 B6: a challenge is played once; starting it is recorded, so it cannot be started again after seeing it.
export const startChallenge = (id: string) => call<{ ok: true }>(`games/challenges/${id}/start`, 'POST');
export const startGuestChallenge = (t: string) => call<{ ok: true }>(`games/guest/${t}/start`, 'POST');
export const getChallenge = (id: string) => call<ChallengeView>(`games/challenges/${id}`);
export const congratulate = (personId: string) => call<{ ok: true; already: boolean }>('games/congrats', 'POST', { personId });
export const getGuest = (t: string) => call<GuestView>(`games/guest/${t}`);
export const guestRound = (t: string, b: { game: GameId; score: number; seed: number; detail: Record<string, number> }) => call<GuestView>(`games/guest/${t}/round`, 'POST', { rules: RULES, ...b });
export const guestInvite = (t: string) => call<{ link: string }>(`games/guest/${t}/invite`, 'POST');

// Rounds played offline wait on this device and are sent when the connection returns (same client id, stored once).
const PENDING = 'qurba.games.pending';
export function queueRound(r: RoundIn): void { try { const xs = JSON.parse(localStorage.getItem(PENDING) ?? '[]') as RoundIn[]; xs.push(r); localStorage.setItem(PENDING, JSON.stringify(xs.slice(-20))); } catch { /* storage unavailable */ } }
let flushing: Promise<number> | null = null;
export function flushRounds(): Promise<number> {
  return flushing ??= sendQueuedRounds().finally(() => { flushing = null; });
}

async function sendQueuedRounds(): Promise<number> {
  let pending: RoundIn[];
  try { pending = JSON.parse(localStorage.getItem(PENDING) ?? '[]') as RoundIn[]; } catch { return 0; }
  if (!Array.isArray(pending) || !pending.length) return 0;
  const finished = new Set<string>();
  let sent = 0;
  for (const round of pending) {
    try {
      await submitRound(round);
      sent++;
    } catch (error) {
      // Preserve this round and all later rounds when the connection or session is unavailable.
      if (!(error instanceof ApiError) || error.status === 0 || error.status === 401 || error.status === 429 || error.status >= 500) break;
    }
    finished.add(round.clientId);
  }
  try {
    const current: RoundIn[] = JSON.parse(localStorage.getItem(PENDING) ?? '[]');
    localStorage.setItem(PENDING, JSON.stringify(current.filter(round => !finished.has(round.clientId))));
  } catch { /* storage unavailable */ }
  return sent;
}
const INCOMPLETE = 'qurba.games.incomplete';
export const markIncomplete = (g: GameId | null) => { try { if (g) localStorage.setItem(INCOMPLETE, g); else localStorage.removeItem(INCOMPLETE); } catch { /* ignore */ } };
export const getIncomplete = (): GameId | null => { try { return localStorage.getItem(INCOMPLETE) as GameId | null; } catch { return null; } };
export const newClientId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');

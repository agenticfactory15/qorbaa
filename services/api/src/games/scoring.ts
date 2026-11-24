// Qurba Games scoring (D-114, D-116). Pure functions, unit-tested; the service feeds them rows from the database.
// Method from Lumosity's and Peak's published descriptions (not invented):
//  - each round's points score → a performance index 0–1000 from the distribution of that game's scores;
//  - a member's game index = the group of his recent scores (here: mean of his best 3 of the last 5 round indices);
//  - an ability index = average of his game indices in that ability (Lumosity's area LPI from game LPIs);
//  - comparison by age band like Peak, only when the band is large enough.

export const GAMES = ['matrix', 'seq', 'eagle', 'color', 'pattern', 'rotate'] as const;
export type Game = (typeof GAMES)[number];
export type Ability = 'memory' | 'attention' | 'reasoning';
export const ABILITY_OF: Record<Game, Ability> = { matrix: 'memory', seq: 'memory', eagle: 'attention', color: 'attention', pattern: 'reasoning', rotate: 'reasoning' };
export const ABILITIES: Ability[] = ['memory', 'attention', 'reasoning'];
export const ABILITY_NAME: Record<Ability, string> = { memory: 'الذاكرة', attention: 'التركيز', reasoning: 'الاستدلال' };
export const GAME_NAME: Record<Game, string> = { matrix: 'ذاكرة المواقع', seq: 'تسلسل الأشكال', eagle: 'عين الصقر', color: 'تحدي الألوان', pattern: 'اكتشف النمط', rotate: 'تدوير الأشكال' };

/**
 * Starting score tables (mean, standard deviation of points) until a game has POPULATION_MIN rounds in Qorbaa.
 * Set from the game designs (12 trials of Memory Matrix around 6 tiles, etc.) and recalibrated from real rounds.
 * max: the highest score the round can produce; anything above is refused as not genuine.
 */
export const NORMS: Record<Game, { mean: number; sd: number; max: number }> = {
  matrix: { mean: 3200, sd: 1300, max: 12 * 14 * 14 * 10 },  // each right tap = 10 × tiles in the trial
  seq: { mean: 500, sd: 300, max: 14 * 20 * 25 },           // each sequence repeated = 25 × its length
  eagle: { mean: 1500, sd: 600, max: 15 * 450 },            // each right trial = 45000 ÷ display ms
  color: { mean: 1250, sd: 400, max: 120 * 50 },            // 50 per right answer in 45 s
  pattern: { mean: 1300, sd: 450, max: 10 * 300 },          // 100 + 20 × item number per right answer
  rotate: { mean: 1170, sd: 400, max: 16 * 120 },           // 60 per right answer + up to 60 for speed
};
export const POPULATION_MIN = 200;
export const ABILITY_MIN_ROUNDS = 3;
export const BAND_MIN_PLAYERS = 20;

/** Standard normal CDF (Abramowitz–Stegun 7.1.26), enough for a 0–1000 index. */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Score → index 0–1000 from the starting table. */
export function priorIndex(game: Game, score: number): number {
  const n = NORMS[game];
  return Math.round(1000 * normCdf((score - n.mean) / n.sd));
}

/** Score → index 0–1000 from the population: share of rounds below it (ties count half), Lumosity's per-score lookup. */
export function populationIndex(below: number, equal: number, total: number): number {
  if (total <= 0) return 500;
  return Math.round(1000 * (below + equal / 2) / total);
}

/** A member's game index from his round indices, oldest first: mean of the best 3 of the last 5. */
export function gameIndex(roundIndices: number[]): number | null {
  if (!roundIndices.length) return null;
  const last = roundIndices.slice(-5).sort((a, b) => b - a).slice(0, 3);
  return Math.round(last.reduce((a, b) => a + b, 0) / last.length);
}

/** Ability index = mean of the game indices played in it, once the ability has ABILITY_MIN_ROUNDS rounds. */
/** Ability index for the champions, from one round. */
export function championsAbilityIndex(games: { index: number | null; rounds: number }[]): number | null {
  const xs = games.filter(g => g.rounds > 0 && g.index !== null).map(g => g.index!);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
}

/** The champions' three ability indices from a player's current-rules rounds, each from its first round (D-122). */
export function championsAbilities(rounds: { game: Game; score_pi: number }[]): Record<Ability, number | null> {
  const of = (a: Ability) => championsAbilityIndex(GAMES.filter(g => ABILITY_OF[g] === a).map(g => {
    const xs = rounds.filter(r => r.game === g);
    return { index: gameIndex(xs.map(r => r.score_pi)), rounds: xs.length };
  }));
  return { memory: of('memory'), attention: of('attention'), reasoning: of('reasoning') };
}

/**
 * Owner's report of 2026-11-24 («تم تقييمي في كل الثلاث قدرات ومع ذلك لم تظهر درجات في الكل»): on the champions page the
 * full score is the mean of the three ability scores that the same page shows, so it exists as soon as each ability
 * board shows one (D-135 (1): only with all three, never the mean of those present).
 */
export function championsFullIndex(rounds: { game: Game; score_pi: number }[]): number | null {
  const a = championsAbilities(rounds);
  return fullIndex(ABILITIES.map(x => a[x]));
}

export function abilityIndex(games: { index: number | null; rounds: number }[]): number | null {
  const rounds = games.reduce((n, g) => n + g.rounds, 0);
  const xs = games.filter(g => g.index !== null).map(g => g.index!);
  if (rounds < ABILITY_MIN_ROUNDS || !xs.length) return null;
  return Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
}

const DAY_MS = 86_400_000;
const RIYADH_OFFSET_MS = 3 * 3600_000;
const hijriDay = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'Asia/Riyadh', day: 'numeric' });

/** The Umm al-Qura month, bounded by midnight in Riyadh (D-167). */
export function championsMonth(now = new Date()): { start: Date; end: Date } {
  const riyadh = new Date(now.getTime() + RIYADH_OFFSET_MS);
  const start = new Date(Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(),
    riyadh.getUTCDate() - Number(hijriDay.format(now)) + 1) - RIYADH_OFFSET_MS);
  // Umm al-Qura months have either 29 or 30 days.
  const after29 = new Date(start.getTime() + 29 * DAY_MS);
  const end = Number(hijriDay.format(after29)) === 1 ? after29 : new Date(after29.getTime() + DAY_MS);
  return { start, end };
}

/** Friday 00:00 Riyadh time (UTC+3) for the weekly congratulations limit (D-117). */
export function weekStart(now = new Date()): Date {
  const riyadh = new Date(now.getTime() + 3 * 3600_000);
  const day = riyadh.getUTCDay(); // 5 = Friday
  const back = (day - 5 + 7) % 7;
  const start = Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate() - back) - 3 * 3600_000;
  return new Date(start);
}

/** Age band from a Gregorian birth year (D-116); null when unknown. */
export type Band = 'young' | 'youth' | 'middle' | 'elders';
export const BAND_NAME: Record<Band, string> = { young: 'الناشئة', youth: 'الشباب', middle: 'أهل الخبرة', elders: 'الأجداد' };
export function band(gregBirthYear: number | null, now = new Date()): Band | null {
  if (!gregBirthYear) return null;
  const age = now.getUTCFullYear() - gregBirthYear;
  return age < 18 ? 'young' : age < 40 ? 'youth' : age < 60 ? 'middle' : 'elders';
}
/** Umm al-Qura year → approximate Gregorian year (enough for an age band). */
export const gregorianOf = (year: number, calendar: string | null): number => (calendar === 'hijri_umq' ? Math.round(year * 0.970229 + 621.5643) : year);

/**
 * #76 (owner, 2026-11-18): the full score is the plain mean of the three ability indices, and exists only when all
 * three are valid (each with ABILITY_MIN_ROUNDS rounds). Never the mean of those present, never a missing one as zero.
 */
export function fullIndex(abilities: (number | null)[]): number | null {
  if (abilities.length !== 3 || abilities.some(x => x === null)) return null;
  return Math.round((abilities as number[]).reduce((a, b) => a + b, 0) / 3);
}

/**
 * #76: a family's monthly score out of 1000 = 0.90 × strength + 0.10 × participation.
 *   strength      = mean of the best three full indices among its members who are eligible (all three abilities) and
 *                   played a valid round this month;
 *   participation = min(N / 8, 1) × 1000, N = those members, each counted once (8 for every family size).
 * Fewer than three such members: null (not ranked, not zero). Rounded once, at the end.
 */
export const BRANCH_MIN_PLAYERS = 3;
export const PARTICIPATION_FULL = 8;
export function familyScore(fullIndices: number[]): { strength: number; participation: number; players: number; score: number } | null {
  if (fullIndices.length < BRANCH_MIN_PLAYERS) return null;
  const top = [...fullIndices].sort((a, b) => b - a).slice(0, 3);
  const strength = top.reduce((a, b) => a + b, 0) / 3;
  const participation = Math.min(fullIndices.length / PARTICIPATION_FULL, 1) * 1000;
  return { strength: Math.round(strength), participation: Math.round(participation * 10) / 10, players: fullIndices.length, score: Math.round(0.9 * strength + 0.1 * participation) };
}

/** Checks a submitted round before it is stored (shape and plausible bounds). */
export function validRound(game: unknown, score: unknown): game is Game {
  return typeof game === 'string' && (GAMES as readonly string[]).includes(game) && Number.isInteger(score) && (score as number) >= 0 && (score as number) <= NORMS[game as Game].max;
}

// ───────── #71 D: what a round's numbers mean, kept apart (docs/ux/GAMES-R2.md §4) ─────────
// accuracy      right answers ÷ answers (or full trials ÷ trials), when the game counts answers;
// maxShare      points ÷ the round's highest possible points, ONLY where that maximum is fixed for its mode;
// index 0–1000  the standard index: where the score falls among rounds of this game (a rank, not a share of anything);
// percentile    the same rank in words («أفضل من ٧٤٪ من الجولات»), only once the game has a reliable sample.

export type RoundMode = 'time_attack' | 'fixed_trials' | 'survival' | 'progressive_levels';
/** #80 (owner, 2026-11-18): every round has a fixed total time (display, answers, feedback and transitions included). */
export const RULES = 2;
export const MODE: Record<Game, { mode: RoundMode; trials: number | null; seconds: number; max: number | null }> = {
  matrix: { mode: 'fixed_trials', trials: 12, seconds: 90, max: null },           // up to 12 trials in 90 s; adaptive
  seq: { mode: 'survival', trials: 14, seconds: 90, max: null },                  // two lives, up to 14 sequences, 90 s
  eagle: { mode: 'fixed_trials', trials: 15, seconds: 90, max: null },            // up to 15 trials in 90 s
  color: { mode: 'time_attack', trials: null, seconds: 45, max: null },           // as many as you answer in 45 s
  pattern: { mode: 'progressive_levels', trials: 10, seconds: 60, max: 1900 },    // up to 10 questions in 60 s; Σ (100 + 20 × level)
  rotate: { mode: 'progressive_levels', trials: 16, seconds: 90, max: 1920 },     // up to 16 questions in 90 s
};

export function accuracyOf(game: Game, detail: unknown): { correct: number; total: number } | null {
  const d = detail as { correct?: unknown; total?: unknown } | null;
  if (!d || !Number.isInteger(d.correct) || !Number.isInteger(d.total)) return null;
  const c = d.correct as number, t = d.total as number;
  const cap = MODE[game].trials ?? 200;
  return t > 0 && c >= 0 && c <= t && t <= cap ? { correct: c, total: t } : null;
}

export function maxShare(game: Game, score: number): number | null {
  const m = MODE[game].max;
  return m ? Math.min(100, Math.round((100 * score) / m)) : null;
}

/** #71 D11: levels of mastery of a game, from its game index, once it has three rounds (one round is not a level). */
export const MASTERY_MIN_ROUNDS = 3;
export const MASTERY = [{ at: 0, name: 'مبتدئ' }, { at: 250, name: 'متمرّن' }, { at: 500, name: 'متقن' }, { at: 750, name: 'خبير' }] as const;
export function mastery(index: number | null): { level: number; name: string; next: { name: string; at: number } | null } | null {
  if (index === null) return null;
  let level = 0;
  for (let i = 0; i < MASTERY.length; i++) if (index >= MASTERY[i]!.at) level = i;
  const nx = MASTERY[level + 1];
  return { level, name: MASTERY[level]!.name, next: nx ? { name: nx.name, at: nx.at } : null };
}

/** #71 D10: the recent direction, only from six rounds of the same game (same mode), never from one round. */
export function trend(history: number[]): 'up' | 'down' | 'steady' | null {
  if (history.length < 6) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const d = mean(history.slice(-3)) - mean(history.slice(-6, -3));
  return d > 40 ? 'up' : d < -40 ? 'down' : 'steady';
}

/** #71 D11: achievements from progress in the games only: no daily streak, nothing that shames. */
export function achievements(rounds: { game: Game; score_pi: number }[], challengeWins: number): { key: string; name: string; hint: string; done: boolean }[] {
  const per = GAMES.map(g => ({ g, n: rounds.filter(r => r.game === g).length, idx: gameIndex(rounds.filter(r => r.game === g).map(r => r.score_pi)) }));
  const abilitiesKnown = ABILITIES.filter(a => per.filter(x => ABILITY_OF[x.g] === a).reduce((n, x) => n + x.n, 0) >= ABILITY_MIN_ROUNDS).length;
  return [
    { key: 'first', name: 'البداية', hint: 'أول جولة', done: rounds.length > 0 },
    { key: 'all6', name: 'المستكشف', hint: 'جرّب الألعاب الست', done: per.every(x => x.n > 0) },
    { key: 'abilities', name: 'الصورة كاملة', hint: 'قدراتك الثلاث محسوبة', done: abilitiesKnown === 3 },
    { key: 'ten', name: 'المثابر', hint: 'عشر جولات في لعبة واحدة', done: per.some(x => x.n >= 10) },
    { key: 'master', name: 'متقن', hint: 'مستوى «متقن» في لعبة', done: per.some(x => x.n >= MASTERY_MIN_ROUNDS && (x.idx ?? 0) >= 500) },
    { key: 'expert', name: 'خبير', hint: 'مستوى «خبير» في لعبة', done: per.some(x => x.n >= MASTERY_MIN_ROUNDS && (x.idx ?? 0) >= 750) },
    { key: 'win', name: 'المنافس', hint: 'فُز في تحدٍّ مع قريب', done: challengeWins > 0 },
  ];
}

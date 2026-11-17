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
/** A week's ability index (owner's note 17): the mean of the game indices of the games played in it this week, from one round. */
export function weekAbilityIndex(games: { index: number | null; rounds: number }[]): number | null {
  const xs = games.filter(g => g.rounds > 0 && g.index !== null).map(g => g.index!);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
}

export function abilityIndex(games: { index: number | null; rounds: number }[]): number | null {
  const rounds = games.reduce((n, g) => n + g.rounds, 0);
  const xs = games.filter(g => g.index !== null).map(g => g.index!);
  if (rounds < ABILITY_MIN_ROUNDS || !xs.length) return null;
  return Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
}

/** Week of the champions: from Friday 00:00 Riyadh time (UTC+3) to the next Friday (D-116). */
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
 * Branch weekly score (D-116): 0.7 × mean weekly index of its best five players + 0.3 × participation × 1000.
 * A branch is shown from three active players. One function, so the owner can replace the formula.
 */
export const BRANCH_MIN_PLAYERS = 3;
export function branchScore(weeklyIndices: number[], joinedMembers: number): number | null {
  if (weeklyIndices.length < BRANCH_MIN_PLAYERS) return null;
  const top = [...weeklyIndices].sort((a, b) => b - a).slice(0, 5);
  const strength = top.reduce((a, b) => a + b, 0) / top.length;
  const participation = Math.min(1, weeklyIndices.length / Math.max(joinedMembers, weeklyIndices.length));
  return Math.round(0.7 * strength + 0.3 * participation * 1000);
}

/** Checks a submitted round before it is stored (shape and plausible bounds). */
export function validRound(game: unknown, score: unknown): game is Game {
  return typeof game === 'string' && (GAMES as readonly string[]).includes(game) && Number.isInteger(score) && (score as number) >= 0 && (score as number) <= NORMS[game as Game].max;
}

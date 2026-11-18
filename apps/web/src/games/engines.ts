// The six games of Qurba Games R1 (docs/ux/GAMES-R1.md §5), ported from the tested prototype (prototype/games-r1).
// Each engine draws into a container and resolves with a points score (D-114 point rules, mirrored by the API's NORMS
// in services/api/src/games/scoring.ts). Rounds are seeded so a challenge replays the same trials for both relatives.
import { toArabicDigits as AR } from '@qurba/calendar';

export type GameId = 'matrix' | 'seq' | 'eagle' | 'color' | 'pattern' | 'rotate';
export type Ability = 'memory' | 'attention' | 'reasoning';
export const GAME_IDS: GameId[] = ['matrix', 'seq', 'eagle', 'color', 'pattern', 'rotate'];

/**
 * #71 A: how a round is played and when it ends. Each game takes the mode that measures its ability (docs/ux/GAMES-R2.md):
 *  - time_attack: as many as you can in a fixed time (Color Challenge, 45 s);
 *  - fixed_trials: a fixed number of trials, the difficulty adapting to you (Memory Matrix, Eagle Eye);
 *  - survival: until the lives run out, each success longer (Sequence Recall);
 *  - progressive_levels: a fixed number of items, each harder than the last (Pattern Detective, Shape Rotation).
 */
export type RoundMode = 'time_attack' | 'fixed_trials' | 'survival' | 'progressive_levels';
export const MODE_NAME: Record<RoundMode, string> = { time_attack: 'سباق مع الوقت', fixed_trials: 'عدد ثابت من المحاولات', survival: 'حتى تنفد المحاولات', progressive_levels: 'مستويات تتصاعد' };
export interface GameInfo { ability: Ability; name: string; len: string; seconds: number; goal: string; steps: string[]; timed: boolean; mode: RoundMode; rule: string }
/** #80: the version of the rules a round is played under; rounds of earlier rules are never compared with these. */
export const RULES = 2;
/** How a round ended (#80): all its trials played, the time ran out, or the attempts ran out. */
export const END = { done: 0, time: 1, lives: 2 } as const;
export const GAMES: Record<GameId, GameInfo> = {
  matrix: { ability: 'memory', name: 'ذاكرة المواقع', len: '٩٠ ثانية', seconds: 90, goal: 'تضيء مربعات للحظة. تذكّر أماكنها، ثم المسها.', steps: ['انظر إلى المربعات التي تضيء.', 'بعد أن تنطفئ، المس الأماكن نفسها بأي ترتيب.', 'إن أصبت كلها زاد عدد المربعات، وإن أخطأت نقص واحدًا.'], timed: true, mode: 'fixed_trials', rule: 'حتى ١٢ محاولة في ٩٠ ثانية. يزيد عدد المربعات حين تصيب كلها، وينقص واحدًا حين تخطئ.' },
  seq: { ability: 'memory', name: 'تسلسل الأشكال', len: '٩٠ ثانية', seconds: 90, goal: 'تضيء الأشكال واحدًا بعد الآخر. أعد الترتيب نفسه.', steps: ['شاهد الأشكال وهي تضيء بالترتيب.', 'المسها بالترتيب نفسه.', 'كل مرة تنجح يطول التسلسل شكلًا. لك محاولتان عند الخطأ.'], timed: true, mode: 'survival', rule: '٩٠ ثانية ومحاولتان. كل تسلسل تعيده يطول شكلًا، حتى ١٤ تسلسلًا.' },
  eagle: { ability: 'attention', name: 'عين الصقر', len: '٩٠ ثانية', seconds: 90, goal: 'يظهر حرف في الوسط وطائر على الأطراف للحظة. تذكّر الاثنين.', steps: ['ثبّت نظرك على النقطة في الوسط.', 'يظهر حرف في الوسط وطائر في مكان ما حوله لجزء من الثانية.', 'اختر الحرف، ثم المس مكان الطائر. كلما أصبت قصرت مدة الظهور.'], timed: true, mode: 'fixed_trials', rule: 'حتى ١٥ محاولة في ٩٠ ثانية. يقصر وقت الظهور حين تصيب، ويطول قليلًا حين تخطئ.' },
  color: { ability: 'attention', name: 'تحدي الألوان', len: '٤٥ ثانية', seconds: 45, goal: 'هل معنى الكلمة العليا يطابق لون الكلمة السفلى؟', steps: ['اقرأ معنى الكلمة العليا، ولا تهتم بلونها.', 'انظر إلى لون الكلمة السفلى، ولا تهتم بمعناها.', 'اضغط «نعم» إن تطابقا، و«لا» إن اختلفا. أجب عن أكثر ما تستطيع في ٤٥ ثانية.'], timed: true, mode: 'time_attack', rule: '٤٥ ثانية. أجب عن أكثر ما تستطيع بدقة.' },
  pattern: { ability: 'reasoning', name: 'اكتشف النمط', len: '٦٠ ثانية', seconds: 60, goal: 'سلسلة أشكال تتبع قاعدة. اختر الشكل الذي يأتي بعدها.', steps: ['تأمّل كيف يتغير الشكل من خانة إلى التي تليها.', 'قد يتغير العدد أو الاتجاه أو النوع أو الامتلاء.', 'اختر من الخيارات الأربعة ما يكمل السلسلة. حتى عشرة أسئلة في ٦٠ ثانية.'], timed: true, mode: 'progressive_levels', rule: 'حتى عشرة أسئلة في ٦٠ ثانية، كل سؤال أصعب من الذي قبله.' },
  rotate: { ability: 'reasoning', name: 'تدوير الأشكال', len: '٩٠ ثانية', seconds: 90, goal: 'هل الشكل الثاني هو الأول بعد تدويره، أم صورته في المرآة؟', steps: ['الشكل الثاني هو الأول نفسه مُدارًا، أو صورته في المرآة.', 'دوّره في ذهنك، ولا يمكن قلبه.', 'اختر «نفس الشكل» أو «معكوس». حتى ستة عشر سؤالًا في ٩٠ ثانية.'], timed: true, mode: 'progressive_levels', rule: 'حتى ١٦ سؤالًا في ٩٠ ثانية. الزوايا تصعب بعد السؤال السادس، والسرعة تزيد النقاط.' },
};
export const ABILITY_NAME: Record<Ability, string> = { memory: 'الذاكرة', attention: 'التركيز', reasoning: 'الاستدلال' };

export interface RoundResult { score: number; line: string; detail: Record<string, number> & { correct?: number; total?: number }; tutorialNote?: string }
export interface Hud { progress(i: number, n: number): void; timer(left: number, total: number): void; feedback(ok: boolean, text?: string): void; announce(text: string): void; lives?(left: number, total: number): void; level?(n: number, best?: boolean): void; cue?(kind: 'tick' | 'level' | 'end'): void }

export class Abort extends Error {}
/** #80: the round's total time ran out (thrown by sleep and choose once the deadline has passed). */
export class TimeUp extends Error {}
/** mulberry32: the same seed gives the same round to both relatives of a challenge. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface Ctl { paused: boolean; aborted: boolean; cleanups: (() => void)[]; pausedAt?: number; pausedTotal?: number }

/**
 * #71 B5: the round's own clock. It runs on performance.now() (monotonic) and stops while the game is paused, so a
 * pause never costs time, and a timer does not drift the way counting setTimeout steps does.
 */
export function activeNow(ctl: Ctl, raw = performance.now()): number {
  const pausing = ctl.paused && ctl.pausedAt !== undefined ? raw - ctl.pausedAt : 0;
  return raw - (ctl.pausedTotal ?? 0) - pausing;
}
export function setPaused(ctl: Ctl, on: boolean, raw = performance.now()) {
  if (on && !ctl.paused) { ctl.paused = true; ctl.pausedAt = raw; }
  else if (!on && ctl.paused) { ctl.pausedTotal = (ctl.pausedTotal ?? 0) + (raw - (ctl.pausedAt ?? raw)); ctl.paused = false; ctl.pausedAt = undefined; }
}
export interface Api {
  tutorial: boolean; rand: () => number; arena: HTMLElement; hud: Hud;
  /** #80: the round's end on its own clock (null in training): display, answers, feedback and transitions all count. */
  deadline: number | null;
  sleep(ms: number): Promise<void>;
  choose(root: HTMLElement): Promise<string>;
  /** The answer and the round time it was given at (for a deadline: an answer after it does not count). */
  chooseAt(root: HTMLElement): Promise<{ v: string; t: number }>;
  coach(html: string | null): void;
  shake(el: HTMLElement): void;
  now(): number;
}

export function makeApi(arena: HTMLElement, hud: Hud, ctl: Ctl, tutorial: boolean, seed: number, reduced: boolean, seconds: number | null = null): Api {
  // #80: the total time starts now, when the round itself starts (after the countdown), and stops only while paused.
  const total = !tutorial && seconds ? seconds * 1000 : null;
  const deadline = total !== null ? activeNow(ctl) + total : null;
  const over = () => deadline !== null && activeNow(ctl) >= deadline;
  if (deadline !== null) {
    // The visible countdown, on the same clock, with a soft tick in the last five seconds.
    let last = -1;
    const tick = () => {
      if (ctl.aborted) return;
      const left = Math.max(0, (deadline - activeNow(ctl)) / 1000);
      hud.timer(left, total! / 1000);
      const s = Math.ceil(left); if (s <= 5 && s > 0 && s !== last) { last = s; hud.cue?.('tick'); }
      if (left > 0) { const t = setTimeout(tick, 100); ctl.cleanups.push(() => clearTimeout(t)); }
    };
    tick();
  }
  return {
    tutorial, rand: rng(seed), arena, hud, deadline,
    now: () => activeNow(ctl),
    async sleep(ms) {
      // Waits ms of round time: the deadline moves on while paused (B5); the round's end cuts it short (#80).
      const want = activeNow(ctl) + ms, end = deadline !== null ? Math.min(want, deadline) : want;
      while (activeNow(ctl) < end) {
        if (ctl.aborted) throw new Abort();
        await new Promise(r => setTimeout(r, Math.max(4, Math.min(50, end - activeNow(ctl)))));
      }
      if (ctl.aborted) throw new Abort();
      if (end < want && over()) throw new TimeUp();
    },
    choose(root) { return this.chooseAt(root).then(x => x.v); },
    chooseAt(root) {
      return new Promise((resolve, reject) => {
        if (over()) { reject(new TimeUp()); return; }
        let watch: ReturnType<typeof setTimeout> | undefined;
        const stop = () => { root.removeEventListener('click', h); if (watch) clearTimeout(watch); };
        const h = (e: Event) => {
          const b = (e.target as HTMLElement).closest<HTMLElement>('[data-v]');
          if (!b || !root.contains(b) || (b as HTMLButtonElement).disabled || ctl.paused) return;
          const t = activeNow(ctl);
          stop();
          // An answer that arrives after the deadline does not count, even if its tap beat the timer (#80, #71 B5).
          if (deadline !== null && t > deadline) reject(new TimeUp()); else resolve({ v: b.dataset.v!, t });
        };
        root.addEventListener('click', h);
        if (deadline !== null) {
          const poll = () => { if (ctl.aborted) return; if (over()) { stop(); reject(new TimeUp()); return; } watch = setTimeout(poll, Math.max(4, Math.min(50, deadline - activeNow(ctl)))); };
          poll();
        }
        ctl.cleanups.push(() => { stop(); reject(new Abort()); });
      });
    },
    coach(html) {
      let c = arena.querySelector<HTMLElement>('.gm-coach');
      if (!html) { c?.remove(); return; }
      if (!c) { c = document.createElement('p'); c.className = 'gm-coach'; arena.append(c); }
      c.innerHTML = html;
    },
    shake(el) { if (reduced) return; el.classList.remove('gm-shake'); void el.offsetWidth; el.classList.add('gm-shake'); },
  };
}

// ───────── Drawing helpers ─────────
type Shape = 'circle' | 'square' | 'triangle' | 'star' | 'arrow' | 'diamond';
const SHAPE_NAME: Record<Shape, string> = { circle: 'دائرة', square: 'مربع', triangle: 'مثلث', star: 'نجمة', arrow: 'سهم', diamond: 'معيّن' };
export function shapePath(kind: Shape, cx: number, cy: number, r: number): string {
  switch (kind) {
    case 'circle': return `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
    case 'square': return `<rect x="${cx - r * .85}" y="${cy - r * .85}" width="${r * 1.7}" height="${r * 1.7}" rx="${r * .15}"/>`;
    case 'triangle': return `<path d="M${cx} ${cy - r} L${cx + r * .95} ${cy + r * .75} L${cx - r * .95} ${cy + r * .75} Z" stroke-linejoin="round"/>`;
    case 'star': { let d = ''; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .45 : r; d += (i ? 'L' : 'M') + (cx + rr * Math.cos(a)).toFixed(1) + ' ' + (cy + rr * Math.sin(a)).toFixed(1); } return `<path d="${d}Z" stroke-linejoin="round"/>`; }
    case 'arrow': return `<path d="M${cx} ${cy - r} L${cx + r * .7} ${cy - r * .1} L${cx + r * .28} ${cy - r * .1} L${cx + r * .28} ${cy + r} L${cx - r * .28} ${cy + r} L${cx - r * .28} ${cy - r * .1} L${cx - r * .7} ${cy - r * .1} Z" stroke-linejoin="round"/>`;
    case 'diamond': return `<path d="M${cx} ${cy - r} L${cx + r * .8} ${cy} L${cx} ${cy + r} L${cx - r * .8} ${cy} Z"/>`;
  }
}
export const bird = (x: number, y: number, s: number) => `<path class="gm-bird" d="M${x - s} ${y} Q${x - s / 2} ${y - s * .7} ${x} ${y} Q${x + s / 2} ${y - s * .7} ${x + s} ${y} Q${x + s / 2} ${y - s * .2} ${x} ${y + s * .35} Q${x - s / 2} ${y - s * .2} ${x - s} ${y} Z"/>`;
export const PENTO: Record<string, [number, number][]> = { F: [[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]], L: [[0, 0], [0, 1], [0, 2], [0, 3], [1, 3]], N: [[1, 0], [1, 1], [1, 2], [0, 2], [0, 3]], P: [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2]], Y: [[1, 0], [0, 1], [1, 1], [1, 2], [1, 3]] };
export function polySVG(cells: [number, number][], cx: number, cy: number, u: number, angle: number, mirror: boolean, alt = false): string {
  const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
  const ox = (Math.min(...xs) + Math.max(...xs) + 1) / 2, oy = (Math.min(...ys) + Math.max(...ys) + 1) / 2;
  const rects = cells.map(([x, y]) => `<rect x="${(x - ox) * u}" y="${(y - oy) * u}" width="${u}" height="${u}" rx="${u * .12}" class="${alt ? 'gm-poly alt' : 'gm-poly'}"/>`).join('');
  return `<g transform="translate(${cx} ${cy}) rotate(${angle}) scale(${mirror ? -1 : 1} 1)">${rects}</g>`;
}
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const el = (cls: string, tag = 'div') => { const d = document.createElement(tag); d.className = cls; return d; };

// ───────── 1. Memory Matrix ─────────
async function matrix(api: Api): Promise<RoundResult> {
  const trials = api.tutorial ? 3 : 12; let n = api.tutorial ? 2 : 3, score = 0, maxOk = 0, full = 0, played = 0, end: number = END.done;
  const p = el('gm-prompt', 'p'); api.arena.append(p);
  const grid = el('gm-grid'); api.arena.append(grid);
  const t0 = api.now();
  try { for (let t = 0; t < trials; t++) {
    api.hud.progress(t, trials);
    const size = n <= 4 ? 3 : n <= 7 ? 4 : n <= 10 ? 5 : 6;
    grid.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
    grid.innerHTML = Array.from({ length: size * size }, (_, i) => `<button type="button" data-v="${i}" aria-label="مربع ${AR(i + 1)}" disabled></button>`).join('');
    const cells = [...grid.children] as HTMLButtonElement[];
    const target = new Set<number>(); while (target.size < n) target.add(Math.floor(api.rand() * size * size));
    p.textContent = `تذكّر ${AR(n)} ${n === 2 ? 'مربعين' : 'مربعات'}`; api.hud.level?.(n);
    await api.sleep(400);
    target.forEach(i => cells[i]!.classList.add('lit')); api.hud.announce(`أضاءت ${AR(n)} مربعات`);
    await api.sleep(api.tutorial ? 1800 : 1200);
    target.forEach(i => cells[i]!.classList.remove('lit'));
    if (api.tutorial && t === 0) api.coach('المس الأماكن التي أضاءت. الترتيب لا يهم.');
    p.textContent = 'المس المربعات التي أضاءت';
    cells.forEach(c => { c.disabled = false; });
    let hit = 0, wrong = false; const done = new Set<number>();
    while (hit < n && !wrong) {
      const v = Number(await api.choose(grid)); if (done.has(v)) continue; done.add(v);
      const c = cells[v]!; c.disabled = true;
      if (target.has(v)) { c.classList.add('hit'); c.innerHTML = CHECK; hit++; score += n * 10; }
      else { c.classList.add('miss'); c.innerHTML = CROSS; wrong = true; api.shake(grid); }
    }
    cells.forEach(c => { c.disabled = true; });
    if (wrong) { target.forEach(i => { if (!done.has(i)) cells[i]!.classList.add('reveal'); }); api.hud.feedback(false, `${AR(hit)} من ${AR(n)}`); if (api.tutorial) api.coach('لا بأس. المربعات المحددة بإطار هي التي فاتتك.'); n = Math.max(api.tutorial ? 2 : 3, n - 1); }
    else { api.hud.feedback(true, 'كلها صحيحة'); full++; if (n > maxOk) api.hud.cue?.('level'); maxOk = Math.max(maxOk, n); if (api.tutorial) api.coach('أحسنت. في الجولة الحقيقية يزيد العدد كلما أصبت.'); n = Math.min(14, n + 1); }
    played++;
    await api.sleep(900);
  } } catch (e) { if (!(e instanceof TimeUp)) throw e; end = END.time; }
  api.hud.progress(played, trials);
  return { score, line: `أعلى مستوى أنهيته كاملًا: ${AR(maxOk)} مربعات`, detail: { maxLevel: maxOk, correct: full, total: played, of: trials, end, secs: Math.round((api.now() - t0) / 1000) } };
}

// ───────── 2. Sequence Recall ─────────
async function seq(api: Api): Promise<RoundResult> {
  const KINDS: Shape[] = ['circle', 'square', 'triangle', 'star'];
  const p = el('gm-prompt', 'p'); api.arena.append(p);
  const lives = el('gm-lives'); lives.setAttribute('aria-label', 'المحاولات'); api.arena.append(lives);
  const pads = el('gm-pads'); api.arena.append(pads);
  pads.innerHTML = KINDS.map((k, i) => `<button type="button" class="gm-pad" data-v="${i}" aria-label="${SHAPE_NAME[k]}" disabled><svg viewBox="0 0 60 60" aria-hidden="true"><g class="gm-shape">${shapePath(k, 30, 30, 22)}</g></svg><small>${SHAPE_NAME[k]}</small></button>`).join('');
  const padEls = [...pads.children] as HTMLButtonElement[];
  let len = api.tutorial ? 2 : 3, life = 2, best = 0, rounds = 0, done = 0, score = 0, okN = 0, end: number = END.done; const maxRounds = api.tutorial ? 2 : 14;
  const t0 = api.now();
  const flash = async (i: number, on = 600) => { padEls[i]!.classList.add('on'); try { await api.sleep(on); } finally { padEls[i]!.classList.remove('on'); } };
  try { while (life > 0 && rounds < maxRounds) {
    rounds++;
    lives.innerHTML = [0, 1].map(i => `<i class="${i < life ? '' : 'lost'}"></i>`).join(''); api.hud.lives?.(life, 2); api.hud.level?.(len);
    api.hud.progress(Math.min(len - 2, 8), 9);
    const seqv = Array.from({ length: len }, () => Math.floor(api.rand() * 4));
    p.textContent = `شاهد الترتيب (${AR(len)} أشكال)`; padEls.forEach(b => { b.disabled = true; });
    await api.sleep(500);
    for (const i of seqv) { await flash(i, api.tutorial ? 800 : 600); api.hud.announce(SHAPE_NAME[KINDS[i]!]); await api.sleep(api.tutorial ? 350 : 250); }
    p.textContent = 'أعد الترتيب نفسه'; padEls.forEach(b => { b.disabled = false; });
    if (api.tutorial && rounds === 1) api.coach('المس الأشكال بالترتيب الذي أضاءت به.');
    let ok = true;
    for (let k = 0; k < len; k++) {
      const v = Number(await api.choose(pads));
      flash(v, 220).catch(() => undefined);
      if (v !== seqv[k]) { ok = false; break; }
    }
    padEls.forEach(b => { b.disabled = true; });
    if (ok) { best = Math.max(best, len); score += len * 25; okN++; api.hud.feedback(true, `${AR(len)} أشكال صحيحة`); api.hud.cue?.('level'); len++; if (api.tutorial) api.coach('أحسنت. كل مرة يزيد شكل.'); }
    else { life--; api.hud.feedback(false, life ? 'خطأ. بقيت محاولة' : 'انتهت المحاولات'); api.shake(pads); if (api.tutorial) api.coach('لا بأس. لك محاولتان في الجولة الحقيقية.'); }
    done++;
    await api.sleep(700);
  } if (life === 0) end = END.lives; } catch (e) { if (!(e instanceof TimeUp)) throw e; end = END.time; }
  api.hud.lives?.(life, 2);
  return { score, line: `أطول تسلسل تذكّرته: ${AR(best)}`, detail: { span: best, correct: okN, total: done, of: maxRounds, end, secs: Math.round((api.now() - t0) / 1000) } };
}

// ───────── 3. Eagle Eye ─────────
async function eagle(api: Api): Promise<RoundResult> {
  const trials = api.tutorial ? 3 : 15; let dur = api.tutorial ? 900 : 450, ok = 0, fastest = 0, score = 0, done = 0, end: number = END.done;
  const t0 = api.now();
  const LET = ['ب', 'ت'];
  const p = el('gm-prompt', 'p'); api.arena.append(p);
  const eye = el('gm-eye'); api.arena.append(eye);
  const ans = el('gm-answer'); api.arena.append(ans);
  const pos = (i: number) => { const a = -Math.PI / 2 + i * Math.PI / 4; return { x: 50 + 38 * Math.cos(a), y: 50 + 38 * Math.sin(a) }; };
  const slot = (i: number, inner: string, btn = false) => { const { x, y } = pos(i); return btn ? `<button type="button" class="gm-slot" data-v="${i}" aria-label="الموضع ${AR(i + 1)}" style="right:${x}%;top:${y}%"></button>` : `<span class="gm-slot" style="right:${x}%;top:${y}%">${inner}</span>`; };
  const birdSvg = `<svg viewBox="0 0 40 40" width="100%" height="100%" aria-hidden="true">${bird(20, 20, 15)}</svg>`;
  try { for (let t = 0; t < trials; t++) {
    api.hud.progress(t, trials); ans.innerHTML = '';
    const letter = Math.floor(api.rand() * 2), where = Math.floor(api.rand() * 8), nd = api.tutorial ? 0 : Math.min(5, Math.floor(t / 3));
    const dis = new Set<number>(); while (dis.size < nd) { const d = Math.floor(api.rand() * 8); if (d !== where) dis.add(d); }
    p.textContent = 'ثبّت نظرك على النقطة';
    eye.innerHTML = '<span class="gm-center"><span class="gm-fix"></span></span>';
    await api.sleep(api.tutorial ? 1000 : 700);
    eye.innerHTML = `<span class="gm-center">${LET[letter]}</span>${slot(where, birdSvg)}${[...dis].map(d => slot(d, `<svg viewBox="0 0 40 40" width="70%" height="70%" aria-hidden="true"><g class="gm-distractor">${shapePath('diamond', 20, 20, 12)}</g></svg>`)).join('')}`;
    await api.sleep(dur);
    eye.innerHTML = `<span class="gm-center"><span class="gm-mask"></span></span>${Array.from({ length: 8 }, (_, i) => slot(i, '<span class="gm-mask"></span>')).join('')}`;
    await api.sleep(250);
    eye.innerHTML = '<span class="gm-center"></span>';
    p.textContent = 'أيّ حرف ظهر في الوسط؟';
    ans.innerHTML = LET.map((l, i) => `<button type="button" class="gm-btn quiet big" data-v="${i}">${l}</button>`).join('');
    if (api.tutorial && t === 0) api.coach('الحرفان متشابهان: انتبه للنقاط.');
    const gotL = Number(await api.choose(ans)); ans.innerHTML = '';
    p.textContent = 'أين ظهر الطائر؟';
    eye.innerHTML = `<span class="gm-center">${LET[gotL]}</span>${Array.from({ length: 8 }, (_, i) => slot(i, '', true)).join('')}`;
    if (api.tutorial && t === 0) api.coach('المس الدائرة التي ظهر فيها الطائر.');
    const gotW = Number(await api.choose(eye));
    const right = gotL === letter && gotW === where;
    const at = eye.querySelector<HTMLElement>(`[data-v="${where}"]`); if (at) at.innerHTML = birdSvg;
    if (right) { ok++; score += Math.round(45000 / dur); fastest = fastest ? Math.min(fastest, dur) : dur; api.hud.feedback(true, `صحيح في ${AR(dur)} م.ث`); dur = Math.max(100, dur - 40); }
    else { api.hud.feedback(false, gotL !== letter ? `كان الحرف «${LET[letter]}»` : 'الطائر كان هنا'); api.shake(eye); dur = Math.min(800, dur + 40); }
    if (api.tutorial) api.coach(right ? 'أحسنت. كلما أصبت قصرت مدة الظهور.' : 'لا بأس. ركّز على الوسط، ولاحظ الأطراف بطرف عينك.');
    done++;
    await api.sleep(api.tutorial ? 1100 : 800);
  } } catch (e) { if (!(e instanceof TimeUp)) throw e; end = END.time; }
  return { score, line: `${AR(ok)} صحيحة من ${AR(done)}${fastest ? ` · أسرع رؤية ${AR(fastest)} ملّي ثانية` : ''}`, detail: { correct: ok, total: done, of: trials, fastest, end, secs: Math.round((api.now() - t0) / 1000) } };
}

// ───────── 4. Color Challenge ─────────
async function color(api: Api, ctl: Ctl): Promise<RoundResult> {
  const C = [{ n: 'أحمر', c: 'red' }, { n: 'أزرق', c: 'blue' }, { n: 'أصفر', c: 'amber' }];
  const p = el('gm-prompt', 'p'); p.textContent = 'هل معنى العليا = لون السفلى؟'; api.arena.append(p);
  const cards = el('gm-ccards'); api.arena.append(cards);
  const ans = el('gm-answer'); api.arena.append(ans);
  ans.innerHTML = '<button type="button" class="gm-btn primary big" data-v="1">نعم</button><button type="button" class="gm-btn quiet big" data-v="0">لا</button>';
  let right = 0, wrong = 0, items = 0, end: number = END.done;
  const pick = () => Math.floor(api.rand() * 3);
  const keyH = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') ans.querySelector<HTMLElement>('[data-v="1"]')?.click(); if (e.key === 'ArrowLeft') ans.querySelector<HTMLElement>('[data-v="0"]')?.click(); };
  document.addEventListener('keydown', keyH);
  ctl.cleanups.push(() => document.removeEventListener('keydown', keyH));
  // #71 B5, #80: the 45 seconds are the round's own clock (makeApi), and an answer after them does not count.
  const t0 = api.now();
  try {
    while (api.tutorial ? items < 4 : true) {
      const meaning = pick(), topInk = pick(), match = api.rand() < 0.5;
      const bottomInk = match ? meaning : (meaning + 1 + Math.floor(api.rand() * 2)) % 3, bottomWord = pick();
      cards.innerHTML = `<div class="gm-ccard"><small>المعنى</small><span class="ink-${C[topInk]!.c}">${C[meaning]!.n}</span></div><div class="gm-ccard"><small>اللون</small><span class="ink-${C[bottomInk]!.c}">${C[bottomWord]!.n}</span></div>`;
      if (api.tutorial) { api.coach(items === 0 ? `العليا معناها «${C[meaning]!.n}». السفلى لونها ${C[bottomInk]!.n}. ${match ? 'تطابقا، فالجواب «نعم».' : 'اختلفا، فالجواب «لا».'}` : 'تجاهل لون العليا ومعنى السفلى.'); api.hud.progress(items, 4); }
      const winner = await api.chooseAt(ans);
      items++;
      if ((winner.v === '1') === match) { right++; api.hud.feedback(true); } else { wrong++; api.hud.feedback(false, match ? 'كانا متطابقين' : 'كانا مختلفين'); api.shake(cards); }
      await api.sleep(api.tutorial ? 900 : 120);
    }
  } catch (e) { if (!(e instanceof TimeUp)) throw e; end = END.time; } finally { document.removeEventListener('keydown', keyH); }
  const acc = items ? Math.round(100 * right / items) : 0;
  return { score: right * 50, line: `${AR(right)} إجابة صحيحة · الدقة ${AR(acc)}٪`, detail: { correct: right, wrong, total: items, end, secs: Math.round((api.now() - t0) / 1000) }, tutorialNote: 'الجولة الحقيقية ٤٥ ثانية: أجب بسرعة ودقة.' };
}

// ───────── 5. Pattern Detective ─────────
interface El { shape: Shape; n?: number; rot?: number; fill?: 'solid' | 'hollow'; size?: 's' | 'm' | 'l' }
function elSVG(e: El, s = 52): string {
  const c = s / 2, sz = { s: 0.55, m: 0.75, l: 0.95 }[e.size ?? 'm'];
  const cls = 'gm-el' + (e.fill === 'hollow' ? ' hollow' : '');
  if ((e.n ?? 1) === 1) return `<svg viewBox="0 0 ${s} ${s}" width="100%" height="100%" aria-hidden="true"><g class="${cls}" transform="rotate(${e.rot ?? 0} ${c} ${c})">${shapePath(e.shape, c, c, c * 0.72 * sz)}</g></svg>`;
  const n = e.n!, cols = n <= 4 ? 2 : 3, rows = Math.ceil(n / cols), r = s / (Math.max(cols, rows) * 2.4);
  let out = ''; for (let i = 0; i < n; i++) { const x = ((i % cols) + 0.5) * s / cols, y = (Math.floor(i / cols) + 0.5) * s / rows; out += `<g transform="rotate(${e.rot ?? 0} ${x} ${y})">${shapePath(e.shape, x, y, r)}</g>`; }
  return `<svg viewBox="0 0 ${s} ${s}" width="100%" height="100%" aria-hidden="true"><g class="${cls}">${out}</g></svg>`;
}
const elKey = (e: El) => `${e.shape}|${e.n ?? 1}|${(e.rot ?? 0) % 360}|${e.fill ?? 'solid'}|${e.size ?? 'm'}`;
const elDesc = (e: El) => `${(e.n ?? 1) > 1 ? AR(e.n!) + ' ' : ''}${SHAPE_NAME[e.shape]}${e.fill === 'hollow' ? ' مفرّغ' : ''}${e.rot ? ' مُدار ' + AR(e.rot % 360) + '°' : ''}${e.size && e.size !== 'm' ? (e.size === 's' ? ' صغير' : ' كبير') : ''}`;
export const PATTERNS: ((i: number) => El)[] = [
  i => ({ shape: (['circle', 'square'] as Shape[])[i % 2]! }),
  i => ({ shape: 'circle', n: i + 1 }),
  i => ({ shape: 'arrow', rot: i * 45 }),
  i => ({ shape: 'square', size: (['s', 'm', 'l'] as const)[i % 3] }),
  i => ({ shape: (['circle', 'square', 'triangle'] as Shape[])[i % 3]! }),
  i => ({ shape: 'triangle', n: i + 1, fill: (['solid', 'hollow'] as const)[i % 2] }),
  i => ({ shape: 'arrow', rot: i * 90, fill: (['solid', 'hollow'] as const)[i % 2] }),
  i => ({ shape: (['star', 'circle'] as Shape[])[i % 2]!, n: 5 - i }),
  i => ({ shape: 'arrow', rot: i * 90, n: Math.min(4, i + 1) }),
  i => ({ shape: (['circle', 'square', 'triangle'] as Shape[])[i % 3]!, n: i + 1, fill: (['hollow', 'solid'] as const)[i % 2] }),
];
async function pattern(api: Api): Promise<RoundResult> {
  const order = api.tutorial ? [0, 1] : PATTERNS.map((_, i) => i);
  const p = el('gm-prompt', 'p'); p.textContent = 'ما الذي يأتي بعد ذلك؟'; api.arena.append(p);
  const row = el('gm-seqrow'); api.arena.append(row);
  const opts = el('gm-opts'); api.arena.append(opts);
  let right = 0, score = 0, done = 0, end: number = END.done; const t0 = api.now();
  try { for (let q = 0; q < order.length; q++) {
    api.hud.progress(q, order.length);
    const f = PATTERNS[order[q]!]!, seqv = [0, 1, 2, 3].map(f), ans = f(4);
    row.innerHTML = seqv.map(e => `<span class="gm-cell" role="img" aria-label="${elDesc(e)}">${elSVG(e)}</span>`).join('') + '<span class="gm-cell q" role="img" aria-label="الخانة المطلوبة">؟</span>';
    const muts: ((e: El) => El)[] = [e => ({ ...e, rot: (e.rot ?? 0) + 45 }), e => ({ ...e, n: Math.max(1, (e.n ?? 1) + 1) }), e => ({ ...e, n: Math.max(1, (e.n ?? 1) - 1) }), e => ({ ...e, shape: e.shape === 'circle' ? 'square' : 'circle' }), e => ({ ...e, fill: e.fill === 'hollow' ? 'solid' : 'hollow' }), e => ({ ...e, size: e.size === 'l' ? 's' : 'l' }), () => seqv[3]!];
    const cands: El[] = [ans]; const seen = new Set([elKey(ans)]);
    for (const m of muts.map(m => [api.rand(), m] as const).sort((a, b) => a[0] - b[0]).map(x => x[1])) { const d = m(ans); if (!seen.has(elKey(d))) { seen.add(elKey(d)); cands.push(d); } if (cands.length === 4) break; }
    const shuffled = cands.map(c => [api.rand(), c] as const).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    opts.innerHTML = shuffled.map((e, i) => `<button type="button" data-v="${i}" aria-label="${elDesc(e)}">${elSVG(e)}</button>`).join('');
    if (api.tutorial) api.coach(q === 0 ? 'الشكل يتبادل: دائرة، مربع، دائرة، مربع… فما التالي؟' : 'هنا يزيد العدد واحدًا كل مرة.');
    const v = Number(await api.choose(opts)); const good = elKey(shuffled[v]!) === elKey(ans);
    const ri = shuffled.findIndex(e => elKey(e) === elKey(ans));
    opts.children[ri]!.classList.add('right'); if (!good) { opts.children[v]!.classList.add('wrong'); api.shake(opts); }
    row.lastElementChild!.outerHTML = `<span class="gm-cell solved">${elSVG(ans)}</span>`;
    if (good) { right++; score += 100 + 20 * order[q]!; api.hud.feedback(true); } else api.hud.feedback(false, 'الصحيح محدد');
    done++;
    await api.sleep(good ? 700 : 1100);
  } } catch (e) { if (!(e instanceof TimeUp)) throw e; end = END.time; }
  const secs = Math.round((api.now() - t0) / 1000);
  return { score, line: `${AR(right)} صحيحة من ${AR(done)} في ${AR(secs)} ثانية`, detail: { correct: right, total: done, of: order.length, secs, end } };
}

// ───────── 6. Shape Rotation ─────────
async function rotate(api: Api): Promise<RoundResult> {
  const trials = api.tutorial ? 3 : 16; const keys = Object.keys(PENTO);
  const p = el('gm-prompt', 'p'); p.textContent = 'هل الشكلان متطابقان بعد التدوير؟'; api.arena.append(p);
  const pairs = el('gm-pairs'); api.arena.append(pairs);
  const ans = el('gm-answer'); api.arena.append(ans);
  ans.innerHTML = '<button type="button" class="gm-btn primary big" data-v="same">نفس الشكل</button><button type="button" class="gm-btn quiet big" data-v="mirror">معكوس</button>';
  let right = 0, score = 0, done = 0, end: number = END.done; const rts: number[] = []; const t0 = api.now();
  try { for (let t = 0; t < trials; t++) {
    api.hud.progress(t, trials);
    const k = keys[Math.floor(api.rand() * keys.length)]!, base = Math.floor(api.rand() * 4) * 90;
    const steps = api.tutorial ? [90, 180, 90][t]! : [90, 180, 270, 60, 120, 240][Math.floor(api.rand() * (t < 6 ? 3 : 6))]!;
    const mirror = api.tutorial ? [false, true, false][t]! : api.rand() < 0.5;
    pairs.innerHTML = `<span class="gm-box"><svg viewBox="-50 -50 100 100" width="110" height="110" role="img" aria-label="الشكل الأول">${polySVG(PENTO[k]!, 0, 0, 16, base, false)}</svg></span><span class="gm-box"><svg viewBox="-50 -50 100 100" width="110" height="110" role="img" aria-label="الشكل الثاني">${polySVG(PENTO[k]!, 0, 0, 16, base + steps, mirror, true)}</svg></span>`;
    if (api.tutorial) api.coach(t === 0 ? 'الثاني هو الأول بعد تدويره ربع دورة.' : t === 1 ? 'الثاني صورة الأول في المرآة: لا يطابقه مهما دوّرته.' : 'دوّره في ذهنك ثم أجب.');
    const st = api.now(); const v = await api.choose(ans); const rt = api.now() - st; rts.push(rt);
    const good = (v === 'mirror') === mirror;
    if (good) { right++; score += 60 + clamp(Math.round((3000 - rt) / 50), 0, 60); api.hud.feedback(true); } else { api.hud.feedback(false, mirror ? 'كان معكوسًا' : 'كان نفس الشكل'); api.shake(pairs); }
    done++;
    await api.sleep(api.tutorial ? 1200 : 600);
  } } catch (e) { if (!(e instanceof TimeUp)) throw e; end = END.time; }
  const avg = rts.length ? Math.round(rts.reduce((a, b) => a + b, 0) / rts.length / 100) / 10 : 0;
  return { score, line: `${AR(right)} صحيحة من ${AR(done)} · متوسط ${AR(avg)} ثانية`, detail: { correct: right, total: done, of: trials, avgDeciSec: Math.round(avg * 10), end, secs: Math.round((api.now() - t0) / 1000) } };
}

export const RUN: Record<GameId, (api: Api, ctl: Ctl) => Promise<RoundResult>> = { matrix, seq, eagle, color, pattern, rotate };

/** Small art for game cards (tokens only, through CSS classes). */
export function gameArt(id: GameId): string {
  switch (id) {
    case 'matrix': { let s = ''; const lit = [1, 3, 5, 8]; for (let i = 0; i < 9; i++) s += `<rect x="${(i % 3) * 22 + 4}" y="${Math.floor(i / 3) * 22 + 4}" width="18" height="18" rx="4" class="${lit.includes(i) ? 'a-on' : 'a-off'}"/>`; return `<svg viewBox="0 0 72 72" aria-hidden="true">${s}</svg>`; }
    case 'seq': return `<svg viewBox="0 0 72 72" aria-hidden="true"><g class="a-line">${shapePath('circle', 20, 20, 11)}${shapePath('square', 52, 20, 11)}${shapePath('triangle', 20, 52, 12)}</g><g class="a-on">${shapePath('star', 52, 52, 13)}</g></svg>`;
    case 'eagle': return `<svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="32" class="a-ring"/><text x="36" y="44" text-anchor="middle" class="a-letter">ب</text>${bird(56, 18, 9)}</svg>`;
    case 'color': return '<svg viewBox="0 0 72 72" aria-hidden="true"><rect x="6" y="8" width="60" height="24" rx="6" class="a-card"/><text x="36" y="26" text-anchor="middle" class="a-word ink-blue">أحمر</text><rect x="6" y="40" width="60" height="24" rx="6" class="a-card"/><text x="36" y="58" text-anchor="middle" class="a-word ink-red">أصفر</text></svg>';
    case 'pattern': return `<svg viewBox="0 0 72 72" aria-hidden="true"><g class="a-on">${shapePath('arrow', 12, 36, 9)}</g><g class="a-on" transform="rotate(90 30 36)">${shapePath('arrow', 30, 36, 9)}</g><g class="a-on" transform="rotate(180 48 36)">${shapePath('arrow', 48, 36, 9)}</g><text x="64" y="44" text-anchor="middle" class="a-q">؟</text></svg>`;
    case 'rotate': return `<svg viewBox="0 0 72 72" aria-hidden="true">${polySVG(PENTO.F!, 18, 36, 6, 0, false)}${polySVG(PENTO.F!, 54, 36, 6, 90, false, true)}</svg>`;
  }
}

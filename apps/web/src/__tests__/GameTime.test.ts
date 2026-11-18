import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { END, GAMES, GAME_IDS, RUN, makeApi, setPaused, type Ctl, type Hud } from '../games/engines';

// #80: each game has a fixed total time from the start of the round, display time included; trials are not reduced.
const hud = (times: number[]): Hud => ({ progress: () => undefined, timer: l => times.push(l), feedback: () => undefined, announce: () => undefined });
let T = 0;
beforeEach(() => { T = 0; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); vi.spyOn(performance, 'now').mockImplementation(() => T); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ''; });
/** Advances the fake clock and the timers together, in small steps. */
async function advance(ms: number) { for (let i = 0; i < ms / 50; i++) { T += 50; await vi.advanceTimersByTimeAsync(50); } }

describe('#80: the owner\'s durations', () => {
  it('90/90/90/45/60/90 seconds, and the trials kept at 12, 15 and 16', () => {
    expect(GAME_IDS.map(g => GAMES[g].seconds)).toEqual([90, 90, 90, 45, 60, 90]);
    expect(GAMES.matrix.rule).toMatch(/١٢ محاولة/); expect(GAMES.eagle.rule).toMatch(/١٥ محاولة/); expect(GAMES.rotate.rule).toMatch(/١٦ سؤالًا/);
  });

  for (const g of GAME_IDS) {
    it(`«${GAMES[g].name}» ends at ${GAMES[g].seconds} s even with nobody answering (display time counts)`, async () => {
      const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
      const arena = document.createElement('div'); document.body.append(arena);
      const times: number[] = [];
      let out: Awaited<ReturnType<typeof RUN.matrix>> | null = null;
      void RUN[g](makeApi(arena, hud(times), ctl, false, 7, true, GAMES[g].seconds), ctl).then(r => { out = r; });
      await advance(GAMES[g].seconds * 1000 - 200);
      expect(out).toBeNull(); // still running just before
      await advance(400);
      expect(out).not.toBeNull();
      expect(out!.detail.end).toBe(END.time);
      expect(out!.detail.total).toBe(0); // nothing answered: nothing counted wrong
      expect(times[0]).toBe(GAMES[g].seconds);
      expect(times.at(-1)).toBe(0);
    });
  }

  it('a pause stops the total time; resuming continues where it was', async () => {
    const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
    const arena = document.createElement('div'); document.body.append(arena);
    let done = false;
    void RUN.pattern(makeApi(arena, hud([]), ctl, false, 3, true, 60), ctl).then(() => { done = true; });
    await advance(30_000);
    setPaused(ctl, true); await advance(120_000); // two minutes away
    expect(done).toBe(false);
    setPaused(ctl, false); await advance(29_000);
    expect(done).toBe(false);
    await advance(1_500);
    expect(done).toBe(true);
  });

  it('an answer that lands after the deadline is not counted; training has no time', async () => {
    const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
    const arena = document.createElement('div'); document.body.append(arena);
    let out: { detail: { total?: number } } | null = null;
    void RUN.rotate(makeApi(arena, hud([]), ctl, false, 3, true, 90), ctl).then(r => { out = r; });
    await advance(100);
    arena.querySelector<HTMLElement>('[data-v="same"]')!.click(); // one answer in time
    await advance(700);
    T += 95_000; // the clock jumps past the deadline before the timer fires…
    arena.querySelector<HTMLElement>('[data-v="same"]')!.click(); // …and a tap arrives
    await advance(100);
    expect(out!.detail.total).toBe(1);
    const tut = makeApi(document.createElement('div'), hud([]), { paused: false, aborted: false, cleanups: [] }, true, 1, true, 90);
    expect(tut.deadline).toBeNull();
  });
});

import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePlay, MeasureCard, ProgressCard, Results } from '../games/Games';
import { activeNow, makeApi, RUN, setPaused, type Ctl, type Hud } from '../games/engines';
import type { RoundAnswer } from '../games/api';

// Issue #71 (games round 2): a pausable clock, fair answers at the deadline, the play controls, one start per challenge,
// and results whose measures are never mixed. Synthetic data only.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const hud = (): Hud => ({ progress: () => undefined, timer: () => undefined, feedback: () => undefined, announce: () => undefined });

it('sends the challenge once from round results and leaves WhatsApp optional', async () => {
  const fetch = vi.fn(() => reply({ id: 'c1', joined: true, link: '/games/challenge/c1', text: 'رسالة التحدي' }));
  vi.stubGlobal('fetch', fetch);
  const round: RoundAnswer = {
    roundId: 'r1', game: 'pattern', score: 1500, scoreIndex: 740, newBest: false, firstRound: true, history: [],
    gameIndex: null, ability: { ability: 'reasoning', index: null, roundsNeeded: 1, before: null }, familyBest: null, askOptIn: false,
  };
  render(<StrictMode><Results r={round} local={{ score: 1500, line: '', detail: {} }} to="p2" /></StrictMode>);
  expect(await screen.findByRole('heading', { name: 'أُرسل التحدي في قُربى' })).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('link', { name: 'أرسل عبر واتساب' })).toBeNull();
  expect(screen.getByRole('button', { name: 'مشاركة إضافية عبر واتساب' })).toBeTruthy();
});

describe('#71 B5: the round clock', () => {
  it('time spent paused is not round time', () => {
    const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
    expect(activeNow(ctl, 1000)).toBe(1000);
    setPaused(ctl, true, 1000);
    expect(activeNow(ctl, 9000)).toBe(1000); // eight seconds away cost nothing
    setPaused(ctl, false, 9000);
    expect(activeNow(ctl, 9500)).toBe(1500);
    setPaused(ctl, true, 10000); setPaused(ctl, true, 12000); // pausing twice does not restart the pause
    setPaused(ctl, false, 13000);
    expect(activeNow(ctl, 13000)).toBe(2000);
  });

  it('an answer is not taken while paused', async () => {
    const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
    const root = document.createElement('div'); root.innerHTML = '<button data-v="a">a</button>'; document.body.append(root);
    const api = makeApi(root, hud(), ctl, false, 1, true);
    let got: string | null = null; void api.choose(root).then(v => { got = v; });
    setPaused(ctl, true);
    root.querySelector('button')!.click(); await Promise.resolve();
    expect(got).toBeNull();
    setPaused(ctl, false);
    root.querySelector('button')!.click(); await Promise.resolve(); await Promise.resolve();
    expect(got).toBe('a');
    root.remove();
  });

  it('«تحدي الألوان»: a tap that lands after the 45 seconds is not counted, even when it beats the timer', async () => {
    let T = 0; vi.spyOn(performance, 'now').mockImplementation(() => T);
    const ctl: Ctl = { paused: false, aborted: false, cleanups: [] };
    const arena = document.createElement('div'); document.body.append(arena);
    const done = RUN.color(makeApi(arena, hud(), ctl, false, 5, true, 45), ctl);
    await wait(5);
    T = 1000; arena.querySelector<HTMLElement>('[data-v="1"]')!.click();
    T = 1200; await wait(80);
    T = 46000; arena.querySelector<HTMLElement>('[data-v="1"]')!.click(); // the deadline (45 000) has passed
    const r = await done;
    expect(r.detail.total).toBe(1);
    arena.remove();
  });
});

describe('#71 B5/B6: the play controls', () => {
  it('pause offers resume, restart and quit; restart and quit ask first', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({})));
    render(<GamePlay game="pattern" mode="play" seed={4} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'إيقاف مؤقت' })); });
    expect(screen.getByRole('button', { name: 'متابعة' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'المؤثرات الصوتية' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أنهِ دون احتساب' }));
    expect(screen.getByText('إن أنهيت الآن فلن تُحسب هذه الجولة.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    fireEvent.click(screen.getByRole('button', { name: 'ابدأ من جديد' }));
    expect(screen.getByRole('button', { name: 'نعم، من البداية' })).toBeTruthy();
  });

  it('a challenge has no restart, and one already started is not played again', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'challenge_started' }, 409)));
    render(<GamePlay game="pattern" mode="challenge" seed={4} challengeId="c1" />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/بدأت هذا التحدي من قبل/);
  });
});

describe('#71 D9–D11: the results keep each measure apart', () => {
  const base = { game: 'pattern', score: 1500, newBest: true, firstRound: false, scoreIndex: 740, gameIndex: 610, ability: { ability: 'reasoning', index: null, roundsNeeded: 1 } } as unknown as RoundAnswer;
  it('accuracy, share of a fixed maximum, the index as a rank (never «٧٤٪»), no percentile on a small sample', () => {
    render(<MeasureCard r={{ ...base, measure: { mode: 'progressive_levels', accuracy: { correct: 8, total: 10 }, maxShare: 79, index: 740, basis: 'starting', percentile: null } }} />);
    expect(screen.getByText(/٨ صحيحة من ١٠/)).toBeTruthy();
    expect(screen.getByText(/٧٩٪/)).toBeTruthy();
    expect(screen.getByText(/٧٤٠ من ١٠٠٠/)).toBeTruthy();
    expect(screen.getByText(/وليس نسبة من النقاط/)).toBeTruthy();
    expect(screen.queryByText(/٧٤٪/)).toBeNull();
    expect(screen.getByText(/تقدير أولي/)).toBeTruthy();
  });
  it('a game without a fixed maximum shows no share of it; a reliable percentile is shown', () => {
    render(<MeasureCard r={{ ...base, game: 'color', measure: { mode: 'time_attack', accuracy: { correct: 20, total: 22 }, maxShare: null, index: 700, basis: 'population', percentile: 81 } }} />);
    expect(screen.queryByText('من أعلى نتيجة ممكنة')).toBeNull();
    expect(screen.getByText(/أفضل من نحو ٨١٪/)).toBeTruthy();
  });
  it('against my best, the trend, the level and what was earned; no streaks', () => {
    render(<ProgressCard r={{ ...base, previousBest: 1400, trend: 'up', mastery: { level: 2, name: 'متقن', next: { name: 'خبير', at: 750 } }, masteryBefore: { level: 1, name: 'متمرّن', next: null }, newAchievements: [{ key: 'master', name: 'متقن', hint: 'بلغت «متقن» في لعبة' }] }} />);
    expect(screen.getByText(/أفضل من رقمك السابق \(١٤٠٠\) بـ١٠٠ نقطة/)).toBeTruthy();
    expect(screen.getByText(/أعلى من الثلاث التي قبلها/)).toBeTruthy();
    expect(screen.getByText(/ارتقيت/)).toBeTruthy();
    expect(screen.getByText(/الهدف التالي/)).toBeTruthy();
    expect(screen.getByText(/🏅 متقن/)).toBeTruthy();
    expect(screen.queryByText(/يوم متتالي|سلسلة/)).toBeNull();
  });
});

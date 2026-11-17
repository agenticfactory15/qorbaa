import { describe, expect, it } from 'vitest';
import { accuracyOf, achievements, mastery, maxShare, MODE, trend } from '../src/games/scoring';

// #71: the measures stay apart; the share of a maximum only where the maximum is fixed.
describe('games scoring R2 (#71 D)', () => {
  it('accuracy only from a plausible count; share of a maximum only for fixed-maximum modes', () => {
    expect(accuracyOf('rotate', { correct: 12, total: 16 })).toEqual({ correct: 12, total: 16 });
    expect(accuracyOf('rotate', { correct: 12, total: 17 })).toBeNull(); // more trials than the mode has
    expect(accuracyOf('color', { correct: 3 })).toBeNull();
    expect(maxShare('pattern', 950)).toBe(50);
    expect(maxShare('pattern', 5000)).toBe(100);
    for (const g of ['matrix', 'seq', 'eagle', 'color'] as const) expect(maxShare(g, 1000)).toBeNull();
    expect(Object.values(MODE).map(m => m.mode).sort()).toEqual(['fixed_trials', 'fixed_trials', 'progressive_levels', 'progressive_levels', 'survival', 'time_attack']);
  });
  it('mastery levels, a direction only from six rounds, achievements without streaks', () => {
    expect(mastery(null)).toBeNull();
    expect(mastery(240)).toEqual({ level: 0, name: 'مبتدئ', next: { name: 'متمرّن', at: 250 } });
    expect(mastery(800)).toEqual({ level: 3, name: 'خبير', next: null });
    expect(trend([500, 500, 500, 500, 500])).toBeNull();
    expect(trend([400, 400, 400, 500, 500, 500])).toBe('up');
    expect(trend([500, 500, 500, 480, 500, 490])).toBe('steady');
    const a = achievements([{ game: 'color', score_pi: 600 }], 0);
    expect(a.filter(x => x.done).map(x => x.key)).toEqual(['first']);
    expect(a.some(x => /يوم|متتال/.test(x.hint))).toBe(false);
  });
});

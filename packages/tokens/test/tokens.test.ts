import { describe, expect, it } from 'vitest';
import { brandCssVars, checkPrimaryContrast, colors, color, contrast, familyThemes } from '../src/index';

describe('design tokens', () => {
  it('every colour has a light and a dark value', () => {
    for (const c of colors) {
      expect(c.value.light, c.name).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(c.value.dark, c.name).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
  for (const theme of ['light', 'dark'] as const) {
    it(`text pairs reach WCAG AA 4.5:1 in ${theme}`, () => {
      const pairs: Array<[string, string]> = [
        ['ink', 'paper'], ['ink', 'surface'], ['muted', 'paper'], ['muted', 'surface'],
        ['primary', 'paper'], ['primary', 'surface'], ['on-primary', 'primary'], ['primary', 'primary-soft'],
        ['gold-ink', 'paper'], ['gold-ink', 'gold-soft'], ['danger', 'paper'], ['danger', 'surface'],
        ['game-red', 'game-card'], ['game-blue', 'game-card'], ['game-amber', 'game-card'], ['game-card-ink', 'game-card'], // D-117
      ];
      for (const [fg, bg] of pairs) expect(contrast(color(fg, theme), color(bg, theme)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('familyThemes define 8 light themes with accessible ink/paper and primary/white contrast', () => {
    expect(familyThemes).toHaveLength(8);
    for (const ft of familyThemes) {
      expect(checkPrimaryContrast(ft.primary).ok, ft.name).toBe(true);
      expect(contrast(ft.ink, ft.paper), `${ft.name} ink/paper`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ft.ink, ft.surface), `${ft.name} ink/surface`).toBeGreaterThanOrEqual(4.5);
      const lightVars = brandCssVars({ theme: ft.id }, 'light');
      const darkVars = brandCssVars({ theme: ft.id }, 'dark');
      expect(lightVars['--primary']).toBe(ft.primary);
      expect(darkVars['--ink']).toBe('#EEF2EE');
    }
    expect(checkPrimaryContrast('#FFFFFF').ok).toBe(false);
  });
});

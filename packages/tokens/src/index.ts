// Typed access to the brand tokens. The single source is design-system/tokens.json.
import raw from '../../../design-system/tokens.json';

export type ThemeId = 'light' | 'dark';
export interface ColorToken { name: string; value: Record<ThemeId, string>; usage: string }
export interface LengthToken { name: string; value: string; usage: string }
export interface FamilyTheme {
  id: number;
  name: string;
  primary: string;
  secondary: string;
  paper: string;
  surface: string;
  ink: string;
  line: string;
}

const data = raw as unknown as {
  color: { tokens: ColorToken[] };
  spacing: { tokens: LengthToken[] };
  radius: { tokens: LengthToken[] };
  size: { tokens: LengthToken[] };
  type: { families: Record<string, string> };
  familyThemes: FamilyTheme[];
};

export const colors: ColorToken[] = data.color.tokens;
export const spacing: LengthToken[] = data.spacing.tokens;
export const radius: LengthToken[] = data.radius.tokens;
export const sizes: LengthToken[] = data.size.tokens;
export const fontFamilies: Record<string, string> = data.type.families;
export const familyThemes: FamilyTheme[] = data.familyThemes;

export function color(name: string, theme: ThemeId = 'light'): string {
  const t = colors.find(c => c.name === name);
  if (!t) throw new Error(`Unknown colour token: ${name}`);
  return t.value[theme];
}

/** WCAG 2.1 relative luminance contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = hex.replace('#', '');
    const [r, g, bb] = [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bb!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const HEX_RE = /^#[0-9a-f]{6}$/i;
const parseRgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();

export function mixHex(a: string, b: string, k: number): string {
  const x = parseRgb(HEX_RE.test(a) ? a : '#1C5953');
  const y = parseRgb(HEX_RE.test(b) ? b : '#FFFFFF');
  return toHex(x.map((v, i) => v + (y[i]! - v) * k));
}

function ensureContrastAgainst(fg: string, target: string, bgs: string[], min = 4.5): string {
  for (let i = 0; i <= 20; i++) {
    const candidate = mixHex(fg, target, i / 20);
    if (bgs.every(bg => contrast(candidate, bg) >= min)) return candidate;
  }
  return target;
}

export function checkPrimaryContrast(primaryHex: string): { ratio: number; ok: boolean } {
  if (!HEX_RE.test(primaryHex)) return { ratio: 0, ok: false };
  const soft = mixHex(primaryHex, '#FFFFFF', 0.88);
  const ratio = Math.min(contrast(primaryHex, '#FFFFFF'), contrast(primaryHex, soft));
  return { ratio, ok: ratio >= 4.5 };
}

export function logoForeground(primaryHex: string, secondaryHex: string): string {
  return HEX_RE.test(secondaryHex) && HEX_RE.test(primaryHex) && contrast(secondaryHex, primaryHex) >= 3
    ? secondaryHex
    : '#FFFFFF';
}

export function resolveFamilyTheme(themeIndex?: number | string, primary?: string, secondary?: string): FamilyTheme {
  const parsed =
    typeof themeIndex === 'number'
      ? themeIndex
      : typeof themeIndex === 'string' && themeIndex.trim() !== ''
        ? Number(themeIndex)
        : -1;
  const idx = Number.isInteger(parsed) ? parsed : -1;
  const preset = idx >= 0 && idx < familyThemes.length ? familyThemes[idx]! : null;
  if (preset) {
    return {
      ...preset,
      primary: primary && HEX_RE.test(primary) ? primary : preset.primary,
      secondary: secondary && HEX_RE.test(secondary) ? secondary : preset.secondary,
    };
  }
  const base = familyThemes[0]!;
  return {
    ...base,
    id: -1,
    name: 'ألوان مخصصة',
    primary: primary && HEX_RE.test(primary) ? primary : base.primary,
    secondary: secondary && HEX_RE.test(secondary) ? secondary : base.secondary,
  };
}

export function brandCssVars(
  cfg: { theme?: number | string; primary?: string; secondary?: string },
  mode: ThemeId = 'light',
): Record<string, string> {
  const t = resolveFamilyTheme(cfg.theme, cfg.primary, cfg.secondary);
  if (mode === 'dark') {
    const dPaper = mixHex(t.primary, '#0D100F', 0.9);
    const dSurface = mixHex(t.primary, '#141917', 0.84);
    const dSoft = mixHex(t.primary, '#121614', 0.7);
    const dGoldSoft = mixHex(t.secondary, '#121614', 0.75);
    const dp = ensureContrastAgainst(mixHex(t.primary, '#FFFFFF', 0.52), '#FFFFFF', [dPaper, dSurface, dSoft]);
    const onPrimary = contrast(dp, '#0E1F1C') >= 4.5 ? '#0E1F1C' : '#000000';
    const dGoldInk = ensureContrastAgainst(mixHex(t.secondary, '#FFFFFF', 0.28), '#FFFFFF', [dPaper, dGoldSoft]);
    return {
      '--paper': dPaper,
      '--surface': dSurface,
      '--sand': mixHex(t.primary, '#141917', 0.74),
      '--line': mixHex(t.primary, '#141917', 0.6),
      '--ink': '#EEF2EE',
      '--muted': '#A9B5AF',
      '--primary': dp,
      '--primary-strong': mixHex(t.primary, '#FFFFFF', 0.72),
      '--on-primary': onPrimary,
      '--primary-soft': dSoft,
      '--primary-line': mixHex(t.primary, '#121614', 0.4),
      '--kin': mixHex(t.primary, '#FFFFFF', 0.35),
      '--gold': dGoldInk,
      '--gold-ink': dGoldInk,
      '--gold-soft': dGoldSoft,
      '--whatsapp-bubble': '#1F3A2A',
    };
  }
  const primarySoft = mixHex(t.primary, '#FFFFFF', 0.88);
  const goldSoft = mixHex(t.secondary, '#FFFFFF', 0.8);
  const muted = ensureContrastAgainst(mixHex(t.ink, t.paper, 0.35), '#000000', [t.paper, t.surface]);
  const goldInk = ensureContrastAgainst(mixHex(t.secondary, '#000000', 0.35), '#000000', [t.paper, goldSoft]);
  return {
    '--paper': t.paper,
    '--surface': t.surface,
    '--sand': mixHex(t.paper, '#000000', 0.06),
    '--line': t.line,
    '--ink': t.ink,
    '--muted': muted,
    '--primary': t.primary,
    '--primary-strong': mixHex(t.primary, '#000000', 0.25),
    '--on-primary': '#FFFFFF',
    '--primary-soft': primarySoft,
    '--primary-line': mixHex(t.primary, '#FFFFFF', 0.55),
    '--kin': mixHex(t.primary, t.secondary, 0.35),
    '--gold': t.secondary,
    '--gold-ink': goldInk,
    '--gold-soft': goldSoft,
    '--whatsapp-bubble': '#DCF2D0',
  };
}

// Typed access to the brand tokens. The single source is design-system/tokens.json.
import raw from '../../../design-system/tokens.json';

export type ThemeId = 'light' | 'dark';
export interface ColorToken { name: string; value: Record<ThemeId, string>; usage: string }
export interface LengthToken { name: string; value: string; usage: string }

const data = raw as unknown as {
  color: { tokens: ColorToken[] };
  spacing: { tokens: LengthToken[] };
  radius: { tokens: LengthToken[] };
  size: { tokens: LengthToken[] };
  type: { families: Record<string, string> };
};

export const colors: ColorToken[] = data.color.tokens;
export const spacing: LengthToken[] = data.spacing.tokens;
export const radius: LengthToken[] = data.radius.tokens;
export const sizes: LengthToken[] = data.size.tokens;
export const fontFamilies: Record<string, string> = data.type.families;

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

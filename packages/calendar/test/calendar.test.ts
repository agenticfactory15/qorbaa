import { describe, expect, it } from 'vitest';
import { formatHijriArabic, hijriYearToGregorianApprox, toArabicDigits, toHijri } from '../src/index';

describe('Umm al-Qura calendar (pinned dates, TESTING.md §4)', () => {
  it('1 Jumada II 1448 = Wed 11 Nov 2026', () => {
    expect(toHijri(new Date('2026-11-11T09:00:00+03:00'))).toEqual({ year: 1448, month: 6, day: 1 });
  });
  it('1 Rajab 1448 = 10 Dec 2026', () => {
    expect(toHijri(new Date('2026-12-10T09:00:00+03:00'))).toEqual({ year: 1448, month: 7, day: 1 });
  });
  it('formats in Arabic', () => {
    expect(formatHijriArabic(new Date('2026-11-11T09:00:00+03:00'))).toBe('١ جمادى الآخرة ١٤٤٨هـ');
  });
  it('Arabic-Indic digits and year estimate', () => {
    expect(toArabicDigits(2026)).toBe('٢٠٢٦');
    expect(hijriYearToGregorianApprox(1405)).toBeGreaterThanOrEqual(1984);
    expect(hijriYearToGregorianApprox(1405)).toBeLessThanOrEqual(1985);
  });
});

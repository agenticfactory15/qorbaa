import { describe, expect, it } from 'vitest';
import { normalizeName, sameName, splitLineageName, toAsciiDigits } from '../src/index';

describe('Arabic normalisation', () => {
  it('unifies letters and removes diacritics', () => {
    expect(normalizeName('أحْمَد')).toBe('احمد');
    expect(normalizeName('مُنيرة')).toBe('منيره');
    expect(normalizeName('مصطفى')).toBe('مصطفي');
    expect(normalizeName('عبد الله')).toBe('عبدالله');
    expect(normalizeName('  خالـــد  ')).toBe('خالد');
  });
  it('matches equivalent spellings only', () => {
    expect(sameName('عبد الرحمن', 'عبدالرحمن')).toBe(true);
    expect(sameName('إبراهيم', 'ابراهيم')).toBe(true);
    expect(sameName('خالد', 'خليل')).toBe(false);
    expect(sameName('', '')).toBe(false);
  });
  it('splits lineage names and converts digits', () => {
    expect(splitLineageName('فيصل بن ناصر بن محمد الدخيل')).toEqual(['فيصل', 'ناصر', 'محمد', 'الدخيل']);
    expect(toAsciiDigits('٠٥٥١٢٣')).toBe('055123');
  });
});

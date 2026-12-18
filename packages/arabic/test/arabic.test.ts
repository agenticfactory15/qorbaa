import { describe, expect, it } from 'vitest';
import { familyKey, lineageMatches, normalizeName, sameName, splitLineageName, suggestFamilySlug, toAsciiDigits } from '../src/index';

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
    expect(splitLineageName('نورة ابنة عبد الله')).toEqual(['نوره', 'عبدالله']);
  });
});

describe('lineageMatches: a name search needs no «بن» (owner, 2026-12-17)', () => {
  const line = ['محمد', 'عبدالله', 'صالح'];
  it('matches with or without the connectors, word by word from the start', () => {
    for (const q of ['محمد عبدالله', 'محمد بن عبدالله', 'محمد عبد الله', 'مح عب', 'محمد ابن عبدالله بن صالح', 'محمد'])
      expect(lineageMatches(q, line), q).toBe(true);
    expect(lineageMatches('محمد صالح', line)).toBe(false);
    expect(lineageMatches('عبدالله', line)).toBe(false);
    expect(lineageMatches('بن', line)).toBe(false);
    expect(lineageMatches('', line)).toBe(false);
  });
  it('reads a daughter, a compound name, unknown ancestors and the family name', () => {
    expect(lineageMatches('نورة بنت عبدالله', ['نورة', 'عبدالله'])).toBe(true);
    expect(lineageMatches('نوره عبدالله', ['نورة', 'عبدالله'])).toBe(true);
    expect(lineageMatches('محمد علي سعد', ['محمد علي', 'سعد'])).toBe(true);
    expect(lineageMatches('محمد عبدالله زيد', ['محمد', 'عبدالله'])).toBe(true);
    expect(lineageMatches('محمد عبدالله الدخيل', line, 'آل دخيل')).toBe(true);
    expect(lineageMatches('محمد الدخيل', line, 'الدخيل')).toBe(true);
    expect(lineageMatches('محمد بن لادن', ['محمد', 'عوض'], 'بن لادن')).toBe(true);
    expect(lineageMatches('محمد الدخيل', line, 'السالم')).toBe(false);
  });
});

import { toE164 } from '../src/index';
describe('toE164 (UX-SPEC §4)', () => {
  it('converts Saudi local numbers and Arabic digits', () => {
    expect(toE164('٠٥٥ ١٢٣ ٤٥٦٧')).toBe('+966551234567');
    expect(toE164('0551234567')).toBe('+966551234567');
    expect(toE164('551234567')).toBe('+966551234567');
    expect(toE164('00966551234567')).toBe('+966551234567');
    expect(toE164('+966 0551234567')).toBe('+966551234567');
  });
  it('keeps international numbers and rejects nonsense', () => {
    expect(toE164('+971 50 123 4567')).toBe('+971501234567');
    expect(toE164('+20 100 123 4567')).toBe('+201001234567');
    expect(toE164('12345')).toBeNull();
    expect(toE164('+9665512')).toBeNull();
    expect(toE164('abc')).toBeNull();
  });
});

describe('familyKey (owner\'s note 21)', () => {
  it('reads «آل دخيل», «ال دخيل» and «الدخيل» as one family, and keeps other names apart', () => {
    expect(familyKey('آل دخيل')).toBe('دخيل');
    expect(familyKey('ال دخيل')).toBe('دخيل');
    expect(familyKey('الدخيّل')).toBe('دخيل');
    expect(familyKey('الدُّخيل')).toBe('دخيل');
    expect(familyKey('آل سعود')).not.toBe(familyKey('دخيل'));
  });
  it('proposes the family link from the family name, without the word «عائلة» (D-295, item 15)', () => {
    expect(suggestFamilySlug('الحمدان')).toBe('Alhmdan');
    expect(suggestFamilySlug('عائلة الوادي')).toBe('Alwadi');
    expect(suggestFamilySlug('العائلة الحمدان')).toBe('Alhmdan');
    expect(suggestFamilySlug('عائلة')).toBe('Aailh');
    expect(suggestFamilySlug('؟؟')).toBe('Family-link');
  });
});

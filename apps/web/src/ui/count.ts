import { toArabicDigits } from '@qurba/calendar';

/**
 * The Arabic forms of a counted noun: single («اسم واحد»), one after a hundred («١٠٠ اسم»), two («اسمان»), three to ten («أسماء»), eleven to ninety-nine («اسمًا»).
 * `count` picks the form for any number, so screens never print «١ اسمًا» or «٥ نتيجة».
 */
export type Noun = { single: string; one: string; two: string; few: string; many: string };

export const NOUNS = {
  name: { single: 'اسم واحد', one: 'اسم', two: 'اسمان', few: 'أسماء', many: 'اسمًا' },
  person: { single: 'شخص واحد', one: 'شخص', two: 'شخصان', few: 'أشخاص', many: 'شخصًا' },
  result: { single: 'نتيجة واحدة', one: 'نتيجة', two: 'نتيجتان', few: 'نتائج', many: 'نتيجة' },
  generation: { single: 'جيل واحد', one: 'جيل', two: 'جيلان', few: 'أجيال', many: 'جيلًا' },
  marriage: { single: 'زيجة واحدة', one: 'زيجة', two: 'زيجتان', few: 'زيجات', many: 'زيجة' },
} satisfies Record<string, Noun>;

/** «اسم واحد», «اسمان», «٣ أسماء», «١٤٩ اسمًا», «١٠٠ اسم». Zero reads «لا أسماء»; pass `zero` for another wording. */
export function count(n: number, noun: Noun, zero?: string): string {
  if (n === 0) return zero ?? `لا ${noun.few}`;
  if (n === 1) return noun.single;
  if (n === 2) return noun.two;
  const d = toArabicDigits(n);
  const tail = n % 100;
  if (tail >= 3 && tail <= 10) return `${d} ${noun.few}`;
  if (tail >= 11) return `${d} ${noun.many}`;
  return `${d} ${noun.one}`;
}

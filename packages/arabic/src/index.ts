// Normalisation for matching names (father's-name check, visitor matching, search). Display always keeps the original text.

/** Convert Arabic-Indic and Persian digits to ASCII digits. */
export function toAsciiDigits(s: string): string {
  return s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

/** Normalise an Arabic name part for comparison: diacritics and tatweel removed, alef/ya/ta-marbuta unified, «عبد ال» joined. */
export function normalizeName(s: string): string {
  return toAsciiDigits(s)
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/عبد\s+ال/g, 'عبدال')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when two name parts match after normalisation. */
export function sameName(a: string, b: string): boolean {
  const x = normalizeName(a), y = normalizeName(b);
  return x.length > 0 && x === y;
}

/** Split a typed full name into parts, dropping بن/بنت/ابن connectors (D-061 prefers separate fields; this is for imports). */
export function splitLineageName(full: string): string[] {
  return normalizeName(full).split(' ').filter(w => w && !['بن', 'بنت', 'ابن'].includes(w));
}

// Normalisation for matching names (father's-name check, visitor matching, search). Display always keeps the original text.

/** Convert Arabic-Indic and Persian digits to ASCII digits. */
export function toAsciiDigits(s: string): string {
  return s.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

export function validFamilySlug(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9-]{1,30}[A-Za-z0-9]$/.test(value);
}

const latinLetters: Record<string, string> = {
  ا: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'sh',
  ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'w', ي: 'i',
};
export function suggestFamilySlug(name: string): string {
  // D-295 (item 15): «عائلة الوادي» is proposed as «Alwadi», not «Aailh-alwadi»: the word «عائلة» says what it is, not who.
  const stem = normalizeName(name).replace(/^(?:ال)?عايله\s+/, '') || normalizeName(name);
  const latin = [...stem].map(letter => latinLetters[letter] ?? letter).join('');
  const slug = latin.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/g, '');
  return validFamilySlug(slug) ? slug[0]!.toUpperCase() + slug.slice(1) : 'Family-link';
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

// «بن»، «بنت»، «ابن»، «ابنة» after normalisation.
const CONNECTORS = new Set(['بن', 'بنت', 'ابن', 'ابنه']);

/**
 * Split a typed full name into words, dropping بن/بنت/ابن connectors (D-061 prefers separate fields; this is for imports
 * and name searches). «عبد الله» stays one word because the whole text is normalised before it is split.
 */
export function splitLineageName(full: string): string[] {
  return normalizeName(full).split(' ').filter(w => w && !CONNECTORS.has(w));
}

/**
 * Name search over a lineage (owner, 2026-12-17: searching must not need «بن»). `query` is the typed text: «محمد عبدالله»
 * and «محمد بن عبدالله» are the same search. `lineage` is the person's names from himself upward (given, father,
 * grandfather...). Each typed word must begin the lineage word in the same place, so «مح عب» finds «محمد بن عبدالله»; a
 * compound name counts as its words («محمد علي»). Typed words past the known lineage are not held against the match, as
 * before when only the name and the father were compared. The last typed words may instead be the family name.
 */
export function lineageMatches(query: string, lineage: readonly string[], family?: string | null): boolean {
  const words = splitLineageName(query);
  const known = lineage.flatMap(name => splitLineageName(name));
  if (!words.length || !known.length) return false;
  const from = (typed: string[]) => typed.every((w, i) => i >= known.length || known[i]!.startsWith(w));
  if (from(words)) return true;
  const fam = family ? splitLineageName(familyKey(family)).join(' ') : '';
  if (!fam) return false;
  for (let k = 1; k < words.length && k <= 3; k++) {
    const tail = splitLineageName(familyKey(words.slice(-k).join(' '))).join(' ');
    if (tail && fam.startsWith(tail) && from(words.slice(0, -k))) return true;
  }
  return false;
}

/**
 * Phone number to E.164 (D-051, UX-SPEC §4 Forms). Arabic and Persian digits accepted; spaces, dashes and brackets ignored.
 * A local Saudi number (05XXXXXXXX or 5XXXXXXXX) becomes +9665XXXXXXXX; 00 becomes +. International numbers are kept.
 * Returns null when the result is not a plausible E.164 number (8 to 15 digits after +, no leading 0).
 */
export function toE164(input: string, defaultCountry: 'SA' = 'SA'): string | null {
  let s = toAsciiDigits(input).replace(/[\s\-().‎‏]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+') && defaultCountry === 'SA') {
    if (/^05\d{8}$/.test(s)) s = `+966${s.slice(1)}`;
    else if (/^5\d{8}$/.test(s)) s = `+966${s}`;
    else if (/^9665\d{8}$/.test(s)) s = `+${s}`;
    else return null;
  }
  if (s.startsWith('+9660')) s = `+966${s.slice(5)}`;
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return null;
  if (s.startsWith('+966') && !/^\+9665\d{8}$/.test(s) && !/^\+9661\d{7,8}$/.test(s)) return null;
  return s;
}

/**
 * Key for comparing family names (owner's note 21): «آل دخيل», «ال دخيل» and «الدخيل» are one family. The leading
 * «آل»/«ال» is dropped after normalisation. Mirrors family_key() in services/api/migrations/023_family_names.sql.
 */
export function familyKey(s: string): string {
  return normalizeName(s).replace(/^(ال\s+|ال)/, '').replace(/\s+/g, ' ').trim();
}

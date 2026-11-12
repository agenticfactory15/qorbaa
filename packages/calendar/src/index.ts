// Umm al-Qura dates through Intl. Official sighting adjustments will come from a server table later (SOLUTION-ARCHITECTURE §5.6).
export interface HijriDate { year: number; month: number; day: number }

const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'Asia/Riyadh', year: 'numeric', month: 'numeric', day: 'numeric' });

/** Hijri (Umm al-Qura) date of an instant, in Saudi time. */
export function toHijri(date: Date): HijriDate {
  const p = Object.fromEntries(parts.formatToParts(date).filter(x => x.type !== 'literal').map(x => [x.type, x.value]));
  return { year: parseInt(String(p.year), 10), month: parseInt(String(p.month), 10), day: parseInt(String(p.day), 10) };
}

const AR_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];

/** «١ جمادى الآخرة ١٤٤٨هـ» */
export function formatHijriArabic(date: Date): string {
  const h = toHijri(date);
  return `${toArabicDigits(h.day)} ${AR_MONTHS[h.month - 1]} ${toArabicDigits(h.year)}هـ`;
}

export function toArabicDigits(n: number | string): string {
  return String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);
}

/** Approximate Gregorian year of a Hijri year (for estimates only, never displayed as fact: D-062). */
export function hijriYearToGregorianApprox(hijriYear: number): number {
  return Math.round(hijriYear * 0.970229 + 621.5643);
}

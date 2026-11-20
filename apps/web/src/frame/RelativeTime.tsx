import { toArabicDigits } from '@qurba/calendar';

/** #68-15: when an activity happened, in words («قبل ٣ ساعات») with the full date and time on hover and for screen readers. */
export function ago(iso: string, now = Date.now()): string {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 1) return 'الآن';
  if (m < 60) return m === 1 ? 'قبل دقيقة' : m === 2 ? 'قبل دقيقتين' : `قبل ${toArabicDigits(m)} ${m <= 10 ? 'دقائق' : 'دقيقة'}`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'قبل ساعة' : h === 2 ? 'قبل ساعتين' : `قبل ${toArabicDigits(h)} ${h <= 10 ? 'ساعات' : 'ساعة'}`;
  const d = Math.round(h / 24);
  if (d === 1) return 'أمس';
  if (d < 7) return d === 2 ? 'قبل يومين' : `قبل ${toArabicDigits(d)} أيام`;
  return new Date(t).toLocaleDateString('ar-SA-u-ca-islamic-umalqura-nu-arab', { day: 'numeric', month: 'long', year: 'numeric' });
}
export function RelativeTime({ at, className, label }: { at?: string | null; className?: string; label?: string }) {
  if (!at) return null;
  const text = ago(at);
  if (!text) return null;
  const full = new Date(at).toLocaleString('ar-SA-u-ca-islamic-umalqura-nu-arab', { dateStyle: 'full', timeStyle: 'short' });
  return <time className={className} dateTime={at} title={full} aria-label={label ? `${label} ${full}` : undefined}>{text}</time>;
}

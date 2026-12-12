import { toArabicDigits } from '@qurba/calendar';

/** The private completion ring (prototype `Ring`): the member's own percentage, never compared with anyone. */
export function CompletionRing({ value, size = 56 }: { value: number; size?: number }) {
  const r = 22, c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <svg className="rel-ring" width={size} height={size} viewBox="0 0 56 56" role="img" aria-label={`اكتمال بياناتك ${toArabicDigits(v)}٪`}>
      <circle cx="28" cy="28" r={r} className="rel-ring-track" />
      <circle cx="28" cy="28" r={r} className="rel-ring-fill" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="33" textAnchor="middle" className="rel-ring-text">{`${toArabicDigits(v)}٪`}</text>
    </svg>
  );
}

// Shared pieces of the prototype: the family app's generated icon (R2.3), the brand colour scope that re-colours the
// real screens through the design tokens, and the «محاكاة» marker for anything the device or a service would do.
import type { CSSProperties, ReactNode } from 'react';
import { back, themeOf, type AppConfig } from './store';

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const mixHex = (a: string, b: string, k: number) => { const x = hex(a), y = hex(b); return toHex(x.map((v, i) => v + (y[i]! - v) * k)); };
const lum = (h: string) => { const [r, g, b] = hex(h).map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };

/** The real screens take the family's colours from these token variables (no screen is changed). */
// The family's colours, in a light and a dark version; proto.css picks one by the viewer's theme (as tokens.css does).
export const brandVars = (c: AppConfig): CSSProperties => { const t = themeOf(c); return {
  ['--fam-paper' as string]: t.paper, ['--fam-surface' as string]: t.surface, ['--fam-ink' as string]: t.ink, ['--fam-line' as string]: t.line,
  ['--famd-paper' as string]: mixHex(c.primary, '#0D100F', 0.9), ['--famd-surface' as string]: mixHex(c.primary, '#141917', 0.84), ['--famd-line' as string]: mixHex(c.primary, '#141917', 0.6),
  ['--fam-primary' as string]: c.primary,
  ['--fam-primary-strong' as string]: mixHex(c.primary, '#000000', 0.25),
  ['--fam-primary-soft' as string]: mixHex(c.primary, '#FFFFFF', 0.88),
  ['--fam-primary-line' as string]: mixHex(c.primary, '#FFFFFF', 0.55),
  ['--fam-gold' as string]: c.secondary,
  ['--fam-gold-soft' as string]: mixHex(c.secondary, '#FFFFFF', 0.8),
  ['--fam-kin' as string]: mixHex(c.primary, c.secondary, 0.35),
  ['--famd-primary' as string]: mixHex(c.primary, '#FFFFFF', 0.5),
  ['--famd-primary-strong' as string]: mixHex(c.primary, '#FFFFFF', 0.7),
  ['--famd-primary-soft' as string]: mixHex(c.primary, '#121614', 0.7),
  ['--famd-primary-line' as string]: mixHex(c.primary, '#121614', 0.4),
  ['--famd-gold' as string]: mixHex(c.secondary, '#FFFFFF', 0.25),
  ['--famd-gold-soft' as string]: mixHex(c.secondary, '#121614', 0.75),
  ['--famd-kin' as string]: mixHex(c.primary, '#FFFFFF', 0.35),
}; };

export const SYMBOLS = ['دوائر', 'نخلة', 'نجمة', 'بيت', 'هلال', 'الحرف الأول'];
function Symbol({ i, color }: { i: number; color: string }) {
  const s = { fill: 'none', stroke: color, strokeWidth: 5, strokeLinecap: 'round' as const };
  switch (i) {
    case 1: return <g {...s}><path d="M50 82 V44" /><path d="M50 44 C38 30 24 32 18 40 M50 44 C62 30 76 32 82 40 M50 44 C44 28 36 20 26 22 M50 44 C56 28 64 20 74 22" /></g>;
    case 2: return <path {...s} d="M50 18 L58 40 L82 40 L62 54 L70 78 L50 63 L30 78 L38 54 L18 40 L42 40 Z" />;
    case 3: return <g {...s}><path d="M20 50 L50 24 L80 50" /><path d="M28 46 V80 H72 V46" /><path d="M44 80 V62 H56 V80" /></g>;
    case 4: return <path {...s} d="M62 20 A32 32 0 1 0 62 80 A25 25 0 1 1 62 20 Z" />;
    default: return <g {...s}><circle cx="50" cy="50" r="32" /><circle cx="50" cy="50" r="20" /><circle cx="50" cy="50" r="7" fill={color} /></g>;
  }
}
/** The automatic logo from the name alone (no symbol needed): one or two lines, sized to stay legible when small. */
function NameMark({ name, color }: { name: string; color: string }) {
  const n = name.replace(/^(عائلة)\s*/, '').trim() || 'ق';
  const fs = n.length <= 3 ? 46 : n.length <= 5 ? 34 : n.length <= 7 ? 26 : 20;
  return <text x="50" y={50 + fs * 0.36} textAnchor="middle" fontFamily="Reem Kufi, IBM Plex Sans Arabic, sans-serif" fontSize={fs} fill={color} fontWeight="700">{n}</text>;
}
/** R2.3: with no logo, an icon from the family's name, colours and a chosen symbol (legible at 48 px; PNG in production). */
export function AppIcon({ c, size = 64, radius = 0.22 }: { c: AppConfig; size?: number; radius?: number }) {
  if (c.logo && c.logoMode === 'upload') return <img src={c.logo} alt="" width={size} height={size} style={{ borderRadius: size * radius, objectFit: 'cover', background: '#fff' }} />;
  const letter = [...c.short.replace(/^(آل|ال)\s*/, '')][0] ?? 'ق';
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`أيقونة ${c.short}`} style={{ borderRadius: size * radius, display: 'block' }}>
      <rect width="100" height="100" rx={radius * 100} fill={c.primary} />
      {c.logoMode !== 'symbol'
        ? <NameMark name={c.short} color={contrast(c.secondary, c.primary) >= 3 ? c.secondary : '#FFFFFF'} />
        : c.symbol === 5
        ? <text x="50" y="66" textAnchor="middle" fontFamily="Reem Kufi, IBM Plex Sans Arabic, sans-serif" fontSize="48" fill={c.secondary} fontWeight="700">{letter}</text>
        : <Symbol i={c.symbol} color={c.secondary} />}
    </svg>
  );
}

/** «محاكاة»: what the operating system, WhatsApp or a server would do, played here for the prototype. */
export const Sim = ({ children, style }: { children?: ReactNode; style?: CSSProperties }) => (
  <span className="proto-sim" style={style} title="هذا الجزء محاكاة في النموذج">محاكاة{children ? ` · ${children}` : ''}</span>
);
export const COVERS = ['linear-gradient(135deg, var(--primary), var(--primary-strong))', 'radial-gradient(circle at 30% 20%, var(--gold-soft), var(--primary) 70%)', 'repeating-linear-gradient(45deg, var(--primary) 0 18px, var(--primary-strong) 18px 36px)'];

/** «رجوع»: back to the previous screen of the journey (the history is kept in the store). */
export function Back({ label = 'رجوع', onClick }: { label?: string; onClick?: () => void }) {
  return <button type="button" className="btn quiet small back" onClick={onClick ?? back}>{label}</button>;
}

/** A confirmation sheet: nothing happens before «تأكيد» (rollback, revoke, send, discard). */
export function Confirm({ title, children, yes, onYes, onNo, danger }: { title: string; children?: ReactNode; yes: string; onYes: () => void; onNo: () => void; danger?: boolean }) {
  return (
    <div className="dev-scrim" role="dialog" aria-modal="true" aria-label={title}><div className="os-sheet r1-confirm">
      <h2 className="subtitle">{title}</h2>
      {children}
      <div className="os-actions"><button type="button" onClick={onNo}>رجوع</button><button type="button" className={danger ? 'os-primary danger' : 'os-primary'} onClick={onYes} autoFocus>{yes}</button></div>
    </div></div>
  );
}

/** The private completion ring (owner's decision 6): a percentage, or a check when no reminder is left. */
export function Ring({ value, size = 56 }: { value: number | null; size?: number }) {
  const r = 22, c = 2 * Math.PI * r, v = value ?? 100;
  return (
    <svg className="ring" width={size} height={size} viewBox="0 0 56 56" role="img" aria-label={value == null ? 'اكتملت بيانات أقاربك' : `اكتمال بياناتك ${value}٪`}>
      <circle cx="28" cy="28" r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
      <circle cx="28" cy="28" r={r} fill="none" stroke="var(--primary)" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(c * v) / 100} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="33" textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--ink)">{value == null ? '✓' : `${v.toLocaleString('ar-SA')}٪`}</text>
    </svg>
  );
}

/** Qorbaa's word mark (the real logo lives in apps/web; the prototype uses the display face). */
export const QurbaMark = ({ size = 34 }: { size?: number }) => <b className="qurba-mark" style={{ fontSize: size }}>قُربى</b>;
export const ar = (n: number) => n.toLocaleString('ar-SA');

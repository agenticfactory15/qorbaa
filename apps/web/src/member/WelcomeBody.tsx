import { useEffect, useState } from 'react';
import { getProfile } from '../profile/api';
import { ar, MTitle } from './parts';

/** The tree is said only when it is large enough to mean something; how many joined is never said. */
export const PROOF_MIN = 20;

/**
 * The welcome after joining: «حيّاك الله يا …», how many relatives are in the tree, and «تصفح أقاربي الآن». Shared by
 * the family app and, since D-295 item 20, by a new member's first entry to general Qurba (`onNews` stays on the page).
 */
export function WelcomeBody({ first, total, pushLine, news = true, onNews }: { first: string; total: number | null; pushLine?: string; news?: boolean; onNews?: () => void }) {
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => { getProfile().then(p => setPercent(p?.completion?.percent ?? null), () => undefined); }, []);
  const r = 20, c = 2 * Math.PI * r;
  return (
    <>
      <MTitle>{first ? `حيّاك الله يا ${first}` : 'حيّاك الله'}</MTitle>
      <p className="lead">أصبحت الآن أقرب إلى أهلك وأقاربك.</p>
      <p className="m-proof">{total !== null && total >= PROOF_MIN ? ar(total - 1) : 'عدد'} من أقاربك في شجرة العائلة، تعرّف عليهم واكتشف صلتك بهم</p>
      {pushLine && <p className={`hint${pushLine.startsWith('✓') ? ' m-on' : ''}`}>{pushLine}</p>}
      <div className="m-actions">
        <a className="btn primary" href="/relatives">تصفح أقاربي الآن</a>
        <a className="btn quiet" href="/tree">اعرض مكانك في الشجرة</a>
        {news && (onNews
          ? <button type="button" className="btn quiet" onClick={onNews}>أخبار العائلة</button>
          : <a className="btn quiet" href="/feed">أخبار العائلة</a>)}
      </div>
      <a className="m-ring" href="/profile/complete">
        <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
          <circle cx="24" cy="24" r={r} className="ring-track" />
          {percent !== null && <circle cx="24" cy="24" r={r} className="ring-fill" strokeDasharray={`${(c * percent) / 100} ${c}`} transform="rotate(-90 24 24)" />}
          {percent !== null && <text x="24" y="28" textAnchor="middle" className="ring-text">{ar(percent)}٪</text>}
        </svg>
        <span>أكمل بيانات عائلتك <small>(اختياري)</small></span>
      </a>
    </>
  );
}

/**
 * D-295 item 20: set when a member has just been verified in general Qurba on this device; the home page then opens on
 * the welcome once. The mark moves into memory on first read, so the page's remounts (the frame appears once the
 * session is known) keep the welcome until the member leaves it.
 */
export const JUST_JOINED = 'qurba.just-joined';
let pending = false;
export function markJustJoined() { try { localStorage.setItem(JUST_JOINED, '1'); } catch { /* private mode */ } }
export function justJoined(): boolean {
  try { if (localStorage.getItem(JUST_JOINED)) { localStorage.removeItem(JUST_JOINED); pending = true; } } catch { /* private mode */ }
  return pending;
}
export function welcomed() { pending = false; }

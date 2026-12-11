import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toArabicDigits } from '@qurba/calendar';
import { Icon } from './Icon';
import { searchTree, type SearchHit } from '../tree/api';
import { useHostBranding } from '../family-apps/branding';

// «بادر» (D-118 §1): the middle of the bottom bar opens the actions a member can really take now. Only what is built is
// listed (D-027). Each action keeps its own page; «/publish» still opens directly.

export interface BaderAction { key: string; href: string; label: string; hint: string; icon: Parameters<typeof Icon>[0]['name'] }
export const BADER_ACTIONS: BaderAction[] = [
  { key: 'news', href: '/publish', label: 'انشر خبرًا أو مناسبة', hint: 'لأقاربك، وتختار من يراه', icon: 'plus' },
  { key: 'memory', href: '#memory', label: 'اكتب ذكرى أو محاسن متوفى', hint: 'عن قريب رحمه الله، في صفحة وفائه', icon: 'heart' },
  // Owner's notes 11 and 12 (2026-11-17): help someone in need (or the family fund when nobody asks), and keep in touch.
  { key: 'help', href: '/ihsan#direct-h', label: 'ساعد محتاجًا', hint: 'من أقاربك من طلب عونًا', icon: 'heart' },
  { key: 'sila', href: '/sila', label: 'صِل قريبًا', hint: 'مريض أو صاحب مناسبة، وكبار العائلة والأقربون', icon: 'people' },
  { key: 'gathering', href: '/gatherings/new', label: 'اقترح لقاءً', hint: 'فكرة واستفتاء لأقاربك، ثم موعد ومكان', icon: 'people' },
  { key: 'invite', href: '/invite', label: 'ادعُ قريبًا', hint: 'برابطه الخاص عبر واتساب', icon: 'user' },
];

export function BaderSheet({ onClose, actions = BADER_ACTIONS }: { onClose: () => void; actions?: BaderAction[] }) {
  const [memory, setMemory] = useState(false);
  const { hiddenModules } = useHostBranding();
  const visibleActions = actions.filter(a =>
    !(a.key === 'news' && hiddenModules.includes('feed')) &&
    !(a.key === 'gathering' && hiddenModules.includes('gatherings')) &&
    !(a.key === 'help' && hiddenModules.includes('ihsan')),
  );
  // How many relatives' requests are open for him; none → the family fund instead.
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    if (!visibleActions.some(a => a.key === 'help')) return;
    fetch('/api/ihsan/direct', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : []), () => [])
      .then((xs: { state: string; mine: boolean }[]) => setOpen(Array.isArray(xs) ? xs.filter(x => x.state === 'open' && !x.mine).length : 0), () => setOpen(0));
  }, [visibleActions.length]);
  const shown = visibleActions.map(a => (a.key === 'help' && open === 0 ? { ...a, href: '/ihsan#fund', label: 'تبرّع لصندوق العائلة', hint: 'لا طلبات مفتوحة الآن، والحمد لله' } : a));
  const first = useRef<HTMLAnchorElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  // Rendered on the page body: the bottom bar would otherwise contain the scrim.
  // #72-1: the sheet lives outside the frame, so it carries the frame's density class (`app-layer`) itself.
  return createPortal(
    <div className="app-layer">
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet bader" role="dialog" aria-modal="true" aria-labelledby="bader-h" onKeyDown={e => e.key === 'Escape' && onClose()}>
        <div className="sheet-head"><h2 id="bader-h" className="subtitle sheet-title">بادر</h2><button type="button" className="icon-btn sheet-close" aria-label="إغلاق" onClick={onClose}><Icon name="close" /></button></div>
        <div className="res flow">
          {memory ? <MemoryPick onBack={() => setMemory(false)} /> : (
            <ul className="bader-list">
              {shown.map((a, i) => (
                <li key={a.key}>
                  <a ref={i === 0 ? first : undefined} href={a.href} onClick={e => { if (a.href === '#memory') { e.preventDefault(); setMemory(true); } }}>
                    <span className="bi" aria-hidden="true"><Icon name={a.icon} /></span>
                    <span className="bt"><b>{a.label}</b><small>{a.hint}</small></span>
                    {a.key === 'help' && open ? <span className="bader-count">{toArabicDigits(open)}</span> : null}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** A memory is written on the page of a deceased relative: find him first. */
function MemoryPick({ onBack }: { onBack: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  useEffect(() => {
    if (!q.trim()) { setHits(null); return; }
    const t = setTimeout(() => { searchTree(q).then(h => setHits(h.filter(x => x.alive === false)), () => setHits([])); }, 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="flow">
      <label className="field"><span>عمّن تكتب الذكرى؟</span><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="اسم قريب متوفى رحمه الله" autoFocus /></label>
      {hits?.length === 0 && <p className="hint">لا أحد بهذا الاسم من أقاربك المتوفين.</p>}
      {hits && hits.length > 0 && <ul className="kids">{hits.slice(0, 8).map(h => <li key={h.id}><a href={`/wafa/${h.id}`} className="kid-link"><span className="nm">{h.nasab}<small>{h.title}</small></span><span className="go" aria-hidden="true">←</span></a></li>)}</ul>}
      <button type="button" className="btn quiet" onClick={onBack}>رجوع</button>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import type { TreeNode } from './api';
import { layout, NODE } from './layout';

// Larger-screen views of the tree (FR-012): the drawn tree (scroll to move, no custom pan or zoom) and the list by
// generation, which shows the same people and is the text alternative of the drawing (UX-SPEC §4 «Lists vs canvas»).
// Tapping anyone opens him in the one-person focus view.

type BNode = TreeNode & { parent: string | null; depth: number };
interface Branch { focus: string; me: string; top: string; nodes: BNode[]; collapsed: Record<string, number>; canUp?: boolean }

async function getBranch(id: string, up = 4): Promise<Branch> {
  const r = await fetch(`/api/tree/branch/${encodeURIComponent(id)}?up=${up}`, { credentials: 'same-origin' }).catch(() => null);
  if (!r?.ok) throw new ApiError(r?.status ?? 0, 'failed');
  return (await r.json()) as Branch;
}
const mark = (n: TreeNode) => (n.alive === false ? 'dd' : n.registered ? 'rg' : 'ng');
const GEN = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر'];

/** Where the drawing was when a person was opened from it (#68-9), so «عُد إلى الرسم» puts it back as it was. */
export interface DrawnSpot { focus: string; mode: 'drawn' | 'list'; zoom: number; up: number; left: number; top: number }

export function BranchView({ focusId, mode, showWomen, onPick, restore }: { focusId: string; mode: 'drawn' | 'list'; showWomen: boolean; onPick: (id: string, spot: DrawnSpot) => void; restore?: DrawnSpot | null }) {
  const [b, setB] = useState<Branch | null | 'x'>(null);
  const box = useRef<HTMLDivElement>(null);
  // Owner's note 6: zoom the drawing, and climb to older grandfathers.
  const back = restore && restore.focus === focusId ? restore : null;
  const [zoom, setZoom] = useState(back?.zoom ?? 1);
  const [up, setUp] = useState(back?.up ?? 4);
  const restoring = useRef(back);
  const seen = useRef(focusId);
  useEffect(() => { if (seen.current !== focusId) { seen.current = focusId; setUp(4); } }, [focusId]);
  const pick = (id: string) => onPick(id, { focus: focusId, mode, zoom, up, left: box.current?.scrollLeft ?? 0, top: typeof window !== 'undefined' ? window.scrollY : 0 });
  // Owner's note 1 (2026-11-17): pinch with two fingers (or ctrl + wheel / a trackpad pinch) as well as the buttons.
  // The point between the fingers stays where it is while the drawing grows or shrinks.
  const zoomRef = useRef(1); zoomRef.current = zoom;
  const zoomAt = (next: number, cx: number, cy: number) => {
    const el = box.current, svg = el?.querySelector('svg'); if (!el || !svg) return;
    const z1 = zoomRef.current, z2 = Math.min(2.5, Math.max(0.3, Math.round(next * 100) / 100));
    if (z2 === z1) return;
    const r = svg.getBoundingClientRect(); const px = (cx - r.left) / z1, py = (cy - r.top) / z1;
    zoomRef.current = z2; setZoom(z2);
    requestAnimationFrame(() => { const n = svg.getBoundingClientRect(); el.scrollBy(n.left - (cx - px * z2), n.top - (cy - py * z2)); });
  };
  useEffect(() => {
    const el = box.current; if (!el) return;
    const pts = new Map<number, { x: number; y: number }>(); let start: { d: number; z: number } | null = null;
    const dist = () => { const [a, b2] = [...pts.values()]; return a && b2 ? Math.hypot(a.x - b2.x, a.y - b2.y) : 0; };
    const mid = () => { const [a, b2] = [...pts.values()]; return a && b2 ? { x: (a.x + b2.x) / 2, y: (a.y + b2.y) / 2 } : { x: 0, y: 0 }; };
    const down = (e: PointerEvent) => { if (e.pointerType !== 'touch') return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) start = { d: dist(), z: zoomRef.current }; };
    const move = (e: PointerEvent) => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2 && start && start.d > 0) { e.preventDefault(); const m = mid(); zoomAt(start.z * (dist() / start.d), m.x, m.y); } };
    const up2 = (e: PointerEvent) => { pts.delete(e.pointerId); if (pts.size < 2) start = null; };
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); zoomAt(zoomRef.current * Math.exp(-e.deltaY / 200), e.clientX, e.clientY); };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move, { passive: false });
    el.addEventListener('pointerup', up2); el.addEventListener('pointercancel', up2); el.addEventListener('wheel', wheel, { passive: false });
    return () => { el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up2); el.removeEventListener('pointercancel', up2); el.removeEventListener('wheel', wheel); };
  }, [b, mode]);
  useEffect(() => { setB(null); getBranch(focusId, up).then(setB, () => setB('x')); }, [focusId, up]);
  const nodes = useMemo(() => (b && b !== 'x' ? b.nodes.filter(n => showWomen || n.gender === 'm' || n.id === b.focus) : []), [b, showWomen]);
  const lay = useMemo(() => layout(nodes), [nodes]);
  useEffect(() => {
    // bring the focus person into view in the drawing
    if (mode !== 'drawn' || !b || b === 'x' || !box.current) return;
    const r = restoring.current;
    if (r) { restoring.current = null; box.current.scrollLeft = r.left; try { window.scrollTo({ top: r.top }); } catch { /* not in every environment */ } return; }
    // scrollIntoView handles right-to-left scroll offsets, which are negative in some browsers
    box.current.querySelector('.node.hl')?.scrollIntoView?.({ block: 'center', inline: 'center' });
  }, [lay, mode, b]);
  if (b === 'x') return <p className="alert" role="alert">تعذّر تحميل الفرع.</p>;
  if (!b) return <p className="muted" role="status">لحظة…</p>;
  const hidden = b.nodes.length - nodes.length;
  const byId = new Map(b.nodes.map(n => [n.id, n]));
  if (mode === 'list') {
    const gens = new Map<number, BNode[]>();
    for (const n of nodes) { const a = gens.get(n.depth); if (a) a.push(n); else gens.set(n.depth, [n]); }
    return (
      <div className="flow">
        {[...gens.entries()].map(([d, list]) => (
          <section key={d} aria-labelledby={`gen-${d}`}>
            <h2 id={`gen-${d}`} className="gen-lbl">الجيل {GEN[d] ?? toArabicDigits(d + 1)} ({toArabicDigits(list.length)})</h2>
            <ul className="kids">
              {list.map(n => {
                const f = n.parent ? byId.get(n.parent) : null;
                return (
                  <li key={n.id}><button type="button" onClick={() => pick(n.id)} aria-current={n.id === b.focus ? 'true' : undefined}>
                    <i className={`mk ${mark(n)}`} aria-hidden="true" />
                    <span className="nm">{n.name}{f ? ` ${n.gender === 'f' ? 'بنت' : 'بن'} ${f.name}` : ''}<small>{[n.title, b.collapsed[n.id] ? `و${toArabicDigits(b.collapsed[n.id]!)} من ذريته في فرع أعمق` : ''].filter(Boolean).join(' · ')}</small></span>
                  </button></li>
                );
              })}
            </ul>
          </section>
        ))}
        {hidden > 0 && <p className="hidden-n">و{toArabicDigits(hidden)} من النساء مخفيات</p>}
      </div>
    );
  }
  const { w, h } = NODE;
  const topNode = byId.get(b.top);
  const canClimb = up < 12 && !!b.canUp && topNode !== undefined;
  return (
    <div className="flow">
      <div className="zoom-bar" role="group" aria-label="أدوات الرسم">
        <button type="button" className="btn quiet small" onClick={() => setZoom(z => Math.max(0.3, Math.round((z - 0.25) * 100) / 100))} disabled={zoom <= 0.3} aria-label="صغّر">−</button>
        <span className="hint" aria-live="polite">{toArabicDigits(Math.round(zoom * 100))}٪</span>
        <button type="button" className="btn quiet small" onClick={() => setZoom(z => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))} disabled={zoom >= 2.5} aria-label="كبّر">+</button>
        {canClimb && <button type="button" className="btn quiet small" onClick={() => setUp(u => Math.min(12, u + 2))}>↑ أجداد أعلى</button>}
      </div>
      <div className="drawn" ref={box} tabIndex={0} aria-label="الشجرة المرسومة؛ حرّكها بالتمرير، وكبّرها أو صغّرها بإصبعين أو بالأزرار. القائمة تعرض الأشخاص أنفسهم نصًا.">
        <svg width={lay.width * zoom} height={(lay.height + 24) * zoom} viewBox={`0 0 ${lay.width} ${lay.height + 24}`} role="group" aria-label={`فرع ${byId.get(b.top)?.name ?? ''}`}>
          <g className="edges" aria-hidden="true">
            {lay.edges.map(([p, c]) => { const a = lay.pos.get(p)!, z = lay.pos.get(c)!, my = (a.y + h / 2 + z.y - h / 2) / 2; return <path key={`${p}-${c}`} d={`M${a.x} ${a.y + h / 2}V${my}H${z.x}V${z.y - h / 2}`} />; })}
          </g>
          {nodes.map(n => {
            const p = lay.pos.get(n.id)!; const f = n.parent ? byId.get(n.parent) : null;
            return (
              <g key={n.id} className={`node ${mark(n)}${n.id === b.focus ? ' hl' : ''}`} transform={`translate(${p.x - w / 2} ${p.y - h / 2})`} role="button" tabIndex={0}
                aria-label={`${n.name}${f ? ` ${n.gender === 'f' ? 'بنت' : 'بن'} ${f.name}` : ''}${n.title ? `، ${n.title}` : ''}`}
                onClick={() => pick(n.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(n.id); } }}>
                <rect className="card" width={w} height={h} />
                <text className="name" x={w / 2} y={22}>{n.name}</text>
                {f && <text className="sub" x={w / 2} y={40}>{n.gender === 'f' ? 'بنت' : 'بن'} {f.name}</text>}
                {b.collapsed[n.id] ? <text className="more" x={w / 2} y={h + 14}>+{toArabicDigits(b.collapsed[n.id]!)}</text> : null}
              </g>
            );
          })}
        </svg>
      </div>
      {hidden > 0 && <p className="hidden-n">و{toArabicDigits(hidden)} من النساء مخفيات</p>}
      <p className="hint">من {byId.get(b.top)?.name} إلى أحفاده. اضغط أي اسم لتفتح صفحته في الشجرة.</p>
    </div>
  );
}

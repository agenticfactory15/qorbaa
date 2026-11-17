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

export function BranchView({ focusId, mode, showWomen, onPick }: { focusId: string; mode: 'drawn' | 'list'; showWomen: boolean; onPick: (id: string) => void }) {
  const [b, setB] = useState<Branch | null | 'x'>(null);
  const box = useRef<HTMLDivElement>(null);
  // Owner's note 6: zoom the drawing, and climb to older grandfathers.
  const [zoom, setZoom] = useState(1);
  const [up, setUp] = useState(4);
  useEffect(() => { setUp(4); }, [focusId]);
  useEffect(() => { setB(null); getBranch(focusId, up).then(setB, () => setB('x')); }, [focusId, up]);
  const nodes = useMemo(() => (b && b !== 'x' ? b.nodes.filter(n => showWomen || n.gender === 'm' || n.id === b.focus) : []), [b, showWomen]);
  const lay = useMemo(() => layout(nodes), [nodes]);
  useEffect(() => {
    // bring the focus person into view in the drawing
    if (mode !== 'drawn' || !b || b === 'x' || !box.current) return;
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
                  <li key={n.id}><button type="button" onClick={() => onPick(n.id)} aria-current={n.id === b.focus ? 'true' : undefined}>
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
        <button type="button" className="btn quiet small" onClick={() => setZoom(z => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))} disabled={zoom <= 0.5} aria-label="صغّر">−</button>
        <span className="hint" aria-live="polite">{toArabicDigits(Math.round(zoom * 100))}٪</span>
        <button type="button" className="btn quiet small" onClick={() => setZoom(z => Math.min(2, Math.round((z + 0.25) * 100) / 100))} disabled={zoom >= 2} aria-label="كبّر">+</button>
        {canClimb && <button type="button" className="btn quiet small" onClick={() => setUp(u => Math.min(12, u + 2))}>↑ أجداد أعلى</button>}
      </div>
      <div className="drawn" ref={box} tabIndex={0} aria-label="الشجرة المرسومة؛ حرّكها بالتمرير. القائمة تعرض الأشخاص أنفسهم نصًا.">
        <svg width={lay.width * zoom} height={(lay.height + 24) * zoom} viewBox={`0 0 ${lay.width} ${lay.height + 24}`} role="group" aria-label={`فرع ${byId.get(b.top)?.name ?? ''}`}>
          <g className="edges" aria-hidden="true">
            {lay.edges.map(([p, c]) => { const a = lay.pos.get(p)!, z = lay.pos.get(c)!, my = (a.y + h / 2 + z.y - h / 2) / 2; return <path key={`${p}-${c}`} d={`M${a.x} ${a.y + h / 2}V${my}H${z.x}V${z.y - h / 2}`} />; })}
          </g>
          {nodes.map(n => {
            const p = lay.pos.get(n.id)!; const f = n.parent ? byId.get(n.parent) : null;
            return (
              <g key={n.id} className={`node ${mark(n)}${n.id === b.focus ? ' hl' : ''}`} transform={`translate(${p.x - w / 2} ${p.y - h / 2})`} role="button" tabIndex={0}
                aria-label={`${n.name}${f ? ` ${n.gender === 'f' ? 'بنت' : 'بن'} ${f.name}` : ''}${n.title ? `، ${n.title}` : ''}`}
                onClick={() => onPick(n.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(n.id); } }}>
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

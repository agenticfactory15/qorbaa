import { useEffect, useMemo, useRef, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import type { TreeNode } from './api';
import { bands, edgePath, fitDims, fitFont, FONT, layout, NODE, NODE_H, type Orient } from './layout';

// Larger-screen views of the tree (FR-012): the drawn tree (scroll or drag to move, pinch or buttons to zoom) and the
// list by generation, which shows the same people and is the text alternative of the drawing (UX-SPEC §4 «Lists vs
// canvas»). Tapping anyone opens him in the one-person focus view.
// Owner's note 2026-11-24: the drawing is offered vertical or horizontal (generations right to left), remembered on
// this device, with curved branches, a band per generation and the line from the top down to the person in view.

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
export interface DrawnSpot { focus: string; mode: 'drawn' | 'list'; zoom: number; up: number; left: number; top: number; inTop?: number }

/** #83: the branches closed in this browsing session, kept while the member moves around the tree. */
const CLOSED_KEY = 'qurba.tree.closed';
function readClosed(): Set<string> { try { return new Set(JSON.parse(sessionStorage.getItem(CLOSED_KEY) ?? '[]') as string[]); } catch { return new Set(); } }
function saveClosed(s: Set<string>) { try { sessionStorage.setItem(CLOSED_KEY, JSON.stringify([...s].slice(-2000))); } catch { /* private mode: this page only */ } }

/** The drawing's direction, kept for this viewer on this device («عمودي» unless he chose «أفقي»). */
export const ORIENT_KEY = 'qurba.tree.orient';
export function readOrient(): Orient { try { return localStorage.getItem(ORIENT_KEY) === 'h' ? 'h' : 'v'; } catch { return 'v'; } }
function saveOrient(o: Orient) { try { localStorage.setItem(ORIENT_KEY, o); } catch { /* private mode: this page only */ } }
const GUTTER = { v: 78, h: 34 }; // room for the generation names: on the right of the rows, above the columns
const kinWord = (n: TreeNode) => (n.gender === 'f' ? 'بنت' : 'بن');

export function BranchView({ focusId, mode, onPick, restore, descendantsOnly = false, stamp = 0 }: { focusId: string; mode: 'drawn' | 'list'; onPick: (id: string, spot: DrawnSpot) => void; restore?: DrawnSpot | null; descendantsOnly?: boolean; stamp?: number }) {
  const [b, setB] = useState<Branch | null | 'x'>(null);
  const box = useRef<HTMLDivElement>(null);
  // Owner's note 6: zoom the drawing, and climb to older grandfathers.
  const back = restore && restore.focus === focusId ? restore : null;
  const [zoom, setZoom] = useState(back?.zoom ?? 1);
  const [up, setUp] = useState(back?.up ?? (descendantsOnly ? 0 : 4));
  const [closed, setClosed] = useState<Set<string>>(readClosed);
  const [orient, setOrientState] = useState<Orient>(readOrient);
  const setOrient = (o: Orient) => { saveOrient(o); setOrientState(o); };
  // The person whose line from the top is lit: the one under the pointer or keyboard, else the person in view.
  const [sel, setSel] = useState<string | null>(null);
  const toggle = (id: string) => setClosed(c => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); saveClosed(n); return n; });
  const restoring = useRef(back);
  const seen = useRef(focusId);
  useEffect(() => { if (seen.current !== focusId) { seen.current = focusId; setUp(descendantsOnly ? 0 : 4); } }, [focusId]);
  useEffect(() => { setUp(descendantsOnly ? 0 : 4); }, [descendantsOnly]);
  const pick = (id: string) => onPick(id, { focus: focusId, mode, zoom, up, left: box.current?.scrollLeft ?? 0, inTop: box.current?.scrollTop ?? 0, top: typeof window !== 'undefined' ? window.scrollY : 0 });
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
    // With a mouse, drag the drawing to move it; a drag never counts as a tap on a name.
    let drag: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null, dragged = false;
    const mdown = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || e.button !== 0) return; dragged = false; drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false }; };
    const mmove = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = dragged = true; el.classList.add('dragging');
      el.scrollLeft = drag.left - dx; el.scrollTop = drag.top - dy;
    };
    const mup = () => { drag = null; el.classList.remove('dragging'); };
    const click = (e: MouseEvent) => { if (dragged) { dragged = false; e.stopPropagation(); e.preventDefault(); } };
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey) return; e.preventDefault(); zoomAt(zoomRef.current * Math.exp(-e.deltaY / 200), e.clientX, e.clientY); };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move, { passive: false });
    el.addEventListener('pointerup', up2); el.addEventListener('pointercancel', up2); el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', mdown); window.addEventListener('pointermove', mmove); window.addEventListener('pointerup', mup); el.addEventListener('click', click, true);
    return () => {
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up2); el.removeEventListener('pointercancel', up2); el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', mdown); window.removeEventListener('pointermove', mmove); window.removeEventListener('pointerup', mup); el.removeEventListener('click', click, true);
    };
  }, [b, mode]);
  useEffect(() => { let live = true; setB(null); getBranch(focusId, up).then(v => { if (live) setB(v); }, () => { if (live) setB('x'); }); return () => { live = false; }; }, [focusId, up]);
  // Back in the app: the drawing is read again in place, without clearing what is on screen.
  useEffect(() => { if (!stamp) return; let live = true; getBranch(focusId, up).then(v => { if (live) setB(v); }, () => undefined); return () => { live = false; }; }, [stamp]);
  // #83: the sons under each person in this window, and the people under a closed branch left out of the drawing.
  const kidsOf = useMemo(() => { const m = new Map<string, number>(); if (b && b !== 'x') for (const n of b.nodes) if (n.parent) m.set(n.parent, (m.get(n.parent) ?? 0) + 1); return m; }, [b]);
  const nodes = useMemo(() => {
    if (!b || b === 'x') return [];
    const byId = new Map(b.nodes.map(n => [n.id, n]));
    const under = (n: BNode) => { for (let p = n.parent; p; p = byId.get(p)?.parent ?? null) if (closed.has(p)) return true; return false; };
    return b.nodes.filter(n => !under(n));
  }, [b, closed]);
  const openAll = () => { const n = new Set(closed); for (const id of kidsOf.keys()) n.delete(id); saveClosed(n); setClosed(n); };
  const closeAll = () => {
    if (!b || b === 'x') return;
    const n = new Set(closed);
    for (const id of kidsOf.keys()) if (id !== b.top || kidsOf.size === 1) n.add(id);
    saveClosed(n);
    setClosed(n);
  };
  const byId = useMemo(() => new Map(b && b !== 'x' ? b.nodes.map(n => [n.id, n] as const) : []), [b]);
  const subOf = (n: BNode) => { const f = n.parent ? byId.get(n.parent) : null; return f ? `${kinWord(n)} ${f.name}` : ''; };
  // The box grows to the longest name in this window, so no name is cut (fitDims), then the tidy layout.
  const lay = useMemo(() => {
    const dims = fitDims(nodes.map(n => ({ name: n.name, sub: subOf(n) })), orient === 'v' ? NODE : NODE_H, orient);
    return layout(nodes, true, dims, orient);
  }, [nodes, orient, byId]);
  // The drawing itself is built once per window, direction and folding; pointing at a name only redraws its line.
  const art = useMemo(() => {
    if (mode !== 'drawn' || !b || b === 'x') return null;
    const { w, h } = lay.dims, v = lay.orient === 'v', G = GUTTER[lay.orient];
    const vb: [number, number, number, number] = v ? [0, -lay.dims.vgap / 2, lay.width + G, Math.max(lay.height, h + lay.dims.vgap)] : [0, -G, lay.width, lay.height + G];
    const back = (
      <>
        <g className="bands" aria-hidden="true">
          {bands(lay).map(r => (
            <g key={r.depth}>
              {v ? <rect className={`band b${r.depth % 2}`} x={r.x} y={r.y} width={r.w + G} height={r.h} />
                : <rect className={`band b${r.depth % 2}`} x={r.x} y={-G} width={r.w} height={r.h + G} />}
              <text className="gen" x={v ? lay.width + G / 2 : r.x + r.w / 2} y={v ? r.y + r.h / 2 + 4 : -G / 2 + 4}>الجيل {GEN[r.depth] ?? toArabicDigits(r.depth + 1)}</text>
            </g>
          ))}
        </g>
        <g className="edges" aria-hidden="true">
          {lay.edges.map(([p, c]) => <path key={`${p}-${c}`} d={edgePath(lay.pos.get(p)!, lay.pos.get(c)!, lay)} />)}
        </g>
      </>
    );
    const front = (
      <>
        {nodes.map(n => {
          const p = lay.pos.get(n.id)!; const sub = subOf(n);
          const nf = fitFont(n.name, w, FONT.name), sf = sub ? fitFont(sub, w, FONT.sub) : FONT.sub;
          const more = b.collapsed[n.id];
          return (
            <g key={n.id} data-id={n.id} className={`node ${mark(n)}${n.id === b.focus ? ' hl' : ''}`} transform={`translate(${p.x - w / 2} ${p.y - h / 2})`} role="button" tabIndex={0}
              aria-label={`${n.name}${sub ? ` ${sub}` : ''}${n.title ? `، ${n.title}` : ''}`}>
              <rect className="card" width={w} height={h} rx={12} />
              <rect className="tab" x={w / 2 - 14} y={0} width={28} height={3} rx={1.5} />
              <text className="name" x={w / 2} y={sub ? (v ? 24 : 22) : h / 2 + 5} style={nf < FONT.name ? { fontSize: nf } : undefined}>{n.name}</text>
              {sub && <text className="sub" x={w / 2} y={v ? 42 : 39} style={sf < FONT.sub ? { fontSize: sf } : undefined}>{sub}</text>}
              {more ? <text className="more" x={v ? w / 2 : -18} y={v ? h + 15 : h / 2 + 4}>+{toArabicDigits(more)}</text> : null}
            </g>
          );
        })}
        {/* #83: open or close each branch; the number is his sons in this drawing. */}
        {nodes.filter(n => kidsOf.get(n.id)).map(n => {
          const p = lay.pos.get(n.id)!, isClosed = closed.has(n.id);
          return (
            <g key={`f-${n.id}`} data-fold={n.id} className={`fold${isClosed ? ' closed' : ''}`} transform={v ? `translate(${p.x} ${p.y + h / 2 + 10})` : `translate(${p.x - w / 2 - 26} ${p.y})`} role="button" tabIndex={0}
              aria-label={`${isClosed ? 'افتح' : 'اطوِ'} فرع ${n.name} (${toArabicDigits(kidsOf.get(n.id)!)} أبناء)`} aria-expanded={!isClosed}>
              <rect x={-22} y={-10} width={44} height={20} rx={10} />
              <text x={0} y={5}>{isClosed ? `+${toArabicDigits(kidsOf.get(n.id)!)}` : '−'}</text>
            </g>
          );
        })}
      </>
    );
    return { vb, back, front };
  }, [lay, nodes, b, closed, kidsOf, mode]);
  const trail = useMemo(() => {
    const out: string[] = [];
    if (!b || b === 'x') return out;
    for (let id: string | null = sel ?? b.focus; id && lay.pos.has(id) && out.length < 64; id = byId.get(id)?.parent ?? null) out.push(id);
    return out;
  }, [sel, b, lay, byId]);
  // One listener for the whole drawing (up to 600 people): a name opens his page, the small button folds his branch.
  const target = (e: { target: EventTarget }) => (e.target as Element).closest?.('[data-fold],[data-id]') ?? null;
  const activate = (t: Element) => { const f = t.getAttribute('data-fold'); if (f) toggle(f); else pick(t.getAttribute('data-id')!); };
  const onArtClick = (e: React.MouseEvent) => { const t = target(e); if (t) { e.stopPropagation(); activate(t); } };
  const onArtKey = (e: React.KeyboardEvent) => { if (e.key !== 'Enter' && e.key !== ' ') return; const t = target(e); if (t) { e.preventDefault(); activate(t); } };
  const onArtHover = (e: React.SyntheticEvent) => { const t = (e.target as Element).closest?.('[data-id]'); setSel(t ? t.getAttribute('data-id') : null); };
  const onArtBlur = (e: React.FocusEvent) => { if (!(e.relatedTarget instanceof Element) || !e.currentTarget.contains(e.relatedTarget)) setSel(null); };
  useEffect(() => {
    // bring the focus person into view in the drawing
    if (mode !== 'drawn' || !b || b === 'x' || !box.current) return;
    const r = restoring.current;
    if (r) { restoring.current = null; box.current.scrollLeft = r.left; box.current.scrollTop = r.inTop ?? 0; try { window.scrollTo({ top: r.top }); } catch { /* not in every environment */ } return; }
    const focus = box.current.querySelector('.node.hl');
    if (!focus) return;
    // Center inside the drawing so the page does not scroll past its controls.
    const frame = box.current.getBoundingClientRect();
    const node = focus.getBoundingClientRect();
    // On a phone the frame runs under the fixed bars at the bottom: centre in the part of it that shows.
    const shown = Math.max(node.height * 2, Math.min(frame.bottom, (window.innerHeight || frame.bottom) - 140) - frame.top);
    box.current.scrollBy?.({ left: node.left + node.width / 2 - frame.left - frame.width / 2, top: node.top + node.height / 2 - frame.top - Math.min(frame.height, shown) / 2 });
  }, [lay, mode, b]);
  useEffect(() => { setSel(null); }, [b, orient]);
  if (b === 'x') return <p className="alert" role="alert">تعذّر تحميل الفرع.</p>;
  if (!b) return <p className="muted" role="status">لحظة…</p>;
  if (mode === 'list') {
    // Owner's note 2026-11-24: the list has no folding; it always shows everyone in the window, even branches closed in the drawing.
    const gens = new Map<number, BNode[]>();
    for (const n of b.nodes) { const a = gens.get(n.depth); if (a) a.push(n); else gens.set(n.depth, [n]); }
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
                    <span className="nm">{n.name}{f ? ` ${kinWord(n)} ${f.name}` : ''}<small>{[n.title, b.collapsed[n.id] ? `و${toArabicDigits(b.collapsed[n.id]!)} من ذريته في فرع أعمق` : ''].filter(Boolean).join(' · ')}</small></span>
                  </button></li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    );
  }
  const topNode = byId.get(b.top);
  const canClimb = up < 12 && !!b.canUp && topNode !== undefined;
  return (
    <div className="flow">
      <div className="zoom-bar" role="group" aria-label="أدوات الرسم">
        <div className="seg orient" role="group" aria-label="اتجاه الرسم">
          <button type="button" aria-pressed={orient === 'v'} onClick={() => setOrient('v')}><span aria-hidden="true">↓ </span>عمودي</button>
          <button type="button" aria-pressed={orient === 'h'} onClick={() => setOrient('h')}><span aria-hidden="true">← </span>أفقي</button>
        </div>
        <button type="button" className="btn quiet small" onClick={() => setZoom(z => Math.max(0.3, Math.round((z - 0.25) * 100) / 100))} disabled={zoom <= 0.3} aria-label="صغّر">−</button>
        <span className="hint" aria-live="polite">{toArabicDigits(Math.round(zoom * 100))}٪</span>
        <button type="button" className="btn quiet small" onClick={() => setZoom(z => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))} disabled={zoom >= 2.5} aria-label="كبّر">+</button>
        {canClimb && !descendantsOnly && <button type="button" className="btn quiet small" onClick={() => setUp(u => Math.min(12, u + 2))}>↑ أجداد أعلى</button>}
        {kidsOf.size > 0 && <>
          <button type="button" className="btn quiet small" onClick={closeAll}>اطوِ الفروع</button>
          <button type="button" className="btn quiet small" onClick={openAll}>افتح الفروع</button>
        </>}
      </div>
      <div className={`drawn ${orient}`} ref={box} tabIndex={0} aria-label="الشجرة المرسومة؛ حرّكها بالتمرير أو بالسحب، وكبّرها أو صغّرها بإصبعين أو بالأزرار. القائمة تعرض الأشخاص أنفسهم نصًا.">
        {art && (
          <svg className="tree-art" data-orient={orient} width={art.vb[2] * zoom} height={art.vb[3] * zoom} viewBox={art.vb.join(' ')} role="group" aria-label={`فرع ${topNode?.name ?? ''}، ${orient === 'v' ? 'عمودي' : 'أفقي'}`}
            onClick={onArtClick} onKeyDown={onArtKey} onPointerOver={onArtHover} onFocus={onArtHover} onPointerLeave={() => setSel(null)} onBlur={onArtBlur}>
            {art.back}
            <g className="trail" aria-hidden="true">
              {trail.slice(1).map((id, i) => { const c = lay.pos.get(trail[i]!), a = lay.pos.get(id); return a && c ? <path key={id} d={edgePath(a, c, lay)} /> : null; })}
            </g>
            {art.front}
            <g className="trail-rings" aria-hidden="true">
              {trail.map((id, i) => { const p = lay.pos.get(id); return p ? <rect key={id} className={i === 0 ? 'end' : undefined} x={p.x - lay.dims.w / 2 - 4} y={p.y - lay.dims.h / 2 - 4} width={lay.dims.w + 8} height={lay.dims.h + 8} rx={15} /> : null; })}
            </g>
          </svg>
        )}
      </div>
      <p className="hint">من {byId.get(b.top)?.name} إلى أحفاده. اضغط أي اسم لتفتح صفحته، والزر تحته ليطوي فرعه أو يفتحه.</p>
    </div>
  );
}

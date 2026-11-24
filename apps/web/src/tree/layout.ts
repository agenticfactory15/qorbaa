// Tidy-tree layout for the drawn tree (from Spike B, ADR-0016, D-054: layout separate from the renderer).
// Pure function: parents centred over children, siblings never overlap, eldest first in reading order (RTL, D-001).
// Two orientations (owner's note 2026-11-24): «عمودي» puts each generation on a row below its fathers, the eldest
// on the right; «أفقي» puts each generation in a column to the left of its fathers (Arabic reads right to left),
// the eldest at the top.

export type Orient = 'v' | 'h';
export interface Dims { w: number; h: number; hgap: number; vgap: number }
/** The vertical drawing's box. `hgap` separates siblings, `vgap` separates generations. */
export const NODE: Dims = { w: 112, h: 52, hgap: 14, vgap: 56 };
/** The horizontal drawing's box: wider and lower, siblings stacked closer, generations further apart (fold button). */
export const NODE_H: Dims = { w: 124, h: 48, hgap: 10, vgap: 64 };
export interface Pos { x: number; y: number; depth: number }
export interface Layout { pos: Map<string, Pos>; edges: [string, string][]; width: number; height: number; orient: Orient; dims: Dims; depths: number; step: number }

export function layout(nodes: { id: string; parent: string | null }[], rtl = true, dims: Dims = NODE, orient: Orient = 'v'): Layout {
  const NODE = dims; // the drawn tree's box, or a narrower one for printing
  const ids = new Set(nodes.map(n => n.id));
  const kids = new Map<string, string[]>(), roots: string[] = [];
  for (const n of nodes) {
    if (n.parent != null && ids.has(n.parent)) { const a = kids.get(n.parent); if (a) a.push(n.id); else kids.set(n.parent, [n.id]); }
    else roots.push(n.id);
  }
  const across = orient === 'v' ? NODE.w : NODE.h, along = orient === 'v' ? NODE.h : NODE.w;
  const slot = across + NODE.hgap, step = along + NODE.vgap;
  const width = new Map<string, number>(), order: string[] = [], depthOf = new Map<string, number>();
  const stack: [string, number][] = roots.map(r => [r, 0]);
  while (stack.length) {
    const [id, d] = stack.pop()!;
    order.push(id); depthOf.set(id, d);
    for (const c of kids.get(id) ?? []) stack.push([c, d + 1]);
  }
  for (let i = order.length - 1; i >= 0; i--) { const cs = kids.get(order[i]!) ?? []; width.set(order[i]!, cs.length ? cs.reduce((s, c) => s + width.get(c)!, 0) : 1); }
  // `b` runs across the generation (first child first), `d` along the generations.
  const at = new Map<string, { b: number; d: number }>();
  let cursor = 0;
  const place: [string, number][] = [];
  for (const r of roots) { place.push([r, cursor]); cursor += width.get(r)!; }
  while (place.length) {
    const [id, start] = place.pop()!;
    at.set(id, { b: (start + width.get(id)! / 2) * slot, d: depthOf.get(id)! });
    let s = start;
    for (const c of kids.get(id) ?? []) { place.push([c, s]); s += width.get(c)!; }
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const cs = kids.get(order[i]!);
    if (cs?.length) at.get(order[i]!)!.b = (at.get(cs[0]!)!.b + at.get(cs[cs.length - 1]!)!.b) / 2;
  }
  const totalB = cursor * slot;
  let maxDepth = 0;
  for (const p of at.values()) if (p.d > maxDepth) maxDepth = p.d;
  const depths = at.size ? maxDepth + 1 : 0, totalD = Math.max(1, depths) * step;
  const pos = new Map<string, Pos>();
  for (const [id, { b, d }] of at) {
    if (orient === 'v') pos.set(id, { x: rtl ? totalB - b : b, y: d * step + NODE.h / 2, depth: d });
    else { const fromStart = NODE.vgap / 2 + d * step + NODE.w / 2; pos.set(id, { x: rtl ? totalD - fromStart : fromStart, y: b, depth: d }); }
  }
  const edges: [string, string][] = [];
  for (const [p, cs] of kids) for (const c of cs) edges.push([p, c]);
  return orient === 'v'
    ? { pos, edges, width: totalB, height: (maxDepth + 1) * step, orient, dims: NODE, depths, step }
    : { pos, edges, width: totalD, height: totalB, orient, dims: NODE, depths, step };
}

/** One band per generation, in the layout's own space: rows in the vertical drawing, columns in the horizontal one. */
export function bands(l: Layout, rtl = true): { depth: number; x: number; y: number; w: number; h: number }[] {
  const out = [];
  for (let d = 0; d < l.depths; d++) {
    if (l.orient === 'v') out.push({ depth: d, x: 0, y: d * l.step - l.dims.vgap / 2, w: l.width, h: l.step });
    else out.push({ depth: d, x: rtl ? l.width - (d + 1) * l.step : d * l.step, y: 0, w: l.step, h: l.height });
  }
  return out;
}

/** A branch as a smooth curve from the father's edge that faces his children to the child's edge that faces him. */
export function edgePath(a: Pos, z: Pos, l: Pick<Layout, 'orient' | 'dims'>, rtl = true): string {
  const { w, h } = l.dims;
  // A near son gets one S-curve; a far one (a wide window of 600) a line with rounded elbows, so long branches
  // run along the gap between generations instead of slanting across the cards.
  const f = (n: number) => Math.round(n * 10) / 10;
  if (l.orient === 'v') {
    const y1 = a.y + h / 2, y2 = z.y - h / 2, m = (y1 + y2) / 2, dx = z.x - a.x;
    if (Math.abs(dx) <= 2 * (y2 - y1)) return `M${a.x} ${y1}C${a.x} ${m} ${z.x} ${m} ${z.x} ${y2}`;
    const r = Math.min(14, (y2 - y1) / 2), s = Math.sign(dx);
    return `M${a.x} ${y1}V${f(m - r)}Q${a.x} ${f(m)} ${f(a.x + s * r)} ${f(m)}H${f(z.x - s * r)}Q${z.x} ${f(m)} ${z.x} ${f(m + r)}V${y2}`;
  }
  const s = rtl ? -1 : 1, x1 = a.x + (s * w) / 2, x2 = z.x - (s * w) / 2, m = (x1 + x2) / 2, dy = z.y - a.y;
  if (Math.abs(dy) <= 2 * Math.abs(x2 - x1)) return `M${x1} ${a.y}C${m} ${a.y} ${m} ${z.y} ${x2} ${z.y}`;
  const r = Math.min(14, Math.abs(x2 - x1) / 2), t = Math.sign(dy);
  return `M${x1} ${a.y}H${f(m - s * r)}Q${f(m)} ${a.y} ${f(m)} ${f(a.y + t * r)}V${f(z.y - t * r)}Q${f(m)} ${z.y} ${f(m + s * r)} ${z.y}H${x2}`;
}

// Readable names (no clipped or broken words): the box grows to the longest name in the window, up to a limit,
// and a name longer than that is drawn smaller rather than cut. Widths are estimated from the character count;
// FONT.em is measured on IBM Plex Sans Arabic bold with a margin.
export const FONT = { name: 15, sub: 11, em: 0.6, pad: 20, max: 184 };
const est = (text: string, size: number) => text.length * size * FONT.em;

/** The box for this window: as wide as the longest name and lineage line need, never narrower than the base. */
export function fitDims(labels: { name: string; sub?: string }[], base: Dims, orient: Orient): Dims {
  let need = 0;
  for (const l of labels) need = Math.max(need, est(l.name, FONT.name), l.sub ? est(l.sub, FONT.sub) : 0);
  const w = Math.min(FONT.max, Math.max(base.w, Math.ceil(need + FONT.pad)));
  // The vertical drawing pays for a wider box in every slot, so it grows less there.
  return { ...base, w: orient === 'v' ? Math.min(w, base.w + 36) : w };
}

/** The font size that fits `text` in a box `w` wide, at most `size`: smaller rather than cut. */
export function fitFont(text: string, w: number, size: number): number {
  const room = w - FONT.pad;
  const need = est(text, size);
  return need <= room ? size : Math.floor(((size * room) / need) * 10) / 10;
}

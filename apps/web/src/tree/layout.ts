// Tidy-tree layout for the drawn tree (from Spike B, ADR-0016, D-054: layout separate from the renderer).
// Pure function: parents centred over children, siblings never overlap, eldest on the right (RTL, D-001).

export const NODE = { w: 112, h: 52, hgap: 14, vgap: 56 };
export interface Pos { x: number; y: number; depth: number }

export function layout(nodes: { id: string; parent: string | null }[], rtl = true, dims: { w: number; h: number; hgap: number; vgap: number } = NODE): { pos: Map<string, Pos>; edges: [string, string][]; width: number; height: number } {
  const NODE = dims; // the drawn tree's box, or a narrower one for printing
  const ids = new Set(nodes.map(n => n.id));
  const kids = new Map<string, string[]>(), roots: string[] = [];
  for (const n of nodes) {
    if (n.parent != null && ids.has(n.parent)) { const a = kids.get(n.parent); if (a) a.push(n.id); else kids.set(n.parent, [n.id]); }
    else roots.push(n.id);
  }
  const slot = NODE.w + NODE.hgap;
  const width = new Map<string, number>(), order: string[] = [], depthOf = new Map<string, number>();
  const stack: [string, number][] = roots.map(r => [r, 0]);
  while (stack.length) {
    const [id, d] = stack.pop()!;
    order.push(id); depthOf.set(id, d);
    for (const c of kids.get(id) ?? []) stack.push([c, d + 1]);
  }
  for (let i = order.length - 1; i >= 0; i--) { const cs = kids.get(order[i]!) ?? []; width.set(order[i]!, cs.length ? cs.reduce((s, c) => s + width.get(c)!, 0) : 1); }
  const pos = new Map<string, Pos>();
  let cursor = 0;
  const place: [string, number][] = [];
  for (const r of roots) { place.push([r, cursor]); cursor += width.get(r)!; }
  while (place.length) {
    const [id, start] = place.pop()!;
    const w = width.get(id)!, d = depthOf.get(id)!;
    pos.set(id, { x: (start + w / 2) * slot, y: d * (NODE.h + NODE.vgap) + NODE.h / 2, depth: d });
    let s = start;
    for (const c of kids.get(id) ?? []) { place.push([c, s]); s += width.get(c)!; }
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const cs = kids.get(order[i]!);
    if (cs?.length) pos.get(order[i]!)!.x = (pos.get(cs[0]!)!.x + pos.get(cs[cs.length - 1]!)!.x) / 2;
  }
  const totalW = cursor * slot;
  if (rtl) for (const p of pos.values()) p.x = totalW - p.x;
  const edges: [string, string][] = [];
  for (const [p, cs] of kids) for (const c of cs) edges.push([p, c]);
  const maxDepth = Math.max(0, ...[...pos.values()].map(p => p.depth));
  return { pos, edges, width: totalW, height: (maxDepth + 1) * (NODE.h + NODE.vgap) };
}

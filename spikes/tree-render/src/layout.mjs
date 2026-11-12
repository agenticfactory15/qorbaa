// Spike B layout engine: pure function, no DOM. Input = the visible nodes of the layout window; output = positions.
// Kept separate from the renderer so an SVG or a Canvas/WebGL renderer can consume the same output (ADR-0016).
// Top-down tidy tree: a parent is centred over its children; siblings never overlap.
// RTL (D-001): the first child (eldest) is drawn on the right, as Arabic family trees are read.

export const NODE = { w: 112, h: 52, hgap: 14, vgap: 56 };

/**
 * @param {Array<{id:number,parent:number|null}>} nodes  visible nodes (a forest is allowed)
 * @param {{rtl?: boolean}} [opts]
 * @returns {{ pos: Map<number,{x:number,y:number,depth:number}>, edges: Array<[number,number]>, width:number, height:number }}
 */
export function layout(nodes, { rtl = true } = {}) {
  const ids = new Set(nodes.map(n => n.id));
  const kids = new Map(), roots = [];
  for (const n of nodes) {
    if (n.parent != null && ids.has(n.parent)) (kids.get(n.parent) ?? kids.set(n.parent, []).get(n.parent)).push(n.id);
    else roots.push(n.id);
  }
  const slot = NODE.w + NODE.hgap;
  // Pass 1 (post-order, iterative to survive deep trees): subtree width in slots.
  const width = new Map(), order = [];
  const stack = roots.map(r => [r, 0]);
  const depthOf = new Map();
  while (stack.length) {
    const [id, d] = stack.pop();
    order.push(id); depthOf.set(id, d);
    for (const c of kids.get(id) ?? []) stack.push([c, d + 1]);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const cs = kids.get(id) ?? [];
    width.set(id, cs.length ? cs.reduce((s, c) => s + width.get(c), 0) : 1);
  }
  // Pass 2 (pre-order): place each subtree in its slot range, parent centred.
  const pos = new Map();
  let cursor = 0;
  const place = [];
  for (const r of roots) { place.push([r, cursor]); cursor += width.get(r); }
  while (place.length) {
    const [id, start] = place.pop();
    const w = width.get(id), d = depthOf.get(id);
    pos.set(id, { x: (start + w / 2) * slot, y: d * (NODE.h + NODE.vgap) + NODE.h / 2, depth: d });
    let s = start;
    for (const c of kids.get(id) ?? []) { place.push([c, s]); s += width.get(c); }
  }
  // Pass 3 (post-order): centre each parent over its first and last child. Every node stays inside
  // [start + ½ slot, end − ½ slot] of its own range, so neighbours on a row stay ≥ one slot apart.
  for (let i = order.length - 1; i >= 0; i--) {
    const cs = kids.get(order[i]);
    if (cs?.length) pos.get(order[i]).x = (pos.get(cs[0]).x + pos.get(cs[cs.length - 1]).x) / 2;
  }
  const totalW = cursor * slot;
  if (rtl) for (const p of pos.values()) p.x = totalW - p.x;
  const edges = [];
  for (const [p, cs] of kids) for (const c of cs) edges.push([p, c]);
  const maxDepth = Math.max(0, ...[...pos.values()].map(p => p.depth));
  return { pos, edges, width: totalW, height: (maxDepth + 1) * (NODE.h + NODE.vgap) };
}

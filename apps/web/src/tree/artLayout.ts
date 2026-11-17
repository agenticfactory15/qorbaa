// Owner's note 2 (2026-11-17): the tree printed as a drawing. The root stands on a trunk at the bottom and his
// descendants spread upwards in a fan, each generation on its own ring, each son of the root in his own colour.
// Every person gets an angle in proportion to the number of leaves under him, so no branch crowds another.

export interface ArtNode { id: string; name: string; parent: string | null; depth: number }
export interface ArtPos { x: number; y: number; a: number; r: number; leaf: boolean }
export interface ArtLayout { pos: Map<string, ArtPos>; edges: [string, string][]; width: number; height: number; cx: number; cy: number; trunk: number; ring: number }

export const ART = { font: 13, ring: 92, minRing: 76, trunk: 170, gap: 15, from: (172 * Math.PI) / 180, to: (8 * Math.PI) / 180 };

/** Lays out a tree (nodes come parents first) as an upward fan around a trunk. */
export function artLayout(nodes: ArtNode[]): ArtLayout {
  const kids = new Map<string, string[]>();
  const root = nodes.find(n => !n.parent) ?? nodes[0];
  for (const n of nodes) if (n.parent) { const a = kids.get(n.parent); if (a) a.push(n.id); else kids.set(n.parent, [n.id]); }
  const leaves = new Map<string, number>();
  for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i]!; const k = kids.get(n.id); leaves.set(n.id, k ? k.reduce((s, c) => s + (leaves.get(c) ?? 1), 0) : 1); }
  const depthMax = Math.max(1, ...nodes.map(n => n.depth));
  const total = root ? leaves.get(root.id) ?? 1 : 1;
  const sweep = ART.from - ART.to;
  // The outer ring must leave room for one line of text per leaf.
  const outer = Math.max(ART.ring * depthMax, (ART.gap * total) / sweep);
  const ring = Math.max(ART.minRing, outer / depthMax);
  const longest = Math.max(4, ...nodes.map(n => n.name.length)) * ART.font * 0.62 + 12;
  const reach = ring * depthMax + longest;
  const cx = reach + 8, cy = reach + 8;
  const pos = new Map<string, ArtPos>();
  const edges: [string, string][] = [];
  const place = (id: string, start: number, end: number, depth: number) => {
    const a = (start + end) / 2, r = depth * ring;
    pos.set(id, { x: cx + r * Math.cos(a), y: cy - r * Math.sin(a), a, r, leaf: !kids.get(id)?.length });
    let s = start; // the eldest on the right, as Arabic is read
    for (const c of kids.get(id) ?? []) {
      const span = ((end - start) * (leaves.get(c) ?? 1)) / (leaves.get(id) ?? 1);
      edges.push([id, c]);
      place(c, s, s + span, depth + 1);
      s += span;
    }
  };
  if (root) place(root.id, ART.to, ART.from, 0);
  return { pos, edges, width: cx * 2, height: cy + ART.trunk + 40, cx, cy, trunk: ART.trunk, ring };
}

/** A branch as a smooth curve that leaves the parent along his own direction and reaches the child along hers. */
export function artPath(p: ArtPos, c: ArtPos, ring: number): string {
  const m = p.r + ring * 0.55;
  const pa = p.r === 0 ? c.a : p.a;
  const c1 = { x: p.x + (m - p.r) * Math.cos(pa), y: p.y - (m - p.r) * Math.sin(pa) };
  const c2x = c.x - ring * 0.45 * Math.cos(c.a), c2y = c.y + ring * 0.45 * Math.sin(c.a);
  const f = (n: number) => Math.round(n * 10) / 10;
  return `M${f(p.x)} ${f(p.y)}C${f(c1.x)} ${f(c1.y)} ${f(c2x)} ${f(c2y)} ${f(c.x)} ${f(c.y)}`;
}

/** The rotation (degrees) that runs a name outward along its ray, never upside down. */
export function artLabel(a: number): { rotate: number; flip: boolean } {
  const deg = (a * 180) / Math.PI;
  return deg > 90 ? { rotate: 180 - deg, flip: true } : { rotate: -deg, flip: false };
}

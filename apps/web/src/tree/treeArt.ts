// Owner-approved print design "tree" (docs/ux/print-tree/approved.png): the root's name runs up a trunk, each son is a
// main limb, branches taper per generation, internal people sit on cream plaques, the outermost people are leaves on a
// dome-shaped crown. Pure layout: people in, positions and paths out; PrintTree.tsx only draws them.

export interface ArtPerson { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; parent: string | null; depth: number }
export interface ArtInput { root: string; rootName: string; nodes: ArtPerson[] }
export interface ArtBranch { id: string; d: string; w: number; branch: number }
export interface ArtLeaf { id: string; name: string; x: number; y: number; lean: number; scale: number; fs: number; branch: number; female: boolean; dead: boolean }
export interface ArtPlaque { id: string; name: string; x: number; y: number; w: number; h: number; fs: number; branch: number; dead: boolean }
export interface TreeArt {
  width: number; height: number; cx: number; k: number;
  /** Leaf size factor (1 = the approved look); it shrinks as the crown gets crowded. */
  scale: number;
  /** The smallest name size drawn, in drawing units: what the «names too small» warning measures. */
  font: number;
  ground: string; roots: { d: string; w: number }[]; trunk: string;
  trunkName: { x: number; y: number; fs: number; text: string };
  canopy: { x: number; y: number; r: number }[];
  branches: ArtBranch[]; leaves: ArtLeaf[]; plaques: ArtPlaque[];
}

/** Leaf spacing never goes below this (drawing units): the drawing grows instead and the page scales it down. */
export const MIN_STEP = 17;
const BASE_W = 1587, SIDE = 150, GROUND = 835, ROOT_Y = 715, L1 = 550, CROWN = 100, STEP0 = 29;
const f1 = (n: number) => Math.round(n * 10) / 10;

/** Lays the family out as a tree. Nodes come parents first; sons keep their order, the eldest on the right. */
export function treeArt(d: ArtInput): TreeArt {
  const nodes = d.nodes;
  const kids = new Map<string, ArtPerson[]>();
  for (const n of nodes) if (n.parent) { const a = kids.get(n.parent); if (a) a.push(n); else kids.set(n.parent, [n]); }
  const isLeaf = (id: string) => id !== d.root && !kids.get(id)?.length;
  const order: string[] = [];
  const walk = (id: string) => { const k = kids.get(id) ?? []; if (!k.length && id !== d.root) order.push(id); k.forEach(c => walk(c.id)); };
  walk(d.root);
  const n = order.length;
  // Scale the whole drawing up until the leaves have room; the page then shrinks it back, which the warning measures.
  const k = Math.max(1, (MIN_STEP * Math.max(1, n - 1)) / (BASE_W - 2 * SIDE));
  const W = BASE_W * k, left = SIDE * k, right = W - SIDE * k, cx = W / 2, ground = GROUND * k;
  const step = n > 1 ? (right - left) / (n - 1) : 0;
  const s = n > 1 ? Math.min(k, step / STEP0) : k;
  const branchOf = new Map<string, number>();
  (kids.get(d.root) ?? []).forEach((son, i) => { const mark = (id: string) => { branchOf.set(id, i); (kids.get(id) ?? []).forEach(c => mark(c.id)); }; mark(son.id); });
  const x = new Map<string, number>();
  order.forEach((id, i) => x.set(id, n > 1 ? right - i * step : cx)); // right to left, as Arabic is read
  const fix = (id: string): number => {
    const k2 = kids.get(id) ?? [];
    if (!k2.length) return x.get(id) ?? cx;
    const xs = k2.map(c => fix(c.id));
    const v = (Math.min(...xs) + Math.max(...xs)) / 2; x.set(id, v); return v;
  };
  fix(d.root); x.set(d.root, cx);
  const maxDepth = Math.max(1, ...nodes.map(p => p.depth));
  const dInt = Math.max(1, ...nodes.filter(p => !isLeaf(p.id) && p.id !== d.root).map(p => p.depth));
  const lvStep = Math.min(150, 300 / Math.max(1, dInt - 1));
  const half = (right - left) / 2 || 1;
  const y = new Map<string, number>();
  for (const p of nodes) {
    const dx = ((x.get(p.id) ?? cx) - cx) / half;
    if (p.id === d.root) y.set(p.id, ROOT_Y * k);
    else if (isLeaf(p.id)) y.set(p.id, (CROWN + 330 * dx * dx + (p.depth < maxDepth ? 40 : 0)) * k);
    else y.set(p.id, (L1 - (p.depth - 1) * lvStep + 160 * dx * dx) * k);
  }
  for (let i = nodes.length - 1; i >= 0; i--) { // a parent always sits clearly below her children
    const p = nodes[i]!; const c = kids.get(p.id); if (!c?.length || p.id === d.root) continue;
    y.set(p.id, Math.max(y.get(p.id)!, Math.max(...c.map(z => y.get(z.id)!)) + 45 * k));
  }
  const rootY = y.get(d.root)!;
  const widthOf = (dep: number) => ([0, 30, 17, 9, 5][dep] ?? 4) * k;
  const branches: ArtBranch[] = [];
  for (const p of nodes) {
    if (!p.parent) continue;
    const ax = x.get(p.parent)!, ay = y.get(p.parent)! - (p.parent === d.root ? 40 * k : 0), bx = x.get(p.id)!, by = y.get(p.id)!;
    branches.push({ id: p.id, branch: branchOf.get(p.id) ?? 0, w: f1(widthOf(p.depth)), d: `M${f1(ax)} ${f1(ay)}C${f1(ax)} ${f1(ay - (ay - by) * 0.55)} ${f1(bx)} ${f1(by + (ay - by) * 0.45)} ${f1(bx)} ${f1(by)}` });
  }
  const leaves: ArtLeaf[] = [], plaques: ArtPlaque[] = [];
  let font = Infinity;
  for (const p of nodes) {
    if (p.id === d.root) continue;
    const px = x.get(p.id)!, py = y.get(p.id)!, b = branchOf.get(p.id) ?? 0;
    if (isLeaf(p.id)) {
      const fs = Math.min(15, Math.max(10, 66 / (Math.max(1, p.name.length) * 0.6)));
      font = Math.min(font, fs * s);
      leaves.push({ id: p.id, name: p.name, x: f1(px), y: f1(py), lean: f1(Math.max(-38, Math.min(38, (px - cx) / (14 * k)))), scale: f1(s * 100) / 100, fs, branch: b, female: p.gender === 'f', dead: p.alive === false });
    } else {
      const fs = (p.depth === 1 ? 22 : 18) * s, h = fs * 1.9;
      font = Math.min(font, fs);
      plaques.push({ id: p.id, name: p.name, x: f1(px), y: f1(py), w: f1(p.name.length * fs * 0.62 + 26 * s), h: f1(h), fs: f1(fs), branch: b, dead: p.alive === false });
    }
  }
  if (!Number.isFinite(font)) font = 15 * s;
  const canopy: { x: number; y: number; r: number }[] = [];
  for (const id of order) canopy.push({ x: f1(x.get(id)!), y: f1(y.get(id)! + 10 * k), r: f1(78 * k) });
  for (const p of nodes) if (p.depth === 2 || p.depth === 3) if (!isLeaf(p.id)) canopy.push({ x: f1(x.get(p.id)!), y: f1(y.get(p.id)!), r: f1(95 * k) });
  const rt = 150 * k;
  const trunkName = { x: f1(cx), y: f1((ground + rootY) / 2 - 10 * k), fs: f1(Math.min(34 * k, (rt * 1.6) / (Math.max(2, d.rootName.length) * 0.6))), text: d.rootName };
  const top = rootY - 40 * k;
  const roots = [-1, 1].flatMap(sg => [0.5, 1].map(q => ({ w: f1(9 * q * k), d: `M${f1(cx + sg * 20 * k)} ${f1(ground)}Q${f1(cx + sg * 70 * q * k)} ${f1(ground + 6 * k)} ${f1(cx + sg * 140 * q * k)} ${f1(ground + 16 * q * k)}` })));
  const trunk = `M${f1(cx - 70 * k)} ${f1(ground + 4 * k)}C${f1(cx - 40 * k)} ${f1(ground - 70 * k)} ${f1(cx - 34 * k)} ${f1(rootY + 10 * k)} ${f1(cx - 44 * k)} ${f1(top)}L${f1(cx + 44 * k)} ${f1(top)}C${f1(cx + 34 * k)} ${f1(rootY + 10 * k)} ${f1(cx + 40 * k)} ${f1(ground - 70 * k)} ${f1(cx + 70 * k)} ${f1(ground + 4 * k)}Z`;
  const gl = `M${f1(cx - 360 * k)} ${f1(ground + 12 * k)}Q${f1(cx)} ${f1(ground - 10 * k)} ${f1(cx + 360 * k)} ${f1(ground + 12 * k)}`;
  return { width: f1(W), height: f1(ground + 50 * k), cx: f1(cx), k, scale: s, font: f1(font), ground: gl, roots, trunk, trunkName, canopy, branches, leaves, plaques };
}

/** Leaf outline (drawn at scale 1 around the leaf's own origin, the name running along it). */
export const LEAF_PATH = 'M0 34C-19 18 -19 -22 0 -50C19 -22 19 18 0 34Z';
export const LEAF_VEIN = 'M0 34L0 -44';

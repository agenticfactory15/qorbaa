import { describe, expect, it } from 'vitest';
import { bands, edgePath, fitDims, fitFont, FONT, layout, NODE, NODE_H, type Dims, type Orient } from '../tree/layout';

// Owner's note 2026-11-24: the drawn tree vertical or horizontal. Synthetic families only (D-057).

/** A synthetic family: `fan` sons per father for `depth` generations, ids in birth order (eldest first). */
function family(fan: number[]) {
  const nodes: { id: string; parent: string | null }[] = [{ id: 'r', parent: null }];
  let gen = ['r'];
  for (const k of fan) {
    const next: string[] = [];
    for (const p of gen) for (let i = 0; i < k; i++) { const id = `${p}.${i}`; nodes.push({ id, parent: p }); next.push(id); }
    gen = next;
  }
  return nodes;
}
/** An uneven tree like the 10k seed's windows: some fathers with many sons, some with none. */
function uneven(n: number) {
  const nodes: { id: string; parent: string | null }[] = [{ id: 'p0', parent: null }];
  for (let i = 1; i < n; i++) nodes.push({ id: `p${i}`, parent: `p${i < 8 ? 0 : Math.floor(Math.sqrt(i) * ((i % 5) + 1)) % i}` });
  return nodes;
}

function noOverlap(pos: Map<string, { x: number; y: number }>, d: Dims) {
  const all = [...pos.entries()];
  // sort along x so the check stays near-linear for 600 boxes
  all.sort((a, b) => a[1].x - b[1].x);
  for (let i = 0; i < all.length; i++) {
    const [ia, a] = all[i]!;
    for (let j = i + 1; j < all.length && all[j]![1].x - a.x < d.w; j++) {
      const [ib, b] = all[j]!;
      if (Math.abs(a.y - b.y) < d.h) throw new Error(`${ia} overlaps ${ib}`);
    }
  }
}

describe.each<[Orient, Dims]>([['v', NODE], ['h', NODE_H]])('tree layout, %s', (orient, dims) => {
  it('no two people overlap, in a full family and an uneven 600-person window', () => {
    for (const nodes of [family([3, 4, 2, 3]), uneven(600)]) {
      const l = layout(nodes, true, dims, orient);
      expect(l.pos.size).toBe(nodes.length);
      expect(() => noOverlap(l.pos, dims)).not.toThrow();
      for (const p of l.pos.values()) { // everyone inside the drawing
        expect(p.x - dims.w / 2).toBeGreaterThanOrEqual(-0.001); expect(p.x + dims.w / 2).toBeLessThanOrEqual(l.width + 0.001);
        expect(p.y - dims.h / 2).toBeGreaterThanOrEqual(-0.001); expect(p.y + dims.h / 2).toBeLessThanOrEqual(l.height + 0.001);
      }
    }
  });

  it('fathers come before their sons along the axis of generations (down, or right to left)', () => {
    const nodes = family([3, 3, 3]);
    const l = layout(nodes, true, dims, orient);
    for (const n of nodes) {
      if (!n.parent) continue;
      const a = l.pos.get(n.parent)!, c = l.pos.get(n.id)!;
      expect(c.depth).toBe(a.depth + 1);
      if (orient === 'v') expect(c.y - a.y).toBe(dims.h + dims.vgap);
      else expect(a.x - c.x).toBe(dims.w + dims.vgap); // RTL: the father is to the right of his sons
    }
    // one generation per row (v) or per column (h)
    const byDepth = new Map<number, Set<number>>();
    for (const p of l.pos.values()) { const s = byDepth.get(p.depth) ?? new Set(); s.add(orient === 'v' ? p.y : p.x); byDepth.set(p.depth, s); }
    for (const s of byDepth.values()) expect(s.size).toBe(1);
  });

  it('the eldest comes first as Arabic is read: on the right (vertical) or at the top (horizontal), father centred on his sons', () => {
    const l = layout(family([4]), true, dims, orient);
    const kids = ['r.0', 'r.1', 'r.2', 'r.3'].map(id => l.pos.get(id)!);
    for (let i = 1; i < kids.length; i++) {
      if (orient === 'v') expect(kids[i]!.x).toBeLessThan(kids[i - 1]!.x);
      else expect(kids[i]!.y).toBeGreaterThan(kids[i - 1]!.y);
    }
    const r = l.pos.get('r')!;
    if (orient === 'v') expect(r.x).toBeCloseTo((kids[0]!.x + kids[3]!.x) / 2);
    else expect(r.y).toBeCloseTo((kids[0]!.y + kids[3]!.y) / 2);
    // the left-to-right variant mirrors it
    const ltr = layout(family([4]), false, dims, orient);
    if (orient === 'v') expect(ltr.pos.get('r.0')!.x).toBeLessThan(ltr.pos.get('r.3')!.x);
    else expect(ltr.pos.get('r')!.x).toBeLessThan(ltr.pos.get('r.0')!.x);
  });

  it('one band per generation holds every person of that generation', () => {
    const l = layout(family([2, 3, 2]), true, dims, orient);
    const bs = bands(l);
    expect(bs.map(b => b.depth)).toEqual([0, 1, 2, 3]);
    for (const p of l.pos.values()) {
      const b = bs[p.depth]!;
      expect(p.x - dims.w / 2).toBeGreaterThanOrEqual(b.x - 0.001); expect(p.x + dims.w / 2).toBeLessThanOrEqual(b.x + b.w + 0.001);
      expect(p.y - dims.h / 2).toBeGreaterThanOrEqual(b.y - 0.001); expect(p.y + dims.h / 2).toBeLessThanOrEqual(b.y + b.h + 0.001);
    }
  });

  it('branches are curves from the father\'s edge to the son\'s', () => {
    const l = layout(family([2]), true, dims, orient);
    const a = l.pos.get('r')!, c = l.pos.get('r.1')!;
    const d = edgePath(a, c, l);
    expect(d).toMatch(/^M[-\d.]+ [-\d.]+C/);
    const [x1, y1] = d.slice(1, d.indexOf('C')).split(' ').map(Number);
    const end = d.split(' ').slice(-2).map(Number);
    if (orient === 'v') { expect([x1, y1]).toEqual([a.x, a.y + dims.h / 2]); expect(end).toEqual([c.x, c.y - dims.h / 2]); }
    else { expect([x1, y1]).toEqual([a.x - dims.w / 2, a.y]); expect(end).toEqual([c.x + dims.w / 2, c.y]); }
    // a far son (wide window): rounded elbows along the gap between generations, ending at the son's edge
    const wide = layout(family([8, 4]), true, dims, orient);
    const fa = wide.pos.get('r')!, fc = wide.pos.get('r.0')!;
    const far = edgePath(fa, fc, wide);
    expect(far).toContain('Q');
    expect(far.endsWith(orient === 'v' ? `V${fc.y - dims.h / 2}` : `H${fc.x + dims.w / 2}`)).toBe(true);
    expect(far.startsWith(orient === 'v' ? `M${fa.x} ${fa.y + dims.h / 2}` : `M${fa.x - dims.w / 2} ${fa.y}`)).toBe(true);
  });

  it('lays out a 600-person window quickly (Spike B budget)', () => {
    const nodes = uneven(600);
    const t = performance.now();
    for (let i = 0; i < 10; i++) layout(nodes, true, dims, orient);
    expect((performance.now() - t) / 10).toBeLessThan(25);
  });
});

describe('readable names', () => {
  it('the box grows to the longest name in the window, within a limit, and a longer name is drawn smaller, never cut', () => {
    const short = fitDims([{ name: 'فهد', sub: 'بن سعد' }], NODE, 'v');
    expect(short.w).toBe(NODE.w);
    const long = fitDims([{ name: 'عبدالرحمن', sub: 'بن عبدالمحسن بن' }, { name: 'عبدالعزيزمحمد' }], NODE_H, 'h');
    expect(long.w).toBeGreaterThan(NODE_H.w);
    expect(long.w).toBeLessThanOrEqual(FONT.max);
    expect(fitDims([{ name: 'ا'.repeat(60) }], NODE, 'v').w).toBe(NODE.w + 36);
    expect(fitFont('فهد', NODE.w, FONT.name)).toBe(FONT.name);
    const name = 'عبدالعزيزعبدالرحمن', box = fitDims([{ name }], NODE, 'v');
    const nf = fitFont(name, box.w, FONT.name);
    expect(nf).toBeLessThan(FONT.name);
    expect(nf).toBeGreaterThan(11); // still readable
    expect(nf * name.length * FONT.em).toBeLessThanOrEqual(box.w - FONT.pad);
  });

  it('the vertical layout the print uses is unchanged', () => {
    const l = layout(family([2]), true, { w: 26, h: 104, hgap: 6, vgap: 34 });
    expect(l.width).toBe(3 * 32 - 32); // two leaves of 32
    expect(l.pos.get('r')).toEqual({ x: 32, y: 52, depth: 0 });
    expect(l.pos.get('r.0')).toEqual({ x: 48, y: 190, depth: 1 });
    expect(l.height).toBe(2 * 138);
  });
});

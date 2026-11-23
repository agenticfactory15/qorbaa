import { describe, expect, it } from 'vitest';
import { Kinship, type Edge, type Gender } from '../src/index';
// @ts-expect-error plain data module copied from the accepted Spike A reference set
import { persons, edges } from './reference/fixture.mjs';
// @ts-expect-error plain data module copied from the accepted Spike A reference set
import { ahmad, sara, noura2, hind, abdulrahman, multiple } from './reference/cases.mjs';

// Spike A1/A2 (D-083): the 202 hand-written pairs and 930 checks must still pass 100 % on the production engine.
const k = new Kinship(
  Object.entries(persons as Record<string, [string, Gender]>).map(([id, [, g]]) => [id, g] as [string, Gender]),
  (edges as { kind: 'P' | 'M' | 'S'; from: number; to: number; status: Edge['status']; ended?: boolean }[]).map(e => ({ ...e, from: String(e.from), to: String(e.to) })),
);
const name = (id: number) => (persons as Record<string, [string]>)[id]![0];

describe('reference set (Spike A, 202 pairs / 930 checks)', () => {
  it('matches every hand-written answer', () => {
    let checks = 0; const failures: string[] = [];
    const eq = (what: string, o: number, v: number, got: unknown, want: unknown) => { checks++; if (got !== want) failures.push(`${name(o)} → ${name(v)}: ${what} = ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
    const all = [[20, ahmad], [21, sara], [38, noura2], [29, hind], [40, abdulrahman]] as [number, [number, string | null, number | null, boolean, boolean, string?][]][];
    for (const [viewer, rows] of all) for (const [v, title, degree, close, verified, mahram] of rows) {
      const o = String(viewer), t = String(v);
      if (title !== '-') eq('title', viewer, v, k.title(o, t), title);
      eq('degree', viewer, v, k.degree(o, t), degree);
      eq('close', viewer, v, k.close(o, t), close);
      eq('verified', viewer, v, k.connected(o, t), verified);
      if (mahram !== undefined) eq('mahram', viewer, v, k.mahram(o, t), mahram);
    }
    for (const [o, v, titles] of multiple as [number, number, string[]][]) {
      const got = k.relations(String(o), String(v)).map(r => r.title);
      for (const t of titles) { checks++; if (!got.includes(t)) failures.push(`${name(o)} → ${name(v)}: missing «${t}» in ${JSON.stringify(got)}`); }
    }
    expect(failures).toEqual([]);
    expect(all.reduce((n, [, rows]) => n + rows.length, 0)).toBe(202);
    expect(checks).toBe(930);
  });
});

describe('path in names (FR-011)', () => {
  it('climbs through the common ancestor, titled from the viewer', () => {
    // أحمد (20): father عبدالله (7), grandfather محمد (2), uncle خالد (9), cousin تركي (23)
    expect(k.path('20', '23').map(s => [name(Number(s.id)), s.title])).toEqual([
      ['عبدالله', 'أبوك'], ['محمد', 'جدك لأبيك'], ['خالد', 'عمك'], ['تركي', 'ابن عمك'],
    ]);
  });
  it('chooses the closest confirmed common ancestor and counts the viewer’s side', () => {
    const people = ['older', 'g', 'a', 'b', 'c', 'd', 'me', 's', 'other'].map(id => [id, 'm'] as [string, Gender]);
    const pairs = [['older', 'g'], ['g', 'a'], ['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'me'], ['g', 's'], ['s', 'other']];
    const edges = pairs.map(([from, to]) => ({ kind: 'P', from: from!, to: to!, status: 'confirmed' } as Edge));
    edges.push({ kind: 'P', from: 'a', to: 's', status: 'disputed' });
    const graph = new Kinship(people, edges);
    expect(graph.distantCommonAncestor('me', 'other')).toEqual({ id: 'g', generations: 5 });
    expect(graph.distantCommonAncestor('other', 'me')).toBeNull();
    expect(graph.distantCommonAncestor('me', 'g')).toBeNull();
    const spouses = new Kinship(people, [...edges, { kind: 'S', from: 'me', to: 'other', status: 'confirmed' }]);
    expect(spouses.distantCommonAncestor('me', 'other')).toBeNull();
  });

  it('is empty when there is no confirmed path', () => {
    expect(k.path('20', '47')).toEqual([]); // unconfirmed son
    expect(k.path('20', '20')).toEqual([]);
  });
});

describe('scale', () => {
  it('answers a 10,000-person chain family quickly', () => {
    const ps: [string, Gender][] = []; const es: Edge[] = [];
    for (let i = 0; i < 10000; i++) { ps.push([`p${i}`, 'm']); if (i > 0) es.push({ kind: 'P', from: `p${Math.floor((i - 1) / 3)}`, to: `p${i}`, status: 'confirmed' }); }
    const big = new Kinship(ps, es);
    const t = performance.now();
    for (let i = 0; i < 200; i++) big.relations(`p${9999 - i}`, `p${5000 + i}`);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(big.connected('p0', 'p9999')).toBe(true);
  });
});

describe('path through a marriage when there is no blood path', () => {
  it('أحمد → والد زوجته', () => {
    expect(k.path('20', '30').map(s => s.title)).toEqual(['زوجتك', 'والد زوجتك']);
  });
});

describe('half siblings only when known', () => {
  it('an unrecorded mother does not make a half-sister', () => {
    const g = new Kinship([['f', 'm'], ['a', 'm'], ['b', 'f'], ['m1', 'f'], ['m2', 'f']], [
      { kind: 'P', from: 'f', to: 'a', status: 'confirmed' }, { kind: 'P', from: 'f', to: 'b', status: 'confirmed' },
    ]);
    expect(g.title('a', 'b')).toBe('أختك');
    const h = new Kinship([['f', 'm'], ['a', 'm'], ['b', 'f'], ['m1', 'f'], ['m2', 'f']], [
      { kind: 'P', from: 'f', to: 'a', status: 'confirmed' }, { kind: 'P', from: 'f', to: 'b', status: 'confirmed' },
      { kind: 'P', from: 'm1', to: 'a', status: 'confirmed' }, { kind: 'P', from: 'm2', to: 'b', status: 'confirmed' },
    ]);
    expect(h.title('a', 'b')).toBe('أختك لأبيك');
  });
});

describe('#68-25: far relatives are named through a nearer one, never as a bare degree', () => {
  // g ─ u (uncle) ─ c ─ gc ─ ggc ; g ─ f ─ me ; g's father gg ─ gu ─ gu1
  const P = (from: string, to: string): Edge => ({ kind: 'P', from, to, status: 'confirmed' } as Edge);
  const ids: [string, Gender][] = [['gg', 'm'], ['gu', 'm'], ['gu1', 'm'], ['g', 'm'], ['u', 'm'], ['c', 'm'], ['gc', 'f'], ['ggc', 'm'], ['f', 'm'], ['me', 'm'], ['kid', 'm'], ['gk', 'm'], ['ggk', 'm']];
  const e = new Kinship(ids, [P('gg', 'gu'), P('gu', 'gu1'), P('gg', 'g'), P('g', 'u'), P('u', 'c'), P('c', 'gc'), P('gc', 'ggc'), P('g', 'f'), P('f', 'me'), P('me', 'kid'), P('kid', 'gk'), P('gk', 'ggk')]);
  it('uses the nearest known relative', () => {
    expect(e.title('me', 'gc')).toBe('حفيدة عمك');
    expect(e.title('me', 'ggc')).toBe('من ذرية عمك');
    expect(e.title('me', 'gu1')).toBe('ابن عم أبيك');
    expect(e.title('me', 'ggk')).toBe('من ذريتك (٣ أجيال بعدك)');
  });
});

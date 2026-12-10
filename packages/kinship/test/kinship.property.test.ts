/**
 * Real-Engine Seeded Property-Based Tests for @qurba/kinship (#238 Axis 5).
 *
 * Executes directly against the REAL production `Kinship` class in `packages/kinship/src/index.ts`,
 * checking behavior against the same engine given a confirmed-only input.
 *
 * Seed: 20261210 (override via QORBAA_PROP_SEED for deterministic failure reproduction).
 */
import { describe, expect, it } from 'vitest';
import { Kinship, type Edge, type Gender } from '../src/index';

const SEED = Number(process.env.QORBAA_PROP_SEED || 20261210);

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

describe(`@qurba/kinship real-engine property tests (seed=${SEED})`, () => {
  it('unconfirmed and disputed parent/spouse edges NEVER alter confirmed relations or mahram verdicts (200 seeded graphs)', () => {
    const rng = mulberry32(SEED);
    const genders: Gender[] = ['m', 'f'];
    const statuses: Edge['status'][] = ['confirmed', 'unconfirmed', 'disputed'];

    for (let trial = 0; trial < 200; trial++) {
      const n = 5 + Math.floor(rng() * 6);
      const persons: [string, Gender][] = Array.from({ length: n }, (_, i) => [`p${i}`, pick(rng, genders)]);
      const edges: Edge[] = [];
      const edgeCount = 4 + Math.floor(rng() * 12);

      for (let e = 0; e < edgeCount; e++) {
        const fromIdx = Math.floor(rng() * n);
        const toIdx = Math.floor(rng() * n);
        if (fromIdx === toIdx) continue;
        const kind = pick(rng, ['P', 'S', 'M'] as const);
        const status = pick(rng, statuses);
        edges.push({ kind, from: `p${fromIdx}`, to: `p${toIdx}`, status, ended: kind === 'S' && rng() < 0.3 });
      }

      // Differential invariant: strip unconfirmed/disputed input before using the same engine.
      const cleanEdges = edges.filter(
        e => (e.kind === 'M' ? e.status !== 'disputed' : e.status === 'confirmed'),
      );

      const realEngine = new Kinship(persons, edges);
      const oracleEngine = new Kinship(persons, cleanEdges);

      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const a = `p${i}`;
          const b = `p${j}`;
          expect(realEngine.mahram(a, b), `seed=${SEED} trial=${trial} pair=(${a},${b})`).toEqual(oracleEngine.mahram(a, b));
          expect(realEngine.relations(a, b), `seed=${SEED} trial=${trial} pair=(${a},${b})`).toEqual(oracleEngine.relations(a, b));
        }
      }
    }
  });

  it('cyclic parent graphs terminate safely without infinite recursion and preserve exact boundary mahram outcomes', () => {
    // Deliberate parent cycle p0 -> p1 -> p2 -> p0
    const cyclic = new Kinship(
      [['p0', 'm'], ['p1', 'f'], ['p2', 'm']],
      [
        { kind: 'P', from: 'p0', to: 'p1', status: 'confirmed' },
        { kind: 'P', from: 'p1', to: 'p2', status: 'confirmed' },
        { kind: 'P', from: 'p2', to: 'p0', status: 'confirmed' },
      ],
    );
    expect(() => cyclic.relations('p0', 'p1')).not.toThrow();
    expect(() => cyclic.mahram('p0', 'p1')).not.toThrow();

    // Exact boundary checks (not just range assertions):
    // 1. Father -> Daughter = mahram; Uncle -> Niece = mahram; Cousin -> Cousin = not_mahram
    // 2. Unconfirmed milk mother = needs_confirmation (NEVER auto-mahram)
    // 3. Ended marriage keeps permanent in-law mahram (step-daughter/mother-in-law) while NOT linking families
    const g = new Kinship(
      [
        ['gp', 'm'], ['f1', 'm'], ['f2', 'm'], ['son1', 'm'], ['dau2', 'f'],
        ['milkMom', 'f'], ['nursedSon', 'm'], ['husb', 'm'], ['exWife', 'f'], ['exMil', 'f'],
      ],
      [
        { kind: 'P', from: 'gp', to: 'f1', status: 'confirmed' },
        { kind: 'P', from: 'gp', to: 'f2', status: 'confirmed' },
        { kind: 'P', from: 'f1', to: 'son1', status: 'confirmed' },
        { kind: 'P', from: 'f2', to: 'dau2', status: 'confirmed' },
        { kind: 'M', from: 'milkMom', to: 'nursedSon', status: 'unconfirmed' },
        { kind: 'S', from: 'husb', to: 'exWife', status: 'confirmed', ended: true },
        { kind: 'P', from: 'exMil', to: 'exWife', status: 'confirmed' },
      ],
    );
    // Kinship.mahram(woman, viewer): check from woman's perspective toward male viewer
    expect(g.mahram('dau2', 'f2')).toBe('mahram'); // father is mahram to daughter
    expect(g.mahram('dau2', 'f1')).toBe('mahram'); // paternal uncle is mahram to niece
    expect(g.mahram('dau2', 'son1')).toBe('not_mahram'); // paternal cousin is not mahram
    expect(g.mahram('milkMom', 'nursedSon')).toBe('needs_confirmation'); // unconfirmed milk mother
    expect(g.mahram('exMil', 'husb')).toBe('mahram'); // permanent in-law mahram (D-060)
    expect(g.connected('husb', 'exWife')).toBe(false); // ended marriage does NOT connect families
  });
});

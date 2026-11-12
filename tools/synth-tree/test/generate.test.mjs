import { describe, expect, it } from 'vitest';
import { generate } from '../src/generate.mjs';

describe('synthetic family generator', () => {
  it('is deterministic for a seed and hits the requested size', () => {
    const a = generate({ size: 2000, seed: 7 }), b = generate({ size: 2000, seed: 7 });
    expect(a.persons.length).toBe(2000);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('has the realistic mix the spikes need', () => {
    const { stats, persons } = generate({ size: 10000, seed: 1448 });
    expect(stats.generations).toBeGreaterThanOrEqual(6);
    expect(stats.milkEdges).toBeGreaterThan(0);
    expect(stats.disputed).toBeGreaterThan(0);
    expect(stats.unconfirmed).toBeGreaterThan(0);
    const names = new Set(persons.map(p => p.given));
    expect(names.size).toBeLessThan(40); // repeated names, as in real families
  });
  it('every child has exactly two parents and no one is their own ancestor', () => {
    const { persons, relations } = generate({ size: 3000, seed: 3 });
    const parents = new Map();
    for (const r of relations) if (r.type === 'PARENT_OF') parents.set(r.to, [...(parents.get(r.to) ?? []), r.from]);
    for (const [, ps] of parents) expect(ps.length).toBe(2);
    const gen = new Map(persons.map(p => [p.id, p.gen]));
    for (const r of relations) if (r.type === 'PARENT_OF') expect(gen.get(r.from)).toBeLessThan(gen.get(r.to));
  });
});

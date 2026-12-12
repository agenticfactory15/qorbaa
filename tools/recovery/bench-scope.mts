// #260 REC-05/REC-13: CPU cost of the tree scope filter (inScopeIds over kinNodes) on synthetic trees (D-057).
// No database: a fake pool answers the two queries from the generated memberships. Measures graph + authorization work only.
// Usage: node --experimental-transform-types tools/recovery/bench-scope.mts [sizes...]
import { randomUUID } from 'node:crypto';
import { generate } from '../synth-tree/src/generate.mjs';
import { Kinship, type Edge } from '../../packages/kinship/src/index.ts';
import { inScopeIds, kinNodes } from '../../services/api/src/access/scope-check.ts';

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
for (const size of sizes.length ? sizes : [1000, 3000, 10000]) {
  const { persons, relations } = generate({ size, seed: 1448 });
  const id = new Map<number, string>(persons.map((p: any) => [p.id, randomUUID()]));
  const home = persons[0].family;
  const edges: Edge[] = relations.filter((r: any) => r.status === 'confirmed' && r.type !== 'NURSED_BY')
    .map((r: any) => ({ kind: r.type === 'SPOUSE_OF' ? 'S' : 'P', from: id.get(r.from)!, to: id.get(r.to)!, status: 'confirmed' }));
  const kin = new Kinship(persons.map((p: any) => [id.get(p.id)!, p.gender]), edges);
  const member = new Map<string, string>(persons.filter((p: any) => p.family === home).map((p: any) => [id.get(p.id)!, 'g-home']));
  const pool = { query: async (sql: string, [ids]: [string[]]) => ({
    rows: sql.includes('membership')
      ? ids.filter(x => member.has(x)).map(x => ({ person_id: x, group_id: member.get(x) }))
      : ids.map(x => ({ id: x })),
  }) } as any;
  // A living man in the middle generation of the family, like a typical viewer.
  const viewer = id.get(persons.filter((p: any) => p.family === home && p.gender === 'm')[Math.floor(persons.length / 4)]?.id ?? persons[0].id)!;
  const runs: number[] = [];
  let n = 0;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    const nodes = kinNodes(kin, viewer);
    n = (await inScopeIds(pool, kin, viewer, nodes, { allowUnattachedFamilyNodes: true })).size;
    runs.push(performance.now() - t);
  }
  console.log(JSON.stringify({ size, edges: edges.length, inScope: n, ms: runs.map(x => Math.round(x)) }));
}

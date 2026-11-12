// Layout invariants on the synthetic windows: no overlap on any row, parent centred over children, eldest on the right (RTL).
import assert from 'node:assert/strict';
import { layout, NODE } from './src/layout.mjs';
import { buildWindow } from './make-window.mjs';
import { rng } from '@qurba/synth-tree/src/generate.mjs';

let checks = 0;
for (const size of [10000, 100000]) {
  const w = buildWindow(size);
  const t0 = performance.now();
  const { pos, edges } = layout(w.nodes);
  const ms = performance.now() - t0;
  assert.equal(pos.size, w.nodes.length);
  const rows = new Map();
  for (const [id, p] of pos) (rows.get(p.y) ?? rows.set(p.y, []).get(p.y)).push(p.x);
  for (const xs of rows.values()) { xs.sort((a, b) => a - b); for (let i = 1; i < xs.length; i++) { assert.ok(xs[i] - xs[i - 1] >= NODE.w + NODE.hgap - 1e-6, 'overlap'); checks++; } }
  const kids = new Map();
  for (const [p, c] of edges) (kids.get(p) ?? kids.set(p, []).get(p)).push(c);
  for (const [p, cs] of kids) {
    const xs = cs.map(c => pos.get(c).x);
    assert.ok(Math.abs(pos.get(p).x - (Math.min(...xs) + Math.max(...xs)) / 2) < 1e-6, 'parent not centred'); checks++;
    if (cs.length > 1) { assert.ok(pos.get(cs[0]).x > pos.get(cs[cs.length - 1]).x, 'eldest must be on the right'); checks++; }
    for (const c of cs) { assert.ok(pos.get(c).y > pos.get(p).y); checks++; }
  }
  console.log(JSON.stringify({ size, nodes: pos.size, layoutMs: +ms.toFixed(2) }));
}
// Expanding a branch (B3) re-runs the layout with more nodes: must stay fast at 2,000 nodes too.
// Random tree of 2,000 nodes (seeded): heavier than any window the screen will request.
const r = rng(7); const big = { nodes: [{ id: 1, parent: null }] };
for (let i = 2; i <= 2000; i++) big.nodes.push({ id: i, parent: 1 + Math.floor(r() * (i - 1)) });
const t0 = performance.now(); layout(big.nodes); const ms = performance.now() - t0;
console.log(JSON.stringify({ nodes: big.nodes.length, layoutMs: +ms.toFixed(2) }));
assert.ok(ms < 100);
console.log(JSON.stringify({ checks, failures: 0 }));

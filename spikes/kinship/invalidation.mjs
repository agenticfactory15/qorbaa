// Spike A3: no stale permissions. 10,000 random edits (add/remove/confirm/dispute edges); after each edit, cached answers
// to "is V a close relative of O?" and "is V a verified relative of O?" must equal a fresh computation.
// Two caches are compared: one keyed by graph version (the design in DATA-MODEL §3.5) and a naive one, to show the risk it removes.
import { generate, rng } from '@qurba/synth-tree/src/generate.mjs';
import { KinModel, toKinRelations } from './model.mjs';

const size = Number(process.argv[2] ?? 10000), edits = Number(process.argv[3] ?? 10000);
const { relations } = generate({ size, seed: 1448 });
const kin = toKinRelations(relations).map((r, i) => ({ ...r, id: i }));
const m = KinModel.fromRelations(size, kin);
const r = rng(2026);

const versioned = new Map(), naive = new Map();
const ask = (cache, o, v, useVersion) => {
  const key = `${o}:${v}`;
  const hit = cache.get(key);
  if (hit && (!useVersion || hit.version === m.version)) return hit.value;
  const value = { close: m.close(o, v), verified: m.verified(o, v) };
  cache.set(key, { value, version: m.version });
  return value;
};

const hot = Array.from({ length: 300 }, () => { const o = 1 + Math.floor(r() * size); const nb = [...m.parents[o], ...m.children[o], ...m.spouses[o]]; return [o, nb.length ? nb[Math.floor(r() * nb.length)] : o]; });
let staleVersioned = 0, staleNaive = 0, checks = 0;
for (let i = 0; i < edits; i++) {
  const e = kin[Math.floor(r() * kin.length)];
  const before = e.status;
  const roll = r();
  e.status = roll < 0.4 ? 'confirmed' : roll < 0.7 ? 'disputed' : 'unconfirmed';
  if (before === 'confirmed' && e.status !== 'confirmed') m.removeEdge(e);
  if (before !== 'confirmed' && e.status === 'confirmed') m.addEdge(e);
  if (before !== e.status) m.recomputeComponents(); // bumps the graph version, as the write transaction would (DATA-MODEL §3.5)
  for (let k = 0; k < 3; k++) {
    const [o, v] = hot[Math.floor(r() * hot.length)];
    const fresh = { close: m.close(o, v), verified: m.verified(o, v) };
    const a = ask(versioned, o, v, true), b = ask(naive, o, v, false);
    checks++;
    if (a.close !== fresh.close || a.verified !== fresh.verified) staleVersioned++;
    if (b.close !== fresh.close || b.verified !== fresh.verified) staleNaive++;
  }
}
const result = { size, edits, checks, staleWithGraphVersion: staleVersioned, staleWithNaiveCache: staleNaive, pass: staleVersioned === 0 };
console.log(JSON.stringify(result));
if (!result.pass) process.exitCode = 1;

// Spike A measurements (VALIDATION-PLAN A4–A9) for strategy (a) PostgreSQL recursive CTEs and (b) in-process adjacency.
// Usage: node bench.mjs <size> [samples]. Needs `bash db.sh start`. Synthetic data only.
import pg from 'pg';
import { performance } from 'node:perf_hooks';
import { writeFileSync, mkdirSync } from 'node:fs';
import { load, PG } from './load.mjs';
import { KinModel, toKinRelations } from './model.mjs';
import { rng } from '@qurba/synth-tree/src/generate.mjs';

const size = Number(process.argv[2] ?? 10000), samples = Number(process.argv[3] ?? 1000);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
const summary = a => ({ p50: pct(a, 0.5), p95: pct(a, 0.95), p99: pct(a, 0.99), max: +Math.max(...a).toFixed(2) });

const ANC = (param, limit) => `SELECT $${param}::int AS id, 0 AS d UNION ALL SELECT r.from_id, a.d + 1 FROM %A a JOIN relation r ON r.to_id = a.id AND r.kind IN ('P','M') AND r.status = 'confirmed'${limit ? ` WHERE a.d < ${limit}` : ''}`;
const SQL_CLOSE = `
WITH RECURSIVE ao(id, d) AS (${ANC(1, 4).replace('%A', 'ao')}),
               av(id, d) AS (${ANC(2, 4).replace('%A', 'av')}),
sp AS (SELECT CASE WHEN from_id = $1 THEN to_id ELSE from_id END AS s FROM relation WHERE kind = 'S' AND status = 'confirmed' AND (from_id = $1 OR to_id = $1))
SELECT $1 = $2
  OR EXISTS (SELECT 1 FROM (SELECT id, min(d) d FROM ao GROUP BY id) x JOIN (SELECT id, min(d) d FROM av GROUP BY id) y USING (id) WHERE x.d + y.d <= 4)
  OR EXISTS (SELECT 1 FROM sp WHERE s = $2)
  OR EXISTS (SELECT 1 FROM sp JOIN relation r ON r.status = 'confirmed' AND r.kind IN ('P','M') AND ((r.to_id = sp.s AND r.from_id = $2) OR (r.from_id = sp.s AND r.to_id = $2)))
  OR EXISTS (SELECT 1 FROM relation c JOIN relation s ON s.kind = 'S' AND s.status = 'confirmed' AND ((s.from_id = c.to_id AND s.to_id = $2) OR (s.to_id = c.to_id AND s.from_id = $2)) WHERE c.kind IN ('P','M') AND c.status = 'confirmed' AND c.from_id = $1)
  OR EXISTS (SELECT 1 FROM relation p JOIN relation s ON s.kind = 'S' AND s.status = 'confirmed' AND ((s.from_id = p.from_id AND s.to_id = $2) OR (s.to_id = p.from_id AND s.from_id = $2)) WHERE p.kind IN ('P','M') AND p.status = 'confirmed' AND p.to_id = $1) AS close`;
const SQL_BLOOD = `
WITH RECURSIVE ao(id, d) AS (${ANC(1).replace('%A', 'ao')}),
               av(id, d) AS (${ANC(2).replace('%A', 'av')})
SELECT min(x.d + y.d) AS degree FROM (SELECT id, min(d) d FROM ao GROUP BY id) x JOIN (SELECT id, min(d) d FROM av GROUP BY id) y USING (id)`;
const SQL_VERIFIED = `SELECT (SELECT component FROM person WHERE id = $1) = (SELECT component FROM person WHERE id = $2) AS verified`;
const SQL_AUDIENCE = `SELECT id FROM person WHERE component = (SELECT component FROM person WHERE id = $1) AND id <> $1`;
const SQL_CONNECTED_CTE = `
WITH RECURSIVE walk(id) AS (SELECT $1::int UNION
  SELECT CASE WHEN r.from_id = w.id THEN r.to_id ELSE r.from_id END FROM walk w JOIN relation r ON r.status = 'confirmed' AND (r.from_id = w.id OR r.to_id = w.id))
SELECT EXISTS (SELECT 1 FROM walk WHERE id = $2) AS connected`;

(async () => {
  const t0 = performance.now();
  const { persons, relations } = await load(size);
  const loadMs = performance.now() - t0;
  const kin = toKinRelations(relations);

  const heap0 = process.memoryUsage().heapUsed;
  const tb = performance.now();
  const m = KinModel.fromRelations(size, kin);
  const buildMs = performance.now() - tb;
  const heapMb = (process.memoryUsage().heapUsed - heap0) / 1048576;

  const c = new pg.Client(PG); await c.connect();
  // component ids written once (what strategy (a) keeps as a column, maintained on write)
  const tw = performance.now();
  await c.query('UPDATE person p SET component = v.c FROM unnest($1::int[], $2::int[]) AS v(id, c) WHERE p.id = v.id', [persons.map(p => p.id), persons.map(p => m.component[p.id])]);
  const writeComponentsMs = performance.now() - tw;

  // samples: half near pairs (random walk of 1–5 steps), half random pairs
  const r = rng(99);
  const neighbours = x => [...m.parents[x], ...m.children[x], ...m.spouses[x]];
  const pairs = [];
  for (let i = 0; i < samples; i++) {
    const o = 1 + Math.floor(r() * size);
    let v = o;
    if (i % 2 === 0) { const steps = 1 + Math.floor(r() * 5); for (let s = 0; s < steps; s++) { const nb = neighbours(v); if (nb.length) v = nb[Math.floor(r() * nb.length)]; } }
    else v = 1 + Math.floor(r() * size);
    pairs.push([o, v]);
  }

  const T = { aClose: [], bClose: [], aBlood: [], bBlood: [], aVerified: [], bVerified: [], aAudience: [], bAudience: [], bRelations: [] };
  let mismatches = 0, positives = 0;
  for (const [o, v] of pairs) {
    let t = performance.now(); const ac = (await c.query(SQL_CLOSE, [o, v])).rows[0].close; T.aClose.push(performance.now() - t);
    t = performance.now(); const bc = m.close(o, v); T.bClose.push(performance.now() - t);
    if (ac !== bc) mismatches++; if (bc) positives++;
    t = performance.now(); const ad = (await c.query(SQL_BLOOD, [o, v])).rows[0].degree; T.aBlood.push(performance.now() - t);
    t = performance.now(); const bd = m.bloodDistance(o, v); T.bBlood.push(performance.now() - t);
    if ((ad ?? Infinity) !== bd) mismatches++;
    t = performance.now(); await c.query(SQL_VERIFIED, [o, v]); T.aVerified.push(performance.now() - t);
    t = performance.now(); m.verified(o, v); T.bVerified.push(performance.now() - t);
    t = performance.now(); m.relations(o, v); T.bRelations.push(performance.now() - t);
  }
  for (const [o] of pairs.slice(0, 100)) {
    let t = performance.now(); await c.query(SQL_AUDIENCE, [o]); T.aAudience.push(performance.now() - t);
    t = performance.now(); m.audience(o); T.bAudience.push(performance.now() - t);
  }
  // Connectivity by walking the graph in SQL, without the component column: measured on 5 pairs only, to show why the column exists.
  const cteConnected = [];
  for (const [o, v] of pairs.slice(0, 5)) { const t = performance.now(); await c.query(SQL_CONNECTED_CTE, [o, v]); cteConnected.push(performance.now() - t); }

  // A7: after an edge change, recompute components (in process) and write them (SQL)
  const recompute = [];
  for (let i = 0; i < 5; i++) {
    const edge = kin[Math.floor(r() * kin.length)];
    m.removeEdge(edge); let t = performance.now(); m.recomputeComponents(); recompute.push(performance.now() - t); m.addEdge(edge); m.recomputeComponents();
  }
  const comps = new Map(); for (let x = 1; x <= size; x++) comps.set(m.component[x], (comps.get(m.component[x]) ?? 0) + 1);
  const largest = Math.max(...comps.values());

  const result = {
    size, samples, machine: { cpus: (await import('node:os')).cpus().length, memGb: Math.round((await import('node:os')).totalmem() / 2 ** 30) },
    loadMs: Math.round(loadMs), buildModelMs: Math.round(buildMs), modelHeapMb: +heapMb.toFixed(1), writeComponentsMs: Math.round(writeComponentsMs),
    largestComponent: largest, components: comps.size, positivesClose: positives, mismatchesAvsB: mismatches,
    ms: Object.fromEntries(Object.entries(T).map(([k, v]) => [k, summary(v)])),
    cteConnectedMs: summary(cteConnected), recomputeComponentsMs: summary(recompute),
    dbSize: (await c.query(`SELECT pg_size_pretty(pg_database_size('postgres')) AS s`)).rows[0].s,
  };
  await c.end();
  mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`./results/bench-${size}.json`, import.meta.url), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
})();

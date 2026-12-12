# #260 performance: previous release vs current main vs recovery (REC-05, REC-13)

Measured 2026-12-12 on one Windows machine, Node 26.12.1, local PostgreSQL 16.15, synthetic data only (D-057).

## Method

- Tree: `services/api/scripts/seed-large.mjs 10000` (10,000 persons, 18,825 relations), seeded once per schema.
  Previous release on `qorbaa_bench_prod`. Current main and recovery share `qorbaa_bench_new` (same migrations).
- Code under test: each revision's built `TreeService`, loaded through `NestFactory.createApplicationContext(AppModule)`
  by `tools/recovery/bench-tree-db.cjs`. The actor is the seeded member with an account. Workers are off.
- Each call runs once cold, then 5 times warm. The table reports the warm median. Queries are counted by wrapping
  `pool.query`.
- Revisions: previous production `0398c8f7`, current main `3d887981`, recovery branch `recovery/r1-260`.

## Results (ms)

| Call | Previous release: cold / warm / queries | Current main: cold / warm / queries | Recovery: cold / warm / queries |
|---|---|---|---|
| focus(me), first tree screen | 141 / 23 / 11 | 24,713 / 24,265 / 15 | 202 / 86 / 15 |
| recent | 301 / 298 / 5 | 24,476 / 24,601 / 7 | 79 / 79 / 7 |
| search «محمد» | 12 / 8 / 4 | 24,151 / 24,275 / 7 | 85 / 78 / 7 |
| process RSS after the run | 193 MB | 261 MB | 200 MB |

## Root cause and correction

The access-scope filter `inScopeIds` (GAP-R5, D-275/D-286) ran a full graph walk (`kin.connected`) for every candidate
person. It also built an Arabic kinship title path for each candidate. That made the filter quadratic in tree size.
The database was not the bottleneck: query counts rose only from 4–11 to 7–15.

The recovery keeps the same rules and returns the same set:
- one memoized connected component per viewer (`KinshipGraph.componentOf`);
- cheap family checks first;
- path ids without titles, computed only for the few unattached candidates.

`services/api/test/scope-check-equivalence.test.ts` checks the result against the old algorithm, copied verbatim.
It covers 3 seeds × 6 viewers × both options, with included and excluded outcomes.

CPU micro-benchmark (`tools/recovery/bench-scope.mts`, filter only):

| Tree size | Old | New |
|---|---|---|
| 1k | 184–318 ms | 2–4 ms |
| 2k | 830–1,100 ms | 4–5 ms |
| 4k | about 3,400 ms | 6–8 ms |
| 10k | not run (expected to grow quadratically) | 17–24 ms |

## Remaining gap and what was not measured

- focus(me) is still about 60 ms slower than the previous release when warm (86 vs 23 ms). This is the cost of the
  scope checks that the previous release did not have. recent and search are within or below the previous release.
- Not measured:
  - real phone networks and CPU;
  - client rendering on devices;
  - the production database size and hardware.
  These need a staging environment or devices. The numbers above are from one desktop machine.

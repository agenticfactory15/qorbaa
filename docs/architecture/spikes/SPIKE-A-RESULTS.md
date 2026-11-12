# Spike A results: kinship computation

| | |
|---|---|
| Date | 2026-11-12 |
| Plan | `docs/architecture/VALIDATION-PLAN.md`, Spike A |
| Code | `spikes/kinship/` (experiment code only), data from `tools/synth-tree` (seed 1448, invented names) |
| Machine | 2 vCPU, 8 GB RAM, PostgreSQL 16 on the same machine (the planned production size) |
| Status | **All criteria pass (A1–A9).** Awaiting the owner's approval to move ADR-0013 to Accepted (D-058). |

## Data

| | 10,000 | 100,000 |
|---|---|---|
| Generations | 10 | 13 |
| Parent edges / spouse edges / milk edges | 16,452 / 2,323 / 50 | 167,706 / 21,409 / 640 |
| Disputed / unconfirmed edges | 91 / 181 | 805 / 1,850 |
| Largest connected family | 9,996 | 99,983 |
| Database size | 11 MB | 45 MB |

Rules used (both strategies): blood ancestry over **confirmed** parent edges; a confirmed milk edge counts as a parent edge for the nursed child and his descendants only; close = common ancestor at total depth ≤ 4, or one in-law hop (spouse, spouse's parent or child, child's spouse, parent's spouse); verified = connected by confirmed edges, kept as a component id recomputed on write. Unconfirmed and disputed edges never count.

## Results (1,000 sampled pairs: half near relatives, half random)

| # | Criterion | Pass | (a) PostgreSQL CTE, 100k | (b) in-process, 100k | Result |
|---|---|---|---|---|---|
| A3 | No stale permissions | 0 | — | 0 stale in 30,000 checks after 10,000 edits (a cache without the graph version: 1,806 stale) | **Pass** |
| A4 | How two people are related | p95 ≤ 50 ms | blood degree p95 1.04 ms, p99 1.97 | all relations (blood + via spouses) p95 0.05 ms | **Pass** |
| A5 | Is V a close / verified relative of O | p95 ≤ 10 ms | close p95 1.47 ms; verified p95 0.4 ms | close p95 0.02 ms | **Pass** |
| A6 | Full audience of a post | p95 ≤ 300 ms | p95 49.04 ms (≈100k ids) | p95 5.33 ms | **Pass** |
| A7 | Consistent after an edge change | ≤ 1 s | write all component ids 563 ms | recompute p95 17.51 ms | **Pass** |
| A8 | Memory and storage | ≤ 1 GB extra, ≤ 2 GB DB | DB 45 MB | model 11.3 MB | **Pass** |
| A9 | Same at 10k | comfortable | close p95 1.55 ms, audience p95 8.42 ms | close p95 0.02 ms | **Pass** |
| — | (a) and (b) agree | 0 mismatches | 0 mismatches at 100k, 0 at 10k | | **Pass** |
| A1 | Reference set, ≥ 200 cases, 100 % | | 202 hand-written pairs, 930 checks (title, degree, close, verified, several relations at once): 100 % | | **Pass** |
| A2 | Mahram table cases | | every row of DATA-MODEL §3.4 for three women (a daughter of the family, her daughter, a wife married in): 100 % | | **Pass** |

**Why the component id is needed:** answering "are they connected at all?" by walking the graph in SQL took up to 238.78 ms at 100k (it visits the whole family). Keeping a component id per person, recomputed in the same transaction as any edge change, makes it 0.4 ms.

## A1 and A2: the reference set

`spikes/kinship/reference/`: an invented family of 48 people (`fixture.mjs`), expected answers written by hand from the rules **before** running the engine (`cases.mjs`), the reference rules (`engine.mjs`) and the runner (`run.mjs`, part of `pnpm test`).

What it covers: paternal and maternal grandparents and great-grandparents; uncles, aunts and great-uncles; full and half siblings on each side; cousins of four kinds; nephews and nieces; a cousin who is also a husband (two relations at once); a mother-in-law who is also an uncle's wife; the father's second wife; the mother's former husband; a divorced husband, his father and his son by another wife; a daughter's husband; a confirmed milk mother, milk father and milk brother; the same milk relations reaching the nursed woman's daughter; an unconfirmed milk mother and her son; a disputed and an unconfirmed parent link.

What running it found and fixed: one wrong hand-written answer (the uncle's wife was also the viewer's mother-in-law, and the engine was right) and one engine bug (the construct form «عمت زوجك» instead of «عمة زوجك»).

**A rule to confirm with the owner:** the approved table returns "needs her confirmation" for the mother's husband (M4) because the app never asks about consummation. In the fixture the mother's former husband has a son with her, which itself establishes consummation. The engine still answers "needs her confirmation"; inferring it from a shared child would be a change to the approved table.

## Recommendation

Use the **simplest strategy (a)**: PostgreSQL recursive queries over confirmed edges, plus a **component id per person** and a **graph version** maintained on every relation or identity-link change. No closure table and no Redis are needed at 100k. The in-process adjacency (b) is 30–50× faster but unnecessary for the targets; keep it as an option for a later in-memory cache, behind the same `packages/kinship` interface.

## Still to do

1. Measure the full relation list in SQL as well (this run measured the blood degree in SQL and the full list in process; both well within limits).
2. Identity-link revert cases (link two records, then undo) once `identity_link` exists in the real schema.
3. The owner's approval, recorded as a decision moving ADR-0013 to Accepted.

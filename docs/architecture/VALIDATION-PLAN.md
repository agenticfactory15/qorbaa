# Validation Plan: proof-of-concept spikes

| | |
|---|---|
| Status | Approved plan (D-058) · 2026-11-12 · **Spike A: all criteria pass, awaiting approval** (`spikes/SPIKE-A-RESULTS.md`) · **Spike B: emulated stage passes, real devices pending** (`spikes/SPIKE-B-RESULTS.md`) · Spike C not started |
| Purpose | Settle the technical choices that are still **Proposed**, with evidence, before building the parts that depend on them |
| Rule | Foundation work starts now, in parallel (last section). The kinship engine and the final tree renderer are **not implemented** until the owner approves the spike results. |

All spikes use **synthetic data** generated to the shape of real family trees (D-057). Real family data never goes into spike code, tests or any AI tool.

## Synthetic data generator (shared by A and B)

`tools/synth-tree` generates families with realistic shape: 8–14 generations, 2–9 children per couple, roughly half female, 3–5 % second marriages, 1–2 % milk relations, 0.5 % disputed links, 1 % unconfirmed links, duplicated names under different parents, and approximate Hijri dates for early generations. Sizes: **10,000** and **100,000** persons (binding); 1,000,000 may be measured for information but is **not** a target (D-058). The generator is seeded so results are reproducible.

## Spike A: kinship engine

**Question:** which computation strategy (ADR-0013) gives correct results, with no stale permissions, fast enough on an economical server?

**Test machine:** the planned production size (e.g. 2 vCPU, 8 GB RAM, PostgreSQL 16 on the same VM).

| # | Criterion | Pass | Fail → |
|---|---|---|---|
| A1 | **Reference set** of hand-verified cases: paternal, maternal, in-law, milk, half-siblings, a person related in two ways, second marriages, disputed and unconfirmed links, cross-family links and their revert | ≥ 200 cases, **100 % correct** (relation list, paths, titles, degree, close/not close) | Fix the rules; no strategy is chosen until 100 % |
| A2 | **Mahram table** (after the owner's approval) | Every row of `DATA-MODEL.md` §3.4 has ≥ 2 cases incl. divorce and milk; **100 % correct**; unconfirmed facts give `needs_confirmation` | Fix rules |
| A3 | **No stale permissions:** 10,000 random edits (add/remove edge, change status, link/unlink records, block) with a permission check after each | **0** cases where a result from an older graph version is served | Redesign invalidation |
| A4 | Relations between two persons (all paths and titles), 100k persons | p95 ≤ 50 ms, p99 ≤ 150 ms | Try the next strategy |
| A5 | "Is V a verified / close relative of O?" (the hot policy check), 100k | p95 ≤ 10 ms | Next strategy |
| A6 | Full audience list for a post ("all verified relatives of O"), 100k | p95 ≤ 300 ms | Next strategy or precomputed audiences |
| A7 | Recompute after an edge change in a 100k component | ≤ 1 s until consistent | Next strategy |
| A8 | Memory and storage at 100k | API process ≤ 1 GB extra; database ≤ 2 GB incl. indexes | Next strategy |
| A9 | Same measurements at 10k | Comfortably within all limits | — |

**Order:** start with (a) recursive CTEs; if A4–A8 fail, (b) an in-process adjacency cache; then (c) a closure table. **Output:** a results file `docs/architecture/spikes/SPIKE-A-RESULTS.md` (numbers, machine, data seed) and a decision entry moving ADR-0013 to Accepted.

## Spike B: tree rendering

**Question:** can the HTML/SVG renderer (ADR-0016) give a smooth, readable Arabic tree on ordinary phones?

**Devices (real, not emulated):** a low-end Android (≈ 2–3 GB RAM, e.g. a recent Galaxy A0x), a mid-range Android, an iPhone SE (2nd or 3rd generation) or iPhone 11, and a recent iPhone. Chrome on Android, Safari and the home-screen PWA on iPhone.

**Scenario:** a 10k and a 100k synthetic family; the focus person in the middle; 5 generations open; branches expanded to put about **500 nodes** in the layout window; then search for a distant cousin and jump to him.

| # | Criterion | Pass (mid-range / low-end) |
|---|---|---|
| B1 | First render of the tree screen after data arrives | ≤ 1.0 s / ≤ 2.0 s |
| B2 | Pan and zoom smoothness (measured frame rate) | ≥ 50 fps / ≥ 30 fps, no visible jank in a screen recording |
| B3 | Expanding a branch (data fetch excluded) | ≤ 300 ms / ≤ 600 ms |
| B4 | Search result → centred and highlighted | ≤ 500 ms / ≤ 1 s |
| B5 | Memory of the tab | ≤ 150 MB / ≤ 200 MB, no crash in a 10-minute session |
| B6 | Arabic text | Correct shaping and joining, no clipping or overlap at 3 zoom levels; checked by screenshot review |
| B7 | Milk (dotted), in-law and disputed (dotted underline) styles readable | Owner's visual approval |
| B8 | List view parity and accessibility | Same people as the tree window; axe 0 violations; VoiceOver reads names and relations |

**If SVG fails B1–B5 on mid-range devices:** build the Canvas/WebGL (PixiJS) renderer against the same interface and repeat all criteria; B6 must still pass. **Output:** `SPIKE-B-RESULTS.md` with recordings and numbers; a decision on the renderer.

## Spike C: the iPhone PWA journey from WhatsApp

**Question:** can a real relative go from a WhatsApp invitation to a verified, notified user on iPhone, and which login method works there (ADR-0015)?

**Setup:** iPhones on the current iOS and the previous major version; Android for comparison. **Ten testers**, at least **three aged 60+**, none involved in the project. Synthetic family data with their own names inserted only on the test server and deleted afterwards (with their consent).

| # | Step | Pass |
|---|---|---|
| C1 | Open the personal link from WhatsApp (in-app browser) and see the welcome | 10/10 |
| C2 | Father's-name verification and profile completion (with skip) inside the in-app browser | ≥ 9/10 without help |
| C3 | Passkey creation in the in-app browser and in Safari | Record what works; if the in-app browser fails, the flow must offer "open in Safari" clearly |
| C4 | Add to home screen with the in-app guidance | ≥ 6/10 without help; ≥ 2 of the 3 older testers |
| C5 | The installed app is signed in (shared session or the hand-off code) | 10/10 of those who installed |
| C6 | Enable notifications and receive a test push | Delivered within 60 s for ≥ 95 % of 50 sends per device |
| C7 | Tapping a notification opens the right screen, with a permission re-check | 100 % |
| C8 | Quiet hours respected; nothing personal visible on the lock screen | 100 % |
| C9 | Recovery: new phone or cleared Safari data, back into the account | Works by passkey or by the phone fallback; time recorded |

**Output:** `SPIKE-C-RESULTS.md` (observations, failures, screenshots), the chosen login method, and any change to the onboarding copy.

## Results and decisions

For each spike: record the result file, then add a decision entry (`DECISIONS.md`) that moves the related ADR from Proposed to Accepted or picks the fallback. Nothing that depends on a spike is built before that entry exists.

## Work that can start now (does not depend on the spikes)

| Area | Work |
|---|---|
| Repository | pnpm monorepo, TypeScript strict, lint, CI, Playwright and axe in CI, conventional PR template |
| PWA shell | React + Vite, RTL, design tokens from `UX-SPEC.md` §3, fonts, manifest, service worker, offline shell, Umm al-Qura date helpers with the pinned tests |
| Identity | Accounts, sessions, devices, personal invitation links and the welcome screens (§8.1 up to the father's-name check against a stub), E.164 phone input |
| Policy | The `policy` module skeleton, the privacy settings and block tables, and the **policy test matrix** harness (kinship answers stubbed) |
| Data model | Migrations for persons, records, identity links, relations, events, groups, change sets (the engine's computations wait for Spike A) |
| Inbox | Inbox items, the inbox screen, Web Push subscription plumbing (needed by Spike C anyway) |
| Admin | Admin app shell, roles table, audit log |
| Operations | KSA VM, Docker Compose, baseline monitoring, backups and the first restore test (`AGENT-OPS.md`, `BACKUP-AND-RESTORE.md`) |
| Import | Read and profile the old app's export when it arrives; build the staging mapping and the quality report |
| Synthetic data | `tools/synth-tree` (needed by A and B) |


## MVP v3.0 additional validation gates (2026-11-12)

Keep spikes A (kinship), B (tree rendering) and C (iPhone PWA) and their pass/fail criteria. Add v3 test fixtures before implementation: maternal, marriage, divorce, milk and multiple-path kinship; claim of existing person without independent-tree merge; family moderator cannot silently override sensitive lineage confirmation; WhatsApp share audience and unconfirmed lineage-card exclusion; private relationship notes; consent and withdrawal for aid cases; donor anonymity from beneficiary but authorized compliance access; external licensed fund only; treasurer audit and mandatory legal controls; text occasion without RSVP/calendar; Google account recovery; notification privacy and Web Push. Record legal sign-off as a hard gate for live fund contributions and handling of unregistered persons. These supplement, not replace, the existing spikes.


### MVP v3.0 amendment: GEDCOM import (D-077)

Add automated acceptance fixtures for GEDCOM .ged import: multiple generations, Arabic/Unicode names, maternal ancestry, family/spouse links, missing references, duplicate candidates, malformed input, unsupported tags, privacy, partial-failure rollback and idempotency/re-import behavior. No GEDCOM export acceptance requirement in MVP.

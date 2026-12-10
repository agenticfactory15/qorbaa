# WP0-access Stage 1: `component_id` Inventory & Staged Rollout (`D-275`, `C0`, `U-5(c)`)

- **Date:** 2026-12-11
- **Baseline:** `origin/main` (`53e21ed`)
- **Inventory Result:** `228` occurrences of `component_id`, `componentOf`, and `.connected(` across `36` files under `services/api/src/` (confirming `FAMILY-APPS-CONTRACTS.md` §C0).

## Stage 1 Delivered Here
- Central `AccessService` (`services/api/src/access/access.service.ts`) implementing all `C0.2` predicates (`kinship`, `inScope`, `seePerson`, `lineageMember`, `familyService`, `adminOf`, `appEligible`) plus SQL helpers (`IN_LINEAGE_FAMILY_SQL`, `SAME_LINEAGE_FAMILY_SQL`).
- Additive `067_wp0_access_family_id.sql` adding nullable `family_id uuid references kin_group(id)` + indexes on `post`, `gathering`, `direct_help`, and `timeline_share`, backfilled deterministically from active lineage memberships without mutating `person.component_id` or `relation` rows.
- `#223` synthetic cross-family matrix tests (`services/api/test/wp0-access-matrix.test.ts`).

## Tagged Site Inventory by Target Predicate (`U-5(c)` Staging Roadmap)

| Stage | Target Files (Occurrences) | Primary C0.2 Predicates | Notes |
|---|---|---|---|
| **Stage 2 — Family Services (Class C)** | `feed/feed.service.ts` (7), `gatherings/gatherings.service.ts` (10), `ihsan/direct-help.service.ts` (4), `ihsan/ihsan.service.ts` (6), `timeline/timeline.service.ts` (7), `games/games.service.ts` (6), `messages/messages.service.ts` (14) | `familyService`, `lineageMember`, `inScope` | Filter by `family_id` / `lineageMember`; non-lineage `inScope` relatives receive `close` / `mahrams_women` authored items only (`FB-AC01`). |
| **Stage 3 — Admin, Governance, Imports & Moderation (Class D)** | `moderation/moderation.service.ts` (32), `moderation/edit-restriction.ts` (2), `persons/admin-scope.ts` (3), `ihsan/treasurer.service.ts` (7), `imports/imports.service.ts` (9), `imports/founding.ts` (4), `imports/write.ts` (3), `imports/prune.ts` (2), `imports/duplicates.ts` (1) | `adminOf`, `lineageMember` | Replace `component_id` scope checks in moderation, edit restrictions, and import anchor matching (`imports.service:316`). |
| **Stage 4 — Person Visibility & Lists (Class A)** | `policy/policy.service.ts` (2), `policy/presence.ts` (2), `policy/privacy.controller.ts` (2), `tree/tree.service.ts` (10), `tree/tree-data.service.ts` (2), `relatives/pages.service.ts` (10), `relatives/history.service.ts` (4), `relatives/city.service.ts` (2), `changes/family-log.service.ts` (3), `changes/changes.service.ts` (2), `catalog/catalog.service.ts` (2), `profile/profile.service.ts` (1) | `seePerson`, `inScope`, `lineageMember` | Replace opening `kin.connected()` line in `policy.allowed` / `seePerson`; also address `U-5(b)` (`hiddenFrom` across families). |
| **Stage 5 — Kinship Internal, Joins & Residual Cleanup** | `kinship/kinship.service.ts` (9, keeps geometry), `kinship/graph.ts` (8, keeps geometry), `persons/relatives.service.ts` (12), `persons/limited-relatives.ts` (11), `persons/cross-family-join.ts` (3), `persons/relative-match.ts` (2), `persons/invite-send.service.ts` (1), `join/join.service.ts` (23) | `kinship` (non-auth), `inScope`, `lineageMember`, `appEligible` | Leave pure kinship geometry in `kinship/*`; add lint rule banning raw `component_id =` access outside `kinship/`. |

## Open Items Requiring Owner Confirmation (`U-5(c)`)
- Confirm exact stage rollout sequence (Stages 2 → 3 → 4 → 5) and whether additional service tables (e.g. `family_event`, `need_request`) should also receive `family_id` columns prior to Stage 2 migration.

# WP0-access Complete Migration & GAP-R5 Closure (`D-275`, `C0`, `U-5(c)`)

- **Updated:** 2026-12-11
- **Baseline:** `origin/main` (`53e21ed`) -> Integrated R1 (`integration/family-apps-r1`)
- **Stage 1 Inventory (`#250`):** `228` occurrences of `component_id`, `componentOf`, and `.connected(` across `36` files under `services/api/src/` (`FAMILY-APPS-CONTRACTS.md` §C0).

## Stages 1–5 & E3 Consolidation Delivered (`U-5` Owner Decision)
- **Central `AccessService` (`services/api/src/access/access.service.ts`)**: owns `C0.2` predicates (`kinship`, `inScope`, `seePerson`, `lineageMember`, `familyService`, `adminOf`, `appEligible`, `appEligibleAccountsForGroup`), lineage helpers (`activeLineageFamilyId`, `activeLineageFamilyIds`, `inLineageGroup`, `kinNodes`), and SQL fragments (`IN_LINEAGE_FAMILY_SQL`, `SAME_LINEAGE_FAMILY_SQL`, `ATTACHED_FAMILY_PERSONS_SQL`).
- **E3 Single Source of Truth**: `FamilyAppsService.eligibility()` and `announce()` delegate directly to `AccessService.appEligible()` / `appEligibleAccountsForGroup()` (duplicate recursive CTE removed from `family-apps.service.ts`).
- **Schema & Safe Deterministic Backfills**:
  - `067_wp0_access_family_id.sql`: nullable `family_id` on `post`, `gathering`, `direct_help`, `timeline_share` with unambiguous single-active-lineage backfill.
  - `072_wp0_access_remaining_family_id.sql`: nullable `family_id` + unambiguous active-lineage backfill on `need_request` and `content_report`, plus dropping legacy `NOT NULL` on `gathering.component_id`. Zero mutations to `person.component_id` or `relation` rows.
- **`U-5(a)` Protected Identity**: `relatives.service.ts` (`add` `same_name` and `addOptions`), `add-flow.service.ts`, and `apps/web/src/tree/TreeActions.tsx` suppress hidden living women (`hiddenFrom` / `!createdBy`) so `same_name`, `personId`, and hidden counts never leak protected records.
- **`U-5(b)` Cross-Family Privacy**: `presence.ts` (`seesWoman`, `hiddenFrom`) treats unrelated/disconnected women (`!kin.has(id)` or `!kin.connected(...)`) as hidden even under `'verified'` or female viewer while preserving bridged cross-family `inScope` / `seePerson` access.

## Final Module Status (Static Guardrail & Residuals)

| Group | Modules / Files | Remaining `\b(component_id\|componentOf)\b` | Status & Rationale |
|---|---|---|---|
| **Static-Guardrail Protected Directories (Stages 2–4 & E3)** | `feed/`, `messages/`, `gatherings/`, `ihsan/`, `games/`, `timeline/`, `policy/`, `moderation/`, `catalog/`, `changes/`, `relatives/`, `family-apps/` | **`0`** across all 12 directories (enforced automatically by `test/u5-gap-r5-complete.test.ts`) | Migrated to `AccessService`, `family_id`, `group_id`, `IN_LINEAGE_FAMILY_SQL`, `SAME_LINEAGE_FAMILY_SQL`, `ATTACHED_FAMILY_PERSONS_SQL`, and `kinNodes`. |
| **Access Infrastructure** | `access/access.service.ts` (`2` comments only) | `2` (doc comments only) | Central access facade. |
| **Kinship Graph Topology** | `kinship/kinship.service.ts` (`9`), `kinship/graph.ts` (`8`) | `17` | Pure connected-component cache and graph traversal (`componentOf` / `refreshComponents`), never an authorization check. |
| **Graph & Import / Join / Tree Bookkeeping** | `join/join.service.ts` (`25`), `join/claims.ts` (`1`), `imports/{imports.service,write,founding,prune,duplicates}` (`24`), `persons/{relatives.service,limited-relatives,admin-scope,cross-family-join,relative-match,invite-send.service}` (`29`), `tree/{tree.service,tree-data.service}` (`7`) | `95` (code + SQL) | Connected-component assignment on person/import creation, component-level graph rebuilds (`refreshComponents`), duplicate detection inside a component, limited-bridge detection, and `archived_family_membership` archival moved into `persons/admin-scope.ts`. Cross-family matching preserves typed-ancestor explicit linking while `add-flow` suppresses `personId` for limited links. |

## Verification Summary (`integration/family-apps-r1`)
- Automated `#223` + `U-5` acceptance matrix: `services/api/test/u5-gap-r5-complete.test.ts` (`11/11` passed, `0` failed, `0` skipped) and `services/api/test/wp0-access-matrix.test.ts` (`8/8` passed).
- Targeted cross-module regression suite: `23` files (`190` tests) verified with `0` failures and `0` skipped after aligning `wp0-access-matrix.test.ts` (`D-279`) and `cross-family.test.ts` (`FB-AC01` / `U-5(c)`).

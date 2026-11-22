# Anazah round 3: production import and automated historical review

Status: **implementation prepared for D-166; CI/rehearsal pending; no production import or approval executed**.

## Owner authorization and immutable input

On 2026-11-21 the owner clarified that automated assessment and approval concern **historical research records only**. They do not authorize changing current members' ancestry, accounts, permissions, memberships or privacy. Human review of every historical record is not a prerequisite. This authorization does not assert that conflicting narrations are all true.

The original package remains private on Oracle at `/opt/qurba/research-staging/anazah-round3/candidate`. Do not upload it, its exports, member data, database dumps or secrets to GitHub. Do not regenerate or modify its files.

- Original verifier commit: `bc9789aeb847bc218e5d15e63728a2ef8ac3ddf4`.
- Approved `release.json` SHA-256: `045cd85380f891b0947a57272d9ce178440fbd448971f1fd47980cfabab4a3f8`.
- Exactly 31 candidate files; supplementary research with 1,071 entries remains separate.
- 569 active source/context-specific Saudi family records and 571 reported paths. These are not a verified population or 569 proven distinct families.

Original Node verification, isolated import, idempotency and synthetic member protection passed in staging run `20261121T163726Z-527773`. Production preflight below is independent evidence; neither proves a production import.

## Actual production preflight, 2026-11-21 18:16 UTC

Report remains on Oracle at `/opt/qurba/research-staging/anazah-production-preflight-20261121T181640Z-850401/report.json`.

- API and web both run `0621be6f8f067b2cd43674796dad5c672c5a0994`.
- Original verifier passed again; all 31 files verified.
- Production already contains **270 approved historical assertions**. Preserve them and their review decisions.
- Incoming sources: 6; existing sources: 3. Two source primary keys overlap and differ in at least one supplied value. The aggregate report does **not** identify the differing fields or establish source identity.
- Twelve of 160 incoming places overlap exactly, with no differing supplied values.
- All other candidate primary keys are absent. No different-ID collision was found for entity stable keys, unit source/edition/volume/locator/hash, place name/country/qualifier or profile entity/version.
- Queries ran in a read-only transaction. No import, approval, deployment or backup was attempted by this preflight.

The D-108 production importer is intentionally tied to Bani Khalid's digest, zero preexisting approvals and its original whole-table counts. **Do not reuse it, weaken it, or apply D-111 to this package.** Use a separate importer with cohort-specific accounting and explicit coexistence rules.

## Blocker 1: source coexistence

Before inserting, compare the two overlapping source rows on the server and report only source IDs, differing field names and identity-check outcomes. Do not export database records or credentials.

Reuse a source only after establishing the same bibliographic identity, compatible edition information and permissible factual-research processing. Different rights notes, URLs/mirrors, priorities or workflow statuses must not be silently overwritten. Preserve existing source metadata and store original incoming source metadata/provenance in the new cohort's load receipt. A different work, incompatible edition, denied processing or ambiguous identity must stop the import. Any required source-ID mapping must be explicit, recorded and tested, while leaving the original artifact unchanged.

Exact shared place rows may be reused. An unexpected mismatch must stop the transaction. Preserve all unrelated historical rows and decisions. Check the 14 incoming table counts by cohort identities, never by equating global production totals to the new package.

## Blocker 2: cycle-check path explosion before bulk approval

`services/api/migrations/018_lineage_research.sql`, function `lineage_check_graph()`, currently constructs one structural edge per approved assertion and recursively enumerates paths with `UNION ALL` and a path array. Multiple independent narrations of one edge therefore multiply traversal work. No later migration currently replaces this function.

An offline graph analysis of the proposed non-disputed cohort, withholding the unresolved structural path identified in the local assessment, found:

| Metric | Result |
|---|---:|
| Structural assertions | 3,813 |
| Distinct directed edges | 1,108 |
| Maximum parallel assertions of one edge | 301 |
| Rows enumerated by the current recursive walk on that candidate DAG | 4,998,546,748,503,366,829,262 |
| Distinct reachable ordered pairs | 6,916 |

These are **offline algorithmic counts, not an observed production query or timing measurement**. They exclude production's existing assertions. Running the existing check on the bulk-approved graph risks a timeout or resource exhaustion. Do not disable triggers or increase a timeout as a substitute for fixing the algorithm.

Proposed equivalent cycle predicate for a **new migration**, retaining every other integrity check verbatim:

```sql
WITH RECURSIVE edges(s,o) AS (
  SELECT DISTINCT subject_entity_id, object_entity_id
  FROM lineage_assertion
  WHERE status='approved'
    AND predicate IN ('subgroup_of','family_branch_of')
), reach(s,o) AS (
  SELECT s,o FROM edges
  UNION
  SELECT r.s,e.o FROM reach r JOIN edges e ON e.s=r.o
)
SELECT 1 FROM reach WHERE s=o;
```

Deduplication of edges alone is not the full fix: distinct reachable pairs with `UNION` avoid enumerating every path through a DAG. A self-reachable node still identifies a cycle. Preserve rejection of self-loops and multi-node cycles, deferred validation, advisory locking, evidence/source/page/run checks, paragraph citations, place provenance and publication safeguards. Never edit an applied migration or change data to avoid the check.

Local proof: three synthetic SQLite recursive-query tests passed (parallel narrations of a six-edge chain, two-node cycle, self-loop). The chain has 50 narrations per edge: the old algorithm would enumerate over ten billion rows; the proposed query returns 21 reachable pairs. This demonstrates semantics on synthetic fixtures; **PostgreSQL regression/performance tests and migration testing are still required**. The private reproduction script is `/opt/qurba/research-staging/anazah-review/graph-check-proof.py`.

## Import and review requirements after implementation

1. A dedicated reviewed PR must implement source coexistence, cohort import and automated historical review; keep the ordinary loopback `_test` importer closed to production.
2. Run the original verifier from its pinned commit, binding its success to the unchanged package and a fresh private receipt.
3. Take a local `pg_dump -Fc`, verify `pg_restore --list`, restore into an isolated local database and compare consistent-snapshot checks. Back up NOTES_KEY locally with root-private permissions and create the true verification receipt. Local Saudi storage is sufficient per owner authorization.
4. Rehearse the new importer and automated review on that isolated restore before any production writes. Include existing historical approvals, shared sources/places and protected application data in the regression checks. No real member records, backups or logs may be sent to AI tools or CI.
5. Record automated review identity, reason and policy version. Approval means an attributed historical narration suitable for the catalog, not verified ancestry of a current member. Do not manufacture `human_checked_at`, resolve a conflict merely to meet a target count, or approve unsupported assertions.
6. Local assessment is in `/opt/qurba/research-staging/anazah-review/ASSESSMENT_AR.md` and `claim-assessments.json`. Keep conditional identity checks and unresolved paths on hold; keep superseded readings excluded and contradictions available. The existence of supporting metadata alone is not proof that every primary page image was checked.
7. Dry-run and then commit only after the isolated rehearsal and all guards pass. Keep before/after fingerprints for person, person_name, relation, membership, privacy_setting, kin_group, kin_graph and account, and all existing historical decisions. Do not create member catalog links or publishable entities.
8. Check existing catalog behavior and public registration suggestions under D-161 explicitly: approved structural paths can affect tribe suggestions even while entity visibility is internal. Report this effect; do not treat `internal` as proof of no public exposure.
9. Verify tribes, Anazah, families, source-attributed profiles, paths and citations in an authorized test member browser. The original package has **no standalone Anazah tribe overview**; any generated overview must be clearly derived from cited historical claims, never invented.

## Required completion evidence

- Actual application, verifier and loader commits; immutable package fingerprint.
- Verified backup/restore receipt and NOTES_KEY preservation without key values.
- Dry-run and commit outputs, all 14 cohort counts, approval/dispute/hold counts, unsupported count zero and publishable count zero.
- Protected member data and existing historical decisions unchanged.
- Actual screenshots and browser test outcomes; any missing test stated explicitly.

Current status: verification/staging/preflight **done**; source identity resolution, scalable PostgreSQL cycle validation, dedicated importer/review implementation, production backup/restore, production import/approval and final UI checks **not done**.


## Implementation prepared after owner instruction

`047_lineage_cycle_reachability.sql` replaces only the cycle predicate in the existing integrity function. `anazah-production.mjs` is a dedicated two-phase importer/reviewer, pinned to the immutable Anazah digest. Neither D-108 nor D-111 is changed.

The CLI requires `--production --owner-approval D-166 --phase import|review --release <candidate> --sha256 <approved-sha> --backup-receipt <root-private-file> --verification-receipt <root-private-file>`, with `--commit` only after each successful dry-run. It checks the exact production database, fresh receipts, completed original verification, migration 047, compatible shared-source identity, all 14 cohort counts, member/catalog-link fingerprints and unrelated historical rows. Unknown work/edition identities stop without overwriting.

The automated policy keeps the 24 originally disputed claims disputed, withholds the six structural claims of the unresolved scoped path, and permits supported non-disputed historical claims to be approved as source-attributed narrations. It never sets a human-check timestamp or an entity publication/verification approval. Existing member review decisions are preserved. Original source summaries are appended with their own approved evidence rather than editing profile history.

Tests added: source compatibility refusal/preservation, immutable projection, dispute/hold policy, unchanged non-cycle integrity function, and a real PostgreSQL rehearsal with 150 synthetic families sharing a six-edge chain. That rehearsal covers prior approved rows/shared metadata, dry-runs, commits, repetition, changed-row rejection and actual cycle rejection. CI results must be recorded before production use.


## Hardened-container input permissions

The private original package is owned by the staging user with mode 0600. UID 0 inside a container with all capabilities dropped cannot bypass another UID's file permissions. Preserve both the original package and the container's dropped-capability policy. The host runner now copies only the 31 authenticated original files to its own root-private run directory, verifies every byte against the immutable manifest, and mounts that copy read-only. It rejects symlinks and traversal, keeps the original bytes/ownership/modes unchanged, and probes readability under the same hardened-container flags before proceeding.

The loader emits only allowlisted filesystem/connection/PostgreSQL error codes together with its static safe messages; raw exception text, details and records remain withheld. This permits distinguishing input permission failures from database failures without publishing private data.

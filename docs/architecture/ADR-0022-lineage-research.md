# ADR-0022 — Isolated historical lineage research graph

Date: 2026-11-13. Status: implemented for review, internal research only.
Authority: owner brief and CODEX_SPEC in PR #25 plus the owner's task instruction.
Related: D-017, D-018, D-042, D-045, D-056, D-057; FR-020/021/023 internal provenance.

Inventory: migrations 001–016; `relatives/pages.service.ts` uses kin_group,
membership, knowledge_page/revision for lineage cards and member family pages;
join/invites/imports/moderation/fund also depend on kin_group. Replacing it would
risk live member data, despite the reference tribe catalog not being populated.

Decision: migration 017 adds the historical research graph without changing
existing tables or services. All contract names are retained verbatim:
reference_source, reference_source_unit, lineage_entity, lineage_name,
lineage_assertion, lineage_evidence, lineage_place, lineage_entity_place,
lineage_ingest_run, lineage_review_event, lineage_entity_match_candidate,
lineage_catalog_link, lineage_profile_revision. Additional paragraph/citation
junctions enforce per-paragraph provenance; lineage_assertion_conflict records
competing objects; lineage_change_event preserves before/after snapshots.

Relationships are independent claims, including alliances. There is no mandatory
parent chain, no membership side effect, and no import into person/relation.
Research graph/catalog links are inert metadata. No API endpoint or frontend
change exposes this schema. This is not a new user-facing MVP scope commitment.

Approvals require reviewer/reason/time and supporting evidence from a
processed, paginated unit with permission or documented factual-research basis and completed run. S05/S06 cannot prove
lineage. Deferred DB checks prevent evidence removal/loss of the processing basis
beneath approved assertions, reject approved cycles, and validate profile citations.
Global transaction advisory locking serializes graph integrity changes. Audit and
profile revisions are append-only. Corrections create new revisions; withdrawal
preserves evidence. Rollback with reviewed dependent profiles/catalog links is
blocked rather than erasing another decision.

Names normalize only for search. Stable keys include source/edition/name/locality;
name matches propose review candidates, never entity merges. Counts therefore
report candidate records and unresolved duplicate counts, not a certified unique
population. Approval cannot be inferred from extraction accuracy or shared names.

Local test databases only: import/rollback/bootstrap reject remote hosts and DB
names without `_test`. Defaults are dry-run, not commit. No production migration
or rollout is authorized. To back out before deployment, do not apply 017; to
undo a trial import, rollback its transaction or withdraw the batch. Do not drop
the research schema as a way to roll back data: snapshots and provenance matter.
An eventual production rollout requires a verified backup and restore plan plus
the owner's final approval, separately from this PR.

Limitations: parser suggestions are not a reviewed corpus; exact edition/volume
must still be checked for several mirrors. The source ledger explicitly retains
unknown rights, blocked pages and incomplete enumeration. Factual-research mode,
authorized later by the owner, accepts original structured facts but never claims
the owner has granted a publisher's licence. All real-data statuses remain internal and unapproved. Human-check timestamps are optional and never impersonated by agents.

## Compatibility with main after PR #27

The draft research decision originally used D-097 and the draft research migration
used 017. Main independently allocated D-097–D-104 and migration
017_family_fund_and_presence.sql before the research draft was merged. The main
records take precedence. The provisional research decision is preserved here:

| D-097 | 2026-11-13 | **Historical Saudi lineage research** is authorized as an independent internal catalog (PR #25): start with Bani Tamim, Bani Khalid, Otaibah and Shammar; preserve source-specific claims, conflicts, locations and checkpoints. The later owner instruction authorizes continuing factual research without pausing on terms/licence review; this does not establish a publisher licence. No automatic member lineage, person, membership, privacy or kinship changes; no production write, publication or main merge without final approval. | Owner task and follow-up in this session. | Owner | Active for internal research; user-facing release remains gated |

Research will use D-105 and migration 018. This is reconciliation of an unmerged
draft, not renumbering any deployed migration or existing main decision. Earlier
local research trial DBs must remain isolated; do not apply a second copy of the
same schema to them.

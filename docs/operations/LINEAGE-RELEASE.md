# Saudi lineage engine deployment candidate

Scope: **internal infrastructure**, migration 018 and offline research tooling.
This release does not publish a genealogy catalog or load historical records into
production. The staged research corpus remains unapproved and isolated. D-105 and
the owner's original instruction require final approval for merging, production
migrations/imports and publication. Preparing this candidate grants none of them.

## What is prepared

- Additive `018_lineage_research.sql`; no changes to person, relationship,
  membership, privacy or operational family tables. No new HTTP route or UI.
- Existing-database upgrade rehearsal: application runner on populated synthetic
  schema 017, apply 018 exactly once, readiness count 18, repeat as a no-op,
  import twice and withdraw a run, compare every preexisting application table.
- Offline `release.mjs prepare/verify`: clean historical checkout, pinned code
  commit and runtime hashes, ordered migration names/hashes, row counts and file
  checksums. The expected release SHA must be supplied independently. Only
  internal entities are accepted. `public_catalog_ready` remains false.
- Deployment-container CI with the actual Oracle check Dockerfile and check-all
  entrypoint, no `.git`/`data` directory, Python source adapters, and the Docker
  internal `db/qorbaa_ci_test` endpoint. It uses synthetic data and no production
  secrets. A narrow explicit test exception permits only that endpoint in test
  mode; arbitrary remote/production targets remain rejected.

The package contains structured research state/exports only. Do not restore the
old full trial-database dump over an application database. Do not combine the old
28 Khalid candidate IDs with their corrected replacement cohort as new families.

## Offline preparation and staging

Use the exact candidate checkout and the private state outside Git:

```sh
node tools/lineage-research/release.mjs prepare \
  --state /private/khalid-round2/state.json --output /private/new-release
node tools/lineage-research/release.mjs verify \
  --release /private/new-release --sha256 RECORDED_RELEASE_SHA256
```

Preparation never contacts a database. Keep the manifest digest in the reviewed
release record, separately from the archive. Historical preparation rejects a dirty
checkout. Runtime verification also works without Git only when runtime code and
migration hashes match the pinned artifact. Synthetic test packages may have no
Git commit; they must not be confused with a historical deployment dataset.

For local staging, use a loopback database ending `_test`; never copy production
persons into this workspace. On an empty disposable database, bootstrap is allowed;
on a populated application database use the application migration runner instead.
After 018, use the current dry-run/import/rollback commands in the research README.
Do not remove their test-database guard to make a production import work.

## Approved rollout sequence — do not execute before final owner approval

1. Review PR #28, its exact head SHA, both foundation jobs and private artifact
   hash. Approve the **internal schema/tooling release** explicitly. Public
   genealogy publication and production data import are excluded.
2. Merge through GitHub after approval; record the resulting **main** SHA. The
   deployed image must match this main SHA, not a moving branch name.
3. **Refresh the approved deployment kit on Oracle** because this PR adds Python
   to its check image. The owner/operations maintainer fetches the approved source
   and runs the existing installer from that checkout:

       sudo python3 /opt/qurba/source/ops/oracle/server/install.py

   This replaces the root-owned versioned deployment runtime using its normal
   reviewed installer. Do not upload a replacement script through the constrained
   SSH interface or bypass the forced command. No Actions secret rotation is
   required by this change. See GITHUB-ACTIONS-DEPLOY.md for the setup contract.
4. Run **Deploy Qorbaa**, branch **main**, operation **deploy**. The approved host
   pipeline must finish its preflight before live changes: backup, restore into
   isolated KSA-hosted staging, migration count checks, full container tests,
   previous-image compatibility and synthetic founding/browser checks. Never move
   a production backup or raw log into this chat or a GitHub artifact.
5. Verify sanitized host result, exact deployed commit, `/healthz`, `/readyz`
   migration count **18**, anonymous privacy smoke tests and unchanged public
   behavior. Migration count must match the exact repository set; do not override
   readiness to force a mismatched release through.
6. Keep historical research outside the public catalog. No automatic kin_group
   link, person lineage change, membership grant or import runs in this workflow.

Target ARM64 builds and current production backup/restore are deliberately performed
by the approved KSA-hosted preflight, not claimed from an x86 workspace rehearsal.
The current production database version and health have not been inspected here.
If preflight fails, stop before live migration; preserve the last rollback target.

## Rollback

- Before live migration: abort; existing service and rollback target remain.
- After the additive migration: roll back **images/code**, retaining schema 018,
  provenance and data. Never drop research tables, delete a volume, edit the
  migration ledger or restore an old dump as an automatic rollback.
- The constrained workflow's **rollback** operation restores recorded prior images;
  verify existing application behavior against the retained additive schema.
- A future separately approved data import must have its own backup/restore receipt,
  pinned artifact and reviewed execution path. Withdrawal is by ingest-run ID,
  with actor/reason and dependency checks. No production-import bypass is included
  in this release.
- Restoring over production is an owner-only recovery decision after preserving
  the current state (BACKUP-AND-RESTORE.md / AGENT-OPS.md).

## Publication remains a separate release

Record-specific source verification, homonym resolution, narration/conflict review,
server-side publication filtering and an approved public API/UI are not supplied
by deploying this schema. The current application has no research publication
endpoint. A successful deployment must not be represented as certification of the
104 Khalid source records or their ancestry.

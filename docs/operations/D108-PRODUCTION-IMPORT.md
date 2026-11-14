# D-108 — narrow production import and server Codex handoff

Authority: CODEX-LINEAGE-LOAD-2026-11-14.md, D-108 and the owner's local-backup amendment D-110.
Only manifest SHA-256 `882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b`
is accepted. Existing test-only CLI protections remain unchanged. No member tree,
link, role, membership or privacy change is authorized by this importer.

## Package verification and review projection

The approved package was generated at commit `2efecf65b4412595d3125aee17c1261c1d6c232a`.
Run its original verifier from a detached checkout at that commit, not from a newer
application checkout. Do not relax release.mjs's commit/runtime checks:

```sh
git worktree add --detach /private/lineage-verifier 2efecf65b4412595d3125aee17c1261c1d6c232a
node /private/lineage-verifier/tools/lineage-research/release.mjs verify \
  --release /private/d108/candidate \
  --sha256 882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b
```

The new production entrypoint independently verifies that same fixed manifest,
every file checksum and exported row, and its original commit. It accepts no
replacement dataset, regardless of the deployment commit's later history.

The immutable artifact is not edited. D-108's deterministic import projection:

- Converts the original eight disputed assertions to needs_review, together with
  all other loaded claims; no claim is approved. Their prior statuses remain in
  each ingest run's `detail.d108_load.original_assertion_statuses` and the original
  artifact. Existing Arabic summaries still state the competing/uncertain narration.
- Marks supporting, paginated transcriptions processed after checking their factual
  research source and completed claim run. Keeps prior unit states/reasons in the
  run's load metadata. Blocked/pending evidence is refused. Processing means the
  transcription was handled, **not** genealogical verification or human review.
- Leaves every entity internal and unapproved. Clears all excerpts because this
  cohort has no established quotation licence. No human_checked_at is manufactured.
- Keeps identities, edges, sources, locators and row counts unchanged. The owner
  report source U01 stays explicitly an owner conversation with its existing digital
  document locator, not a fabricated printed book/page. It is not recited as a
  bibliographic finding. The comparison household in the approved package stays
  separate; no Tamim/Otaibah/Shammar dataset is added.

The importer takes SHARE locks on the five protected application tables for the
short load, and uses the existing graph advisory lock. It compares server-side
counts/fingerprints before and after inside the same transaction. Its only inserts
are the 14 allowlisted research tables; differing existing records, extra rows,
approvals, unsupported claims or publication cause a full rollback. Repetition of
the identical projection is idempotent. The default is a rolled-back trial;
`--commit` is explicit. Neither test mode nor another database can select this path.

## Server preparation — authenticated operations Codex only

1. Read D-108 and inventory current main/deployed commit. Wait for CI on the import
   PR; merge through the PR, never write directly to main. Do not alter the current
   data artifact or substitute a newly generated manifest.
2. Keep the package private on Oracle, e.g. `/opt/qurba/lineage/d108/candidate`.
   Transfer the owner's private delivery archive through his authenticated channel;
   never commit it or publish a download URL. The directory must contain release.json,
   state.json and export/. No trial-database dump is used for loading.
3. Take `pg_dump -Fc`, verify `pg_restore --list`, and prove restore in isolated
   KSA-hosted staging on the same server is sufficient for this load (D-110). Retain
   the verified local dump and a private local NOTES_KEY backup. No second server
   or off-host copy is required. Do not expose
   keys, the dump, raw logs, member rows or connection strings to chat/GitHub.
4. Only after those actual checks, write a root/private 0600 regular JSON receipt:

       {"database":"qorbaa_pilot","backup_sha256":"<actual dump SHA-256>",
        "verified_at":"<actual current ISO timestamp>","restore_verified":true,
        "notes_key_backup_verified":true}

   These booleans attest completed local restore and local key-backup checks, not defaults.
   `off_host_copy_verified` is not required; do not claim an off-host copy was made. The
   importer rejects missing/false checks or verification older than 24 hours.
5. Refresh the approved kit with the normal installer from reviewed main so its
   versioned snapshot includes `mvp/load-lineage.cjs`. Build/use the approved check
   image from that exact main commit and the kit's Dockerfile. No custom SSH shell
   command is added to the constrained deploy account; the authenticated server
   operator runs the command through the kit/container.

## Exact container command (resolve values on the server; never echo secret contents)

Use the existing Compose database network and its actual db_password secret file.
`CHECK_IMAGE` must be the check image built from the reviewed import commit;
`KIT` the root-owned active kit. `BACKUP_RECEIPT` is the verified receipt above.

```sh
docker --host=unix:///var/run/docker.sock run --rm --network "$APP_NETWORK" \
  --mount "type=bind,src=$KIT/mvp,dst=/checks,readonly" \
  --mount "type=bind,src=$PACKAGE,dst=/release,readonly" \
  --mount "type=bind,src=$DB_PASSWORD_FILE,dst=/run/secrets/db_password,readonly" \
  --mount "type=bind,src=$BACKUP_RECEIPT,dst=/backup-receipt.json,readonly" \
  --entrypoint node "$CHECK_IMAGE" /checks/load-lineage.cjs \
  --production --release /release \
  --sha256 882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b \
  --backup-receipt /backup-receipt.json
```

The trial must report `committed:false`, approved_assertions:0,
unsupported_claims:0, publishable_entities:0 and protected_tables_unchanged:true.
Then repeat that exact command with `--commit`. The wrapper reads the existing
secret inside the container; no secret appears in arguments or output. It connects
only to db/qorbaa_pilot as qorbaa_pilot. Do not bypass target/backup checks if they
fail. Counts must match all 14 manifest tables. Audit/history tables are additional
and must not be deleted to make counts match.

## App check and return report

The owner/authorized verified member opens «القبائل», then بني خالد, captures
screenshots showing «بانتظار المراجعة» and sources. Functional test only: approve
one supported claim with a test reason, then use «ارفض» with «اختبار التحميل».
Agents do not certify genealogy; the import itself never acts as reviewer.
Recheck approved count **zero** after that test. The final test claim is rejected,
not silently returned to pending; its audit trail is preserved. Do not link catalog
entities to a member family or change their permissions during this test.

Return only sanitized output: main/import commit and actual app deployed commit,
manifest digest, importer result, 14 table counts, approved count zero, unchanged
protected counts and the two requested screenshots. Never report an unexecuted
production step as passed. Actual production execution happens on the server;
a successful local rehearsal or a user's ability to open a page is not a load receipt.

Withdrawal is by these package run IDs through rollbackRun, with actor/reason and
dependency checks. Do not remove the ordinary test guard to withdraw production;
use a separately reviewed server operation. Restoring a backup over production
remains an owner-run recovery action after preserving the current state.

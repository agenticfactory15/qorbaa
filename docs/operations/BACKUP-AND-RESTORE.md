# Backup and Restore

## 1. Today: prototype only

The prototype stores **no user data**: every screen keeps its state in memory and resets when reopened. So there is no database to back up. What needs protecting is the prototype's files, and they have three independent copies:

| Copy | Where | Restore |
|---|---|---|
| Git history | This repository (`prototype/project/`) | `git checkout <commit> -- prototype/project/` |
| Design artifact versions | The owner's claude.ai Design project «قُربى – تصور التطبيق». Every publish is a version. Milestones: v19 is the reference before the preservation round, v22 is after QA, v24 is before the joining journeys, v25 adds them, v27 is current. | Ask Claude: "restore version N of the Qurba design" with the artifact link |
| Offline archive | `qurba-v22-backup.zip` sent to the owner (files, SHA-256 sums, tests, Arabic README) | Unzip, then run `sha256sum -c SHA256SUMS`, then republish `project/` |

**Keeping copies equal:** after any publish, read the artifact's files back and compare them byte-for-byte with `prototype/project/`. Then commit.

## 2. Production (when the backend exists)

Starting setup: one economical server inside the Kingdom (D-041, ADR-0014). Backups therefore matter more than usual: the server itself is a single point of failure.

| Item | Policy |
|---|---|
| Database | Continuous WAL archiving plus a daily base backup (e.g. pgBackRest), encrypted, to object storage in a **second location inside the Kingdom**. Target RPO ≤ 5 minutes. 35-day retention. |
| Object storage (photos) | Daily sync to the backup location, 90-day retention of deleted files. |
| Server rebuild | Infrastructure and Compose files in the repository; a written rebuild runbook. Target RTO ≤ 4 hours, proven by the restore drill. |
| Keys | Backup encryption keys are stored apart from the backups and never readable by agents (`AGENT-OPS.md`). |
| Restore drill | Monthly: restore to disposable, isolated PostgreSQL without production networking or application workers, run reconciliation checks, and record the time taken. |
| Before any migration or import | Take an on-demand backup and **verify it by restoring** before the change. Imports are tagged by `import_batch_id` so they can be rolled back. |
| Restoring over production | Only by a human (the owner), after a verified copy of the current state (`AGENT-OPS.md` §4). |
| Data-subject deletion | Delete in the live database immediately (a limited lineage node may remain, D-050). Backups age out within the retention window. Say so in the privacy notice. |
| Incident | Runbook: contain, assess, notify SDAIA within 72 hours where the regulation requires it, notify affected people without undue delay. |
| Before public launch | Assess a managed PostgreSQL with built-in point-in-time recovery (D-041). |

## 3. Qorbaa database backup and recovery

The 03:10 Riyadh timer and the production database role are unchanged in source. On the inspected production host the documented timer and default directory were absent. Treat production backup and restore status as unknown until evidenced in [#177](https://github.com/agenticfactory15/qorbaa/issues/177#issuecomment-7442859975). Deploying the application does not install or execute the backup job.

Before any authorized run, a reviewed, root-owned job must pin the installed producer SHA-256, the verified Qorbaa Compose configuration, a public age recipient, and both independent destinations. The private key stays with the recovery custodian outside OCI. Do not use deployment credentials or grant unrestricted Docker or shell access. For the one-time job, use only a fixed, no-argument host action with expiry and an owner-approved single-use marker. Review the scope of any temporary OCI agent permission and revoke it after the approved operation.

- Configure `QORBAA_OCI_BACKUP` for the dedicated private Qorbaa database bucket using the OCI S3 backend. Configure `QORBAA_OFFSITE` for the confirmed independent SFTP host inside the Kingdom. Verify account, storage independence and retention in the private operations context. Set `QORBAA_BACKUP_SFTP_KNOWN_HOSTS` to the pinned host key file and `QORBAA_BACKUP_RECIPIENT` to the verified public recipient. Keep credentials out of CI, cloud command text, logs and Git.
- The producer checks that pg_restore can read both catalog and archive data before publishing a local dump. It encrypts the archive before transport and reads each remote copy back to verify its SHA-256. A failed integrity check, transfer or receipt makes the unit fail. The script leaves existing dumps in place. Review quotas and authorize retention separately after real recovery is established.
- Check the last-success UTC time, size, digest and copy results. Treat panel receipts as job-reported metadata. The 15 synthetic fault cases on the exact producer do not establish a live backup. The existing monthly helper tests a local file only and does not count as independent recovery evidence.
- Restore the actual encrypted off-Oracle copy on an isolated, disposable PostgreSQL host of the compatible major version. With the custodian's recovery identity available only there, verify the ciphertext digest, decrypt and restore with `pg_restore --exit-on-error`. Keep production networking and app workers disabled. Record redacted aggregate validation, snapshot age and elapsed recovery. Keep the five-minute production RPO and the four-hour service RTO. A daily logical path has a separate interim 24-hour RPO. A previous-image rollback rehearsal is a separate release gate.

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
| Restore drill | Monthly: restore to staging, run reconciliation queries and the policy test matrix, record the time taken. |
| Before any migration or import | Take an on-demand backup and **verify it by restoring** before the change. Imports are tagged by `import_batch_id` so they can be rolled back. |
| Restoring over production | Only by a human (the owner), after a verified copy of the current state (`AGENT-OPS.md` §4). |
| Data-subject deletion | Delete in the live database immediately (a limited lineage node may remain, D-050). Backups age out within the retention window. Say so in the privacy notice. |
| Incident | Runbook: contain, assess, notify SDAIA within 72 hours where the regulation requires it, notify affected people without undue delay. |
| Before public launch | Assess a managed PostgreSQL with built-in point-in-time recovery (D-041). |

## 3. The pilot server today (#81, 2026-11-18)

**What exists in the repository** (`ops/oracle/runtime/backup/`), for the owner to install (D-090):

| File | What it does |
|---|---|
| `qorbaa-backup.sh` + `.service` + `.timer` | Runs daily at 03:10 Riyadh time. It does the following: `pg_dump -Fc`; checks the dump is readable (`pg_restore --list`); keeps 35 days of dumps; copies the dump to a second place when `QORBAA_OFFSITE` is set (an rclone remote inside the Kingdom); records each result in the app. |
| `qorbaa-restore-test.sh` + `.service` + `.timer` | Runs on the first day of each month. It restores the newest dump into a throwaway database (never over production), checks that the tables and people came back, drops the database and records the result. |
| `ops-cli.js record …` (in the API image) | How the jobs record a result. It is never run by hand to fake one. |

The platform admin sees the results under `/admin` → «النسخ الاحتياطية»: the last success, the last failure and a warning. A warning appears when a result is missing, late (more than 26 hours for a backup, more than 35 days for a restore test) or failed. Nothing appears unless a job recorded it. There is no restore button in the app: restoring production stays with the owner (§2).

**Install (owner):**

```sh
sudo install -d /usr/local/lib/qorbaa-backup /etc/qorbaa
sudo install -m 755 ops/oracle/runtime/backup/*.sh /usr/local/lib/qorbaa-backup/
sudo install -m 644 ops/oracle/runtime/backup/*.service ops/oracle/runtime/backup/*.timer /etc/systemd/system/
echo 'QORBAA_OFFSITE=ksa-backup:qorbaa' | sudo tee /etc/qorbaa/backup.env   # after `rclone config` for the second place
sudo systemctl daemon-reload && sudo systemctl enable --now qorbaa-backup.timer qorbaa-restore-test.timer
sudo systemctl start qorbaa-backup.service qorbaa-restore-test.service      # a first run, then check /admin
```

**Not yet proven:** the scripts were checked for syntax only; they have not run yet (no Docker daemon in the development environment). The first real backup, the first offsite copy and the first restore test on the Oracle server are proven only when they appear in «النسخ الاحتياطية» with a success.


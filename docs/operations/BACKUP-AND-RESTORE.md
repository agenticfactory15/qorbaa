# Backup and Restore

## 1. Today: prototype only

The prototype stores **no user data**: every screen keeps its state in memory and resets when reopened. So there is no database to back up. What needs protecting is the prototype's files, and they have three independent copies:

| Copy | Where | Restore |
|---|---|---|
| Git history | This repository (`prototype/project/`) | `git checkout <commit> -- prototype/project/` |
| Design artifact versions | The owner's claude.ai Design project «قُربى – تصور التطبيق». Every publish is a version. Milestones: v19 is the reference before the preservation round, v22 is after QA, v24 is current. | Ask Claude: "restore version N of the Qurba design" with the artifact link |
| Offline archive | `qurba-v22-backup.zip` sent to the owner (files, SHA-256 sums, tests, Arabic README) | Unzip, then run `sha256sum -c SHA256SUMS`, then republish `project/` |

**Keeping copies equal:** after any publish, read the artifact's files back and compare them byte-for-byte with `prototype/project/`. Then commit.

## 2. Production (when the backend exists)

| Item | Policy |
|---|---|
| Database | Automated daily snapshots plus point-in-time recovery (RPO ≤ 5 minutes). 35-day retention. A copy goes to a second in-Kingdom location. |
| Object storage | Versioning on, replication to a second in-Kingdom bucket, 90-day noncurrent retention. |
| Keys | KMS keys are never exported. Backups hold ciphertext for encrypted fields. |
| Restore drill | Monthly: restore to staging, run reconciliation queries and the policy test matrix, and record the time taken (RTO ≤ 4 h). |
| Before any migration or import | Take an on-demand snapshot and **verify it by restoring** before the change. Imports are tagged by `import_batch_id` so they can be rolled back. |
| Data-subject deletion | Delete in the live DB immediately. Backups age out within the retention window. Document this in the privacy notice. |
| Incident | Runbook: contain, assess, notify SDAIA within 72 h where required, notify affected users without undue delay. |

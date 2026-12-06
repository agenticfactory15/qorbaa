# Qorbaa Bounded SRE Control Plane (D-056)

| | |
|---|---|
| Authority | D-056, `docs/operations/AGENT-OPS.md`, `docs/operations/GITHUB-ACTIONS-DEPLOY.md` |
| Scope | Bounded, non-interactive SRE diagnostics and policy-gated routine recovery on Oracle |
| Installation | **Owner-approved only.** Merge PR to `main`, then owner runs `sudo python3 /opt/qurba/source/ops/oracle/server/install.py`. Never installed automatically. |

## 1. Reuse of existing control plane

This extension builds directly on the existing constrained control plane (`ops/oracle/server/control.py`, `install.py`) without duplicating authentication, SSH keys, sudoers rules, or backup/storage scripts:

- Same dedicated account (`qorbaa-deploy`), forced-command SSH (`qorbaa-deploy-ssh`), and exact no-argument sudo rule (`/usr/local/sbin/qorbaa-deploy-control ""`).
- Same single host lock (`/var/lib/qorbaa-deploy/control.lock`) and active-job guard (`/var/lib/qorbaa-deploy/active`) so SRE actions never collide with an active deployment.
- Reuses `storage-status` (`image-maintenance.py`), `ops-cli.js status`, `qorbaa-backup.service`, and `qorbaa-restore-test.service`.
- Does **not** modify `deploy-qorbaa.yml`, `public-release.py`, or `mvp-upgrade.py`.

## 2. Bounded routine SRE operations

All operations are fixed and predefined. No general shell commands, generic `sudo`, arbitrary file paths, or arbitrary service/unit names are accepted.

| Operation | Arguments | Mode | Policy guard / bounds |
|---|---|---|---|
| `deploy-diagnose` | `<job_id\|latest>` | Read-only | Classifies failed deploy/rollback stage and error class; returns scrubbed excerpt only (never raw logs). |
| `job-result` | `<job_id\|latest>` | Read-only | Returns sanitized metadata and scrubbed excerpt for any recorded control-plane job. |
| `service-status` | none | Read-only | Fixed containers (`api`, `web`, `db`), fixed systemd units (`caddy.service`, `qorbaa-storage.timer`, `qorbaa-backup.timer`, `qorbaa-restore-test.timer`), local `/healthz` & `/readyz`, coarse CPU/RAM/disk + `storage-status`. |
| `backup-status` | none | Read-only | Reuses `ops-cli.js status` + `qorbaa-backup.service/.timer` + boolean `offsite_configured` (never exposes `QORBAA_OFFSITE` value) + agent retry budget. |
| `restore-test-status` | none | Read-only | Reuses `ops-cli.js status` + `qorbaa-restore-test.service/.timer`. `production_restore_allowed` is always `false`. |
| `storage-status` | none | Read-only | Existing bounded storage report (`storage-status.json`). |
| `backup-retry` | `<24-hex-id>` | Routine remediation | Allowed only when backup/offsite is `failing`/`late` or service failed; max **1 agent retry** per 24h/failure window; further retries are denied with `escalate_to_owner: true`. |
| `service-restart` | `<api\|web> <24-hex-id>` | Routine remediation | Allow-listed to `api` and `web` only (`db` is rejected). Allowed only when container is crashed/unhealthy; 15-minute cooldown; max **2 agent restarts per 24h**, then denied with `escalate_to_owner: true`. |

## 3. Separation of routine SRE vs owner-approved actions

| Category | Workflow / Channel | Allowed actions |
|---|---|---|
| **Routine SRE (D-056)** | `.github/workflows/oracle-sre-ops.yml` | `deploy-diagnose`, `job-result`, `service-status`, `backup-status`, `restore-test-status`, `storage-status`, `backup-retry` (policy-capped), `service-restart` (`api`/`web` only, policy-capped). |
| **Owner-approved only** | `.github/workflows/deploy-qorbaa.yml` or owner host session | `deploy`, `rollback`, database migrations, `db` restart, restoring a backup over production, changing secrets/roles/policies, deleting data, scaling VM, running `install.py`. |

`oracle-sre-ops.yml` cannot invoke `deploy`, `rollback`, or any owner-gated action.

## 4. GitHub interface for Bdrbot and Codex

Both Bdrbot and Codex invoke the SRE control plane through GitHub Actions (`workflow_dispatch` on `main`) using `gh` CLI (requires `repo` + `workflow` scopes) or the equivalent GitHub REST API endpoints:

### Dispatch an operation

```bash
# Diagnose the latest failed deployment (e.g., isolated-restore)
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=deploy-diagnose -f job_id=latest

# Check services, containers, probes, and host resources
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=service-status

# Check backup & offsite status
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=backup-status

# Check monthly restore test status
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=restore-test-status

# Policy-gated backup retry
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=backup-retry

# Policy-gated restart of unhealthy api or web container
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=service-restart -f service=api
```

### Read the structured result

```bash
# 1. Locate the latest run ID
gh run list -R agenticfactory15/qorbaa --workflow oracle-sre-ops.yml -L 5

# 2. Wait for completion and inspect the scrubbed JSON output
gh run watch <run_id> -R agenticfactory15/qorbaa
gh run view <run_id> -R agenticfactory15/qorbaa --log
```

The workflow prints a deterministic JSON block delimited by:

```text
QORBAA_SRE_RESULT_JSON_START
{ ... }
QORBAA_SRE_RESULT_JSON_END
```

and writes the same structured summary to `GITHUB_STEP_SUMMARY`.

## 5. Scrubbing, secret protection, and audit trail

- **Scrubbing (`ops/oracle/server/scrub.py`)**: Every diagnostic line leaving Oracle is scrubbed to redact secrets/env values (`NOTES_KEY`, `DATABASE_URL`, `POSTHOG_KEY`, `VAPID_*`, `GOOGLE_*`, passwords/tokens/cookies), PEM keys, connection strings, JWTs, emails, phone numbers, IPv4/IPv6 addresses, PostgreSQL role names, SQL `INSERT`/`COPY` rows, Arabic free text, and UUIDs (replaced with stable per-incident pseudonyms).
- **Audit trail**: Every control-plane call (allowed, denied, busy, rejected, succeeded, failed) appends a scrubbed JSONL entry to root-only `/var/lib/qorbaa-deploy/audit.jsonl` (`0600`).
- **Verification**: `ops/oracle/server/test_sre_control_plane.py` feeds synthetic PII/secret canaries through the scrubber and fails CI if any canary survives.

## 6. Acceptance case: `isolated-restore` failure

In deploy run `47681340984` (request `0dd852096c97a247d75093c6`), deployment failed during `isolated-restore` because `pg_restore` encountered a `GRANT` referencing an external PostgreSQL role absent in the isolated container. Previously, `status <id>` returned only `status: "failed", exit_code: 1`, requiring manual owner SSH.

With `deploy-diagnose 0dd852096c97a247d75093c6` (or `deploy-diagnose latest`), agents now receive:

- `stage`: `"isolated-restore"`
- `error_class`: `"pg_restore_missing_role"`
- `exception`: `"CalledProcessError"`
- `application_code_modified`: `false`
- `owner_approval_required`: `false` (fixable via PR)
- `scrubbed_excerpt`: scrubbed `pg_restore` error lines with role names, secrets, and PII redacted
- `raw_logs_withheld`: `true`

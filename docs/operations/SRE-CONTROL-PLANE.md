# Qorbaa Bounded SRE Control Plane (D-056)

| | |
|---|---|
| Authority | D-056, `docs/operations/AGENT-OPS.md`, `docs/operations/GITHUB-ACTIONS-DEPLOY.md` |
| Phase 1 Activation | **Read-only & diagnostic operations only.** `backup-retry` and `service-restart` are **disabled by default on the server** until their prerequisites are verified and explicitly enabled by the owner. |
| Installation | **Owner-approved only.** Single commit-and-SHA-256-pinned, reversible `--control-plane-only` command after PR merge; preserves existing runtime snapshot and any newer Codex runtime fixes untouched. |

## 1. Host-level security separation (Deploy vs Routine SRE)

The separation between owner-approved deployment actions and routine SRE actions is enforced **on the Oracle host itself**, not merely by GitHub workflow files:

| Channel | Host account | SSH key / GitHub secret | Forced command -> Sudo rule -> Control role | Permitted actions |
|---|---|---|---|---|
| **Owner Deploy / Rollback** | `qorbaa-deploy` | `id_ed25519` / `ORACLE_DEPLOY_KEY` | `/usr/local/bin/qorbaa-deploy-ssh` -> `/usr/local/sbin/qorbaa-deploy-control ""` -> `role='deploy'` | `deploy`, `rollback`, `status`, `storage-status` |
| **Routine SRE (D-056)** | `qorbaa-sre` | `sre_id_ed25519` / `ORACLE_SRE_KEY` | `/usr/local/bin/qorbaa-sre-ssh` -> `/usr/local/sbin/qorbaa-sre-control ""` -> `role='sre'` | Phase 1 (active): `deploy-diagnose`, `job-result`, `service-status`, `backup-status`, `restore-test-status`, `storage-status`, `status`. Phase 2 (disabled by default on server): `backup-retry`, `service-restart`. |

- Neither account has `sudo`, `docker`, or `adm` group membership, shell access, SFTP/SCP, or port forwarding.
- `qorbaa-sre` is **physically refused** `deploy` and `rollback` at both the forced-command SSH layer and the root `control-sre` entrypoint (`PermissionError`).
- Both channels share `/var/lib/qorbaa-deploy/control.lock` and active-job guards so SRE actions never collide with an active deployment.
- `deploy-qorbaa.yml`, `public-release.py`, and `mvp-upgrade.py` are untouched.

## 2. Bounded SRE operations and Phase 1 / Phase 2 gates

| Operation | Phase | Mode | Policy guard / bounds |
|---|---|---|---|
| `deploy-diagnose <job_id\|latest>` | **Phase 1 (Active)** | Read-only | Returns **predefined structured fields only** (`stage`, `error_class`, `exception`, `error_signals`, static `summary`, static `remediation_hint`, `evidence_bound`). **No free-form log excerpts.** `LAST-REPORT.json` is consulted ONLY when strictly bound to this job's `run_id`. |
| `job-result <job_id\|latest>` | **Phase 1 (Active)** | Read-only | Returns structured metadata and static summary for any recorded control-plane job (no log excerpts). |
| `service-status` | **Phase 1 (Active)** | Read-only | Fixed containers (`api`, `web`, `db`) with incident-scoped Layer-1 restart count, fixed systemd units (`caddy.service`, `qorbaa-storage.timer`, `qorbaa-backup.timer`, `qorbaa-restore-test.timer`), local `/healthz` & `/readyz`, coarse CPU/RAM/disk, `storage-status`, and `service_restart_enabled` flag. |
| `backup-status` | **Phase 1 (Active)** | Read-only | Reuses `ops-cli.js status`, `qorbaa-backup.service/.timer`, boolean `offsite_configured`, `producer_qualified` + `qualification_failures`, `backup_retry_enabled` flag, and retry policy state. Never exposes env values, remote names, or paths. |
| `restore-test-status` | **Phase 1 (Active)** | Read-only | Reuses `ops-cli.js status` and `qorbaa-restore-test.service/.timer`. `production_restore_allowed` is always `false`. |
| `storage-status` | **Phase 1 (Active)** | Read-only | Existing bounded storage report (`storage-status.json`). |
| `backup-retry <24-hex-id>` | **Phase 2 (Disabled by default)** | Remediation | **Server-side opt-in gate:** denied (`remediation_disabled_by_default`) unless root-owned `/var/lib/qorbaa-deploy/sre-backup-retry.enabled` (`0600`) exists. When enabled: requires owner-pinned SHA-256 manifest (`/var/lib/qorbaa-deploy/approved-backup-producer.json`), exact SHA-256 match of `/usr/local/lib/qorbaa-backup/qorbaa-backup.sh`, `systemctl show qorbaa-backup.service` `ExecStart` match, private `backup.env` (encryption recipient + distinct OCI/offsite remotes + pinned SFTP `known_hosts`), and max **1 agent retry** per 24h/failure window. |
| `service-restart <api\|web> <24-hex-id>` | **Phase 2 (Disabled by default)** | Remediation | **Server-side opt-in gate:** denied (`remediation_disabled_by_default`) unless root-owned `/var/lib/qorbaa-deploy/sre-service-restart.enabled` (`0600`) exists. When enabled: allow-listed to `api`/`web` only (`db` rejected); requires **BOTH** service impairment **AND** >= 2 Layer-1 Docker restart events **in the current 30-minute incident window** (never trusts lifetime `RestartCount` alone); 15m cooldown; max 2 restarts / 24h. |

## 3. Structured output guarantee and mandatory audit trail

- **PII / secret safety by construction:** `deploy-diagnose` and `job-result` never export raw or regex-scrubbed log lines; they emit only allow-listed enums and static summaries. `scrub.py` remains as defense-in-depth for internal audit fields.
- **Mandatory fail-closed audit logging:** Every state-changing action (`deploy`, `rollback`, `backup-retry`, `service-restart`) durably writes and `fsync`s its audit record to root-only `/var/lib/qorbaa-deploy/audit.jsonl` (`0600`) **before** spawning any worker.

## 4. Safe, commit-and-SHA-256-pinned, reversible installation plan (Phase 1)

**Timing coordination:** Coordinate with Bdrbot so no Qorbaa deployment is running or queued before executing Step B. `install.py` also enforces `assert_no_active_operations` and refuses to run if any `qorbaa-release-*.service`, `qorbaa-sre-*.service`, `qorbaa-backup.service`, or `qorbaa-restore-test.service` unit is active.

**Preserving newer Codex runtime fixes:** Use `--control-plane-only` so `/usr/local/lib/qorbaa-deploy/runtime` (including `mvp-upgrade.py`, `compose.yaml`, and any newer Codex fixes such as PR #190) is **never modified or overwritten**.

### Pinned control-plane file SHA-256 checksums (Linux LF)

```text
7e26f28047ece2177c1eecc16cb2305b0daafd4651a0a58dc3ea81e4e6810bf6  control.py
ef50760f7bb740e3ac1ce0a75fe4b916a661c90bb1f226eedcfd5e0081850f01  sre.py
216d87ce135aeb8acfff7dec2bacb434e9dfa083c717abbd948fb2349108842b  scrub.py
60e6b22774a5b18d3f14463e8c0a6eb1479e3407bf99c99aa34bf3e7da82c86c  install.py
```

### Single reversible installation procedure (on Oracle, after PR #191 merge to `main`)

Files are copied into a root-only (`0700`) staging directory **before** verifying SHA-256 checksums and executing `install.py --control-plane-only`, eliminating any verification-to-install TOCTOU race. `--control-plane-only` leaves `qorbaa-deploy` wrappers, `authorized_keys`, `/etc/sudoers.d/qorbaa-deploy`, and `/usr/local/lib/qorbaa-deploy/runtime` completely untouched.

```bash
set -euo pipefail
TARGET_COMMIT="<MERGED_MAIN_COMMIT_SHA>"   # Exact merged commit SHA on origin/main

# 1. Pre-install reversible snapshot (root-only)
TS=$(date -u +%Y%m%dT%H%M%SZ)
SNAP="/opt/qurba/.deploy/control-plane-rollback-$TS"
STAGE="/opt/qurba/.deploy/control-plane-stage-$TS"
sudo install -d -m 700 "$SNAP" "$STAGE"
sudo cp -a /usr/local/lib/qorbaa-deploy/control.py "$SNAP/control.py"
sudo readlink /usr/local/lib/qorbaa-deploy/runtime | sudo tee "$SNAP/runtime.target"

# 2. Fetch and check out the exact approved commit (never a moving branch)
SRC_OWNER=$(stat -c %U /opt/qurba/source)
sudo -u "$SRC_OWNER" git -C /opt/qurba/source fetch origin main
sudo -u "$SRC_OWNER" git -C /opt/qurba/source merge-base --is-ancestor "$TARGET_COMMIT" origin/main
sudo -u "$SRC_OWNER" git -C /opt/qurba/source checkout --detach "$TARGET_COMMIT"

# 3. Stage into root-only directory and verify exact SHA-256 fingerprints BEFORE executing as root
for f in control.py sre.py scrub.py install.py; do
  sudo install -m 600 -o root -g root "/opt/qurba/source/ops/oracle/server/$f" "$STAGE/$f"
done
sudo sh -c 'cd "$1" && sha256sum -c' _ "$STAGE" <<'SUMS'
7e26f28047ece2177c1eecc16cb2305b0daafd4651a0a58dc3ea81e4e6810bf6  control.py
ef50760f7bb740e3ac1ce0a75fe4b916a661c90bb1f226eedcfd5e0081850f01  sre.py
216d87ce135aeb8acfff7dec2bacb434e9dfa083c717abbd948fb2349108842b  scrub.py
60e6b22774a5b18d3f14463e8c0a6eb1479e3407bf99c99aa34bf3e7da82c86c  install.py
SUMS

# 4. Install ONLY the SRE control plane from root-only staging (runtime, qorbaa-deploy & Codex fixes untouched)
sudo python3 "$STAGE/install.py" --control-plane-only
sudo rm -rf "$STAGE"
```

### Register dedicated GitHub secret

In GitHub **Settings -> Secrets and variables -> Actions**:
- Add repository secret **`ORACLE_SRE_KEY`** from `sudo cat /opt/qurba/.deploy/github-actions/sre_id_ed25519` (never paste into chat or logs).
- Leave `ORACLE_DEPLOY_KEY` and `ORACLE_KNOWN_HOSTS` untouched.

### One-step rollback (zero downtime, `qorbaa-deploy` & runtime untouched)

```bash
sudo rm -f /etc/sudoers.d/qorbaa-sre /usr/local/bin/qorbaa-sre-ssh /usr/local/sbin/qorbaa-sre-control
sudo rm -f /var/lib/qorbaa-deploy/sre-ssh/.ssh/authorized_keys
sudo install -m 644 -o root -g root "$SNAP/control.py" /usr/local/lib/qorbaa-deploy/control.py
sudo rm -f /usr/local/lib/qorbaa-deploy/sre.py /usr/local/lib/qorbaa-deploy/scrub.py
```

## 5. Live read-only acceptance test (executed by Bdrbot and Codex via GitHub)

After installation and `ORACLE_SRE_KEY` registration, **Bdrbot** and **Codex** run these read-only operations via `.github/workflows/oracle-sre-ops.yml` (zero host mutation):

```bash
# 1. Service, container, probe, and host resource health (verifies service_restart_enabled: false)
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main -f operation=service-status

# 2. Backup, offsite, and SHA-256 producer qualification status (verifies backup_retry_enabled: false)
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main -f operation=backup-status

# 3. Monthly restore test status (verifies production_restore_allowed: false)
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main -f operation=restore-test-status

# 4. Structured diagnosis of the recent isolated-restore deployment failure
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=deploy-diagnose -f job_id=0dd852096c97a247d75093c6
```

Read results:

```bash
gh run list -R agenticfactory15/qorbaa --workflow oracle-sre-ops.yml -L 5
gh run view <run_id> -R agenticfactory15/qorbaa --log
```

**Pass criteria:**
1. All 4 runs succeed over `qorbaa-sre@84.13.138.215` (`ORACLE_SRE_KEY`).
2. `service-status` returns `service_restart_enabled: false` and structured container/unit/probe/resource metrics with no secrets or env vars.
3. `backup-status` returns `backup_retry_enabled: false` and accurate `producer_qualified` status.
4. `restore-test-status` returns `production_restore_allowed: false`.
5. `deploy-diagnose 0dd852096c97a247d75093c6` returns `stage: "isolated-restore"`, `error_class: "pg_restore_missing_role"`, `raw_logs_withheld: true`, and zero raw log excerpts or personal data.

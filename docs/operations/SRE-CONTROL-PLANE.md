# Qorbaa Bounded SRE Control Plane (D-056)

| | |
|---|---|
| Authority | D-056, `docs/operations/AGENT-OPS.md`, `docs/operations/GITHUB-ACTIONS-DEPLOY.md` |
| Scope | Bounded, non-interactive SRE diagnostics and policy-gated routine recovery on Oracle |
| Installation | **Owner-approved only.** Single reversible install command after PR merge; never installed automatically. |

## 1. Host-level security separation (Deploy vs Routine SRE)

The separation between owner-approved deployment actions and routine SRE actions is enforced **on the Oracle host itself**, not merely by GitHub workflow files:

| Channel | Host account | SSH key / GitHub secret | Forced command -> Sudo rule -> Control role | Permitted actions |
|---|---|---|---|---|
| **Owner Deploy / Rollback** | `qorbaa-deploy` | `id_ed25519` / `ORACLE_DEPLOY_KEY` | `/usr/local/bin/qorbaa-deploy-ssh` -> `/usr/local/sbin/qorbaa-deploy-control ""` -> `role='deploy'` | `deploy`, `rollback`, `status`, `storage-status` |
| **Routine SRE (D-056)** | `qorbaa-sre` | `sre_id_ed25519` / `ORACLE_SRE_KEY` | `/usr/local/bin/qorbaa-sre-ssh` -> `/usr/local/sbin/qorbaa-sre-control ""` -> `role='sre'` | `deploy-diagnose`, `job-result`, `service-status`, `backup-status`, `restore-test-status`, `storage-status`, `status`, `backup-retry`, `service-restart` |

- Neither account has `sudo`, `docker`, or `adm` group membership, shell access, SFTP/SCP, or port forwarding.
- `qorbaa-sre` is **physically refused** `deploy` and `rollback` at both the forced-command SSH layer and the root `control-sre` entrypoint (`PermissionError`).
- Both channels share the same host lock (`/var/lib/qorbaa-deploy/control.lock`) and active-job guard so SRE actions never overlap an active deployment.
- `deploy-qorbaa.yml`, `public-release.py`, and `mvp-upgrade.py` are untouched.

## 2. Bounded routine SRE operations

All operations are fixed and predefined. No general shell commands, generic `sudo`, arbitrary file paths, or arbitrary service/unit names are accepted.

| Operation | Arguments | Mode | Strict policy guard / bounds |
|---|---|---|---|
| `deploy-diagnose` | `<job_id\|latest>` | Read-only | Returns **structured predefined fields only** (`stage`, `error_class`, `exception`, `error_signals`, static `summary`, static `remediation_hint`, `evidence_bound`). **No free-form log excerpts are returned.** `LAST-REPORT.json` is consulted ONLY when strictly bound to this job's `run_id`. |
| `job-result` | `<job_id\|latest>` | Read-only | Returns structured metadata and static summary for any recorded control-plane job (no log excerpts). |
| `service-status` | none | Read-only | Fixed containers (`api`, `web`, `db`), fixed systemd units (`caddy.service`, `qorbaa-storage.timer`, `qorbaa-backup.timer`, `qorbaa-restore-test.timer`), local `/healthz` & `/readyz`, coarse CPU/RAM/disk + `storage-status`. |
| `backup-status` | none | Read-only | Reuses `ops-cli.js status`, `qorbaa-backup.service/.timer`, boolean `offsite_configured`, **`producer_qualified`** + `qualification_failures`, and retry budget. Never exposes env values, remote names, or paths. |
| `restore-test-status` | none | Read-only | Reuses `ops-cli.js status` and `qorbaa-restore-test.service/.timer`. `production_restore_allowed` is always `false`. |
| `storage-status` | none | Read-only | Existing bounded storage report (`storage-status.json`). |
| `backup-retry` | `<24-hex-id>` | Routine remediation | **Qualification gate (fail-closed):** refuses legacy unencrypted `qorbaa-backup.sh`; requires dump verification (`pg_restore --list` + `--file=/dev/null --exit-on-error`), `age --encrypt` before transfer, immutable copy + read-back `sha256sum`, pinned SFTP `known_hosts`, and distinct OCI + offsite remotes. Allowed only when failing/late; max **1 agent retry** per 24h/failure window, then `escalate_to_owner: true`. |
| `service-restart` | `<api\|web> <24-hex-id>` | Routine remediation | Allow-listed to `api` and `web` only (`db` rejected). Strictly requires **BOTH** service impairment **AND** proven Layer-1 automatic recovery failure at least twice (`restart_count >= 2`, per D-056). 15-minute cooldown; max **2 restarts / 24h**, then `escalate_to_owner: true`. |

## 3. Structured output guarantee and mandatory audit trail

- **PII / secret safety by construction:** `deploy-diagnose` and `job-result` never export raw or regex-scrubbed log lines; they emit only allow-listed enums (`ALLOWED_STAGES`, `ALLOWED_ERROR_CLASSES`, `ALLOWED_EXCEPTIONS`, predefined `error_signals`) and static summaries. `scrub.py` remains as defense-in-depth for internal audit fields.
- **Mandatory fail-closed audit logging:** Every state-changing action (`deploy`, `rollback`, `backup-retry`, `service-restart`) must durably write and `fsync` its audit entry to root-only `/var/lib/qorbaa-deploy/audit.jsonl` (`0600`) **before** any worker is spawned. If audit logging fails, the operation aborts without mutating the host.

## 4. Safe, reversible installation plan (Owner, one-time after PR merge)

`install.py` automatically refuses to run if **any** `qorbaa-release-*.service`, `qorbaa-sre-*.service`, `qorbaa-backup.service`, or `qorbaa-restore-test.service` unit is active.

### Step A — Pre-install reversible snapshot (on Oracle, as root/sudo)

```bash
TS=$(date -u +%Y%m%dT%H%M%SZ)
SNAP="/opt/qurba/.deploy/control-plane-rollback-$TS"
sudo install -d -m 700 "$SNAP"
sudo cp -a /usr/local/lib/qorbaa-deploy/control.py "$SNAP/control.py"
sudo readlink /usr/local/lib/qorbaa-deploy/runtime | sudo tee "$SNAP/runtime.target"
```

### Step B — Pull merged `main` and run the single installer command

```bash
sudo -u "$(stat -c %U /opt/qurba/source)" git -C /opt/qurba/source fetch origin main
sudo -u "$(stat -c %U /opt/qurba/source)" git -C /opt/qurba/source checkout --detach origin/main
sudo python3 /opt/qurba/source/ops/oracle/server/install.py
```

The installer:
1. Verifies no deploy, rollback, SRE, backup, or restore-test unit is active.
2. Preserves `qorbaa-deploy` and `/opt/qurba/.deploy/github-actions/id_ed25519` untouched.
3. Creates `qorbaa-sre`, generates `/opt/qurba/.deploy/github-actions/sre_id_ed25519`, installs `/usr/local/bin/qorbaa-sre-ssh`, `/usr/local/sbin/qorbaa-sre-control`, and `/etc/sudoers.d/qorbaa-sre`.
4. Runs loopback SSH self-tests proving `qorbaa-sre` authenticates and rejects `id`, `deploy`, and `rollback`.
5. Never deploys, restarts containers, or reloads Caddy.

### Step C — Register the dedicated GitHub Actions secret

In GitHub **Settings -> Secrets and variables -> Actions**:
- Add repository secret **`ORACLE_SRE_KEY`** from `sudo cat /opt/qurba/.deploy/github-actions/sre_id_ed25519` (never paste into chat or logs).
- Leave `ORACLE_DEPLOY_KEY` and `ORACLE_KNOWN_HOSTS` untouched.

### Rollback procedure (if ever needed)

```bash
# Disable and remove the SRE channel without touching qorbaa-deploy or production containers
sudo rm -f /etc/sudoers.d/qorbaa-sre /usr/local/bin/qorbaa-sre-ssh /usr/local/sbin/qorbaa-sre-control
sudo rm -f /var/lib/qorbaa-deploy/sre-ssh/.ssh/authorized_keys
# Restore previous control.py from the snapshot taken in Step A
sudo install -m 644 -o root -g root "$SNAP/control.py" /usr/local/lib/qorbaa-deploy/control.py
sudo rm -f /usr/local/lib/qorbaa-deploy/sre.py /usr/local/lib/qorbaa-deploy/scrub.py
```

## 5. Live read-only acceptance test (executed by Bdrbot via GitHub)

After Step C, **Bdrbot** runs these 4 read-only operations via `.github/workflows/oracle-sre-ops.yml` (zero host mutation) and verifies each JSON payload between `QORBAA_SRE_RESULT_JSON_START` and `QORBAA_SRE_RESULT_JSON_END`:

```bash
# 1. Service, container, probe, and host resource health
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main -f operation=service-status

# 2. Backup, offsite, and producer qualification status
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main -f operation=backup-status

# 3. Monthly restore test status (read-only)
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main -f operation=restore-test-status

# 4. Structured diagnosis of the recent isolated-restore deployment failure
gh workflow run oracle-sre-ops.yml -R agenticfactory15/qorbaa --ref main \
  -f operation=deploy-diagnose -f job_id=0dd852096c97a247d75093c6
```

Read each result:

```bash
gh run list -R agenticfactory15/qorbaa --workflow oracle-sre-ops.yml -L 5
gh run view <run_id> -R agenticfactory15/qorbaa --log
```

**Pass criteria:**
1. All 4 runs complete with status `success` over `qorbaa-sre@84.13.138.215` (`ORACLE_SRE_KEY`).
2. `service-status` returns structured container/unit/probe/resource metrics with no secrets or env vars.
3. `backup-status` reports `producer_qualified` accurately (and `false` if legacy unencrypted backup script is still installed, proving `backup-retry` will refuse it).
4. `restore-test-status` returns `production_restore_allowed: false`.
5. `deploy-diagnose 0dd852096c97a247d75093c6` returns `stage: "isolated-restore"`, `error_class: "pg_restore_missing_role"`, `raw_logs_withheld: true`, and zero raw log excerpts or personal data.

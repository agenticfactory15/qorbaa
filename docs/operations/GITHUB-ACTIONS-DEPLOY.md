# Deploy Qorbaa: GitHub-hosted Actions -> constrained Oracle SSH

## First setup only

1. Merge the deployment PR into main. workflow_dispatch is available only after the workflow exists on the default branch.
2. On the existing Oracle host run ONCE:

       sudo python3 /opt/qurba/deploy-kit/actions/server/install.py

   These files have already been prepared on this host. Their version-controlled copies are under ops/oracle; for a fresh checkout use `sudo python3 /opt/qurba/source/ops/oracle/server/install.py` after fetching the merged main. Setup never deploys the app or reloads Caddy. It creates only a dedicated account/key, exact sudo entry, root-owned approved runtime and control scripts; runs a local real SSH test, rejects `id`, and prints the public host-key pin.
3. In repository Settings -> Secrets and variables -> Actions:
   - Repository secret **ORACLE_DEPLOY_KEY**: the COMPLETE private key from `/opt/qurba/.deploy/github-actions/id_ed25519`. Read/copy it locally with `sudo cat /opt/qurba/.deploy/github-actions/id_ed25519`. Do not send it to chat or put it in any workflow/log/file in Git. Only the owner performs this initial secret insertion; available GitHub connector tools do not expose Actions secret management.
   - Repository variable **ORACLE_KNOWN_HOSTS**: copy the public one-line host pin printed by setup (also in `.deploy/github-actions/known_hosts`). The runner refuses changed/untrusted host keys. No ssh-keyscan trust-on-first-use.

Then Actions -> **Deploy Qorbaa** -> Run workflow -> branch **main** -> operation **deploy**. No Termius command is required for subsequent releases. Use operation **rollback** for the last recorded image rollback. Automatic deployment is NOT enabled: add a main-only push trigger later after successful manual runs; input fallback is already deploy.

## What gets access

GitHub-hosted ubuntu-24.04 runs OpenSSH only; no self-hosted runner, Docker socket, source checkout, third-party action or GITHUB_TOKEN permission is required on the runner. ARM64 build/tests remain on Oracle using the existing approved public-release.py pipeline.

A separate SSH key authenticates as qorbaa-deploy. Its root-owned authorized_keys uses restrict + a forced command. No shell, SFTP/SCP upload, PTY, TCP/X11/agent forwarding, editable authorized_keys, Docker group or general sudo. The only sudoers permission is a root-owned fixed control command with NO arguments. That command validates a small JSON request: deploy/rollback a SHA and request id, or read its sanitized status. It never evaluates shell input or accepts a path/script/unit name. Only main-history commits may be deployed; downgrading the migration set is rejected.

The controller starts a root-owned transient systemd job that invokes the approved public-release.py snapshot. It is not a self-hosted Actions runner: it has no GitHub job listener, runner registration or workflow execution service. GitHub cannot upload or replace the privileged runtime. Application code continues to be built from the reviewed main commit using Oracle's existing read-only repository Deploy Key; this is separate from the Actions-to-Oracle SSH key.

## Release behavior

Existing approved checks, basic backup/restore verification, additive migrations, ARM64 image update, anonymous homepage + app privacy checks, and failure rollback remain in place. Basic Authentication cannot be reintroduced by the deployment entrypoint. Domain/Cloudflare settings are not changed and no Cloudflare token is requested. Runtime key/secrets remain on Oracle.

Actions passes the exact github.sha. The server fetches main and verifies ancestry before checking out that SHA, so a moving branch cannot silently deploy a different revision. Migration count is derived from contiguous repository SQL files (MVP v3 minimum 16), matching /readyz and healthchecks. Old image IDs and the previous rollback manifest are preserved; a failed preflight does not erase the last completed rollback target. Rollback retains additive schema/data and never deletes volumes or restores Basic Auth.

GitHub concurrency prevents overlapping workflow runs; the controller rejects another active host operation and the deployer retains its own lock against local/manual execution. Request IDs are idempotent. An SSH reconnect cannot start the same release twice. If GitHub disconnects/cancels, the host job continues safely; no SSH hangup interrupts a migration. A GitHub monitoring timeout is not proof the host operation failed: recheck that request's status rather than starting a different operation. An active host job prevents a second deployment.

## Logs and secret handling

Raw deployment/build/test logs are root-only at `/var/lib/qorbaa-deploy/jobs/<request-id>.log` and the pipeline's protected evidence directory. SSH status returns only request/action/SHA/state/timestamps/exit code and optionally deployed commit/migration count. It never exports application logs, DB contents, NOTES_KEY, cookies or credentials. GitHub writes the SSH key to a 0600 temporary file, removes its environment value before child commands, never echoes it and deletes the file when the step exits.

The approved runtime is installed as a root-owned versioned snapshot under `/usr/local/lib/qorbaa-deploy`; normal releases do not execute scripts uploaded by GitHub. If the DevOps implementation itself is revised, review its PR and rerun this same one-time installer to install the new approved snapshot. Ordinary application merges need only Run workflow.

For routine D-056 SRE diagnostics and policy-gated recovery (kept strictly separate from `deploy-qorbaa.yml`), see `docs/operations/SRE-CONTROL-PLANE.md` and `.github/workflows/oracle-sre-ops.yml`.

## Scope and verification limits

Host setup requires initial sudo because it creates a system account/sudoers rule; that grant is not given to GitHub. Actual account/SSH/systemd installation and first Actions connection cannot be exercised from the current restricted Codex session. Local protocol tests cover injection, unauthorized commands/paths, unprivileged rejection, sanitized output and idempotency. Release infrastructure tests and YAML/embedded Python validation also pass. Full app tests run inside the approved deployment, not on this SSH-only runner.

The production site must already be reachable through the existing Oracle SSH port for GitHub-hosted outbound SSH. No SSH daemon/firewall or unrelated service is changed by setup. Setup does not purchase/configure accounts, modify DNS, inject real family data, or create external credentials beyond the requested deployment key stored by the owner in Actions Secrets.

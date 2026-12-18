# Agent-assisted Operations

| | |
|---|---|
| Status | Approved model (D-056) · 2026-11-12 · to be built in phase 0 and tested by failure drills before launch |
| Goal | Run Qurba with as much practical automation as possible, without daily manual administration |
| Final human owner | The product owner (decision-maker and escalation point for now). A **backup technical person** must be named before the wider launch. |

## 1. Principles

1. **The basics never depend on AI.** Monitoring, restarts and backups are ordinary services. If every AI service, subscription or agent is unavailable, the app keeps running, restarting and backing up.
2. **Agents see no personal data.** They receive metrics, health states and **scrubbed** logs only. They have no database credentials and no production secrets (D-056).
3. **Least privilege, allow-listed actions.** An agent can run only the actions in §4. Everything else becomes an issue or a pull request.
4. **Humans approve what is destructive or touches people's data.** §4 lists these.
5. **Everything is recorded.** Every automatic action and every agent action is logged with who (which automation), what, when and the result.
6. **Practise failures.** Drills (§7) prove the response before we rely on it.

## 2. Layers

| Layer | What runs | Depends on AI? |
|---|---|---|
| 1. Baseline automation | Container restart policies; health checks (`/healthz`, `/readyz`, database, queue depth, disk, backup age); an external uptime probe; scheduled backups and backup verification; certificate renewal; OS security updates | **No** |
| 2. Alerting | Rules on the metrics above send alerts to the owner (WhatsApp or email) **and** open an incident record for the operations agent | No |
| 3. Operations agent | Reads the incident, metrics and scrubbed logs; diagnoses; runs allow-listed safe actions; writes a short incident note in Arabic; escalates | Yes |
| 4. Development agent | Turns a diagnosed bug into an issue, a fix with tests and a pull request. Merging follows the normal review gates (`AGENTS.md`) | Yes |
| 5. Human | Approves gated actions, merges risky fixes, decides in data-loss situations | — |

## 3. Data that agents may see

| Allowed | Never |
|---|---|
| Metrics (latency, error rate, CPU, memory, disk, queue depth, backup age) | Any database content, query results or exports |
| Health-check states | Names, phone numbers, cities, photos, posts, notes |
| Logs after scrubbing (§3.1) | Raw logs, request bodies, tokens, cookies, IP addresses |
| Stack traces after scrubbing | Production secrets, keys, connection strings |
| Code, tests, synthetic data | Real family data or real imports (D-057) |

### 3.1 Scrubbing
- Application logs are **structured** and never contain personal fields by design (lint rule on the logger).
- A scrubber runs before anything leaves the server: it removes or hashes phone-number patterns, E.164 strings, emails, tokens, IPs, UUIDs of persons and accounts (replaced by stable per-incident pseudonyms), and Arabic name-like free text.
- **Tested:** a CI test feeds known personal data through the logger and scrubber and fails if anything survives. Includes identifiers that could re-identify people indirectly.
- **Implemented (D-300):** `services/api/src/observability/` (logger, scrubber, request ids, exception filter) and `apps/web/src/frame/error-capture.ts`; tests `services/api/test/observability-*.test.ts` and `apps/web/src/__tests__/ErrorCapture.test.ts`. Account ids are replaced by the account's keyed analytics hash (stable, not per incident, so one person's complaint can be traced across errors, logs and usage events); family ids by a keyed hash. What is sent: `docs/operations/POSTHOG.md` § Errors and logs.

## 4. Permissions

| Action | Automatic (layer 1) | Operations agent | Needs human approval |
|---|---|---|---|
| Restart a crashed container | ✅ | ✅ (if layer 1 failed twice) | — |
| Retry a failed backup | ✅ (once) | ✅ (once more) | Repeated failure → escalate |
| Clear temporary files, rotate logs | ✅ | ✅ | — |
| Pause a runaway worker queue | — | ✅ | — |
| Scale up the VM size | — | Propose | ✅ (cost) |
| Deploy a fix | — | Open a PR | ✅ merge and deploy |
| Roll back to the previous release | — | ✅ if the last deploy caused the failure and the rollback has no migration | Otherwise ✅ |
| Run a database migration | — | — | ✅ |
| Restore a backup over production | — | — | ✅ (owner), after a verified copy of the current state |
| Change access policies, roles or secrets | — | — | ✅ |
| Delete any data | — | — | ✅ |

## 5. Situations and responses

| Situation | System response |
|---|---|
| Server or API down | Layer 1 restarts the service. If it stays down for 5 minutes: alert the owner, the agent diagnoses from metrics and scrubbed logs and posts the cause and next step. |
| Memory or disk climbing | Alert at 80 %; the agent analyses trends and logs and either runs an allowed action (clean temp files, pause a queue) or proposes one. |
| Programming error spike | The agent groups errors, opens an issue with the scrubbed trace, and the development agent prepares a fix with tests as a PR. |
| Backup failed | Immediate alert; one automatic retry, one agent retry; then escalate to the owner. Backup age > 26 h is a high-priority alert. |
| Kinship engine slow | The agent compares query timings with the Spike A baseline, finds the slow query pattern and opens an optimisation task. |
| Data loss or corruption suspected | **Stop all automatic destructive actions**, take a snapshot of the current state, alert the owner, follow the recovery plan in `BACKUP-AND-RESTORE.md`. Only a human restores. |
| Suspected breach | Alert the owner at once; rotate secrets; the breach runbook in `BACKUP-AND-RESTORE.md` §2 (72-hour assessment). |

## 6. Components and indicative costs

| Component | Choice (indicative) | Cost |
|---|---|---|
| Baseline | Docker restart policies, a health-check script, cron or systemd timers | Free |
| Metrics | Node exporter and app metrics on the same VM (e.g. a lightweight Prometheus-compatible collector) | Free, small RAM |
| External uptime probe | A free-tier uptime service or a probe from a second small VM | Free to low |
| Alerts | Email plus a WhatsApp message through the owner's own phone (no WhatsApp Business API) or a free push channel | Free |
| Backups | pgBackRest to KSA object storage | Storage only (small at MVP size) |
| Operations and development agents | A coding agent run on a schedule and on alerts (e.g. from GitHub Actions or scheduled agent sessions), using the owner's existing subscription or pay-per-use API | Measured during the pilot; capped by a monthly budget the owner sets |

The hosting cost scenarios are in `SOLUTION-ARCHITECTURE.md` §6.1.

## 7. Failure drills (before launch, then every quarter)

| Drill | Pass |
|---|---|
| Kill the API container | Back within 2 minutes without anyone acting |
| Fill the disk to 90 % on staging | Alert within 5 minutes; agent cleans or proposes the right action |
| Break the backup job | Alert within 1 hour; escalation after the retries |
| Deploy a release with a deliberate bug on staging | Error spike detected; agent opens an issue and a rollback is proposed or run per §4 |
| Turn off the AI agents | Baseline monitoring, restarts and backups continue; the owner still gets alerts |
| Restore drill | Restore to staging from backups within the RTO; reconciliation queries pass |
| Scrubbing test | No personal data in anything sent to agents |

## 8. Escalation

1. Automatic action (layer 1).
2. Operations agent (diagnosis, allowed actions, incident note in Arabic).
3. **Owner** by WhatsApp and email, with the incident note and the decision needed.
4. **Backup technical person** (to be named before the wider launch) if the owner does not respond within the agreed time for a high-severity incident.

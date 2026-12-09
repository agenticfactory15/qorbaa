# F-01 Decision Document — Agent-First Software Factory Optimization

**Status:** Assessment & proposal only (Refs [#229](https://github.com/agenticfactory15/qorbaa/issues/229), [#219](https://github.com/agenticfactory15/qorbaa/issues/219), [PR #222](https://github.com/agenticfactory15/qorbaa/pull/222)). No CI, branch protection, credential, or test-framework changes are implemented here.  
**Baseline audited:** `main` at `0398c8f7`, PR #222 at `c1c5f7f`, live GitHub repository settings on 2026-12-09.  
**Objective:** Maximize accepted software quality per unit of agent usage, wall-clock time, and maintenance effort in a **100% agent-engineered repository** (owner provides product direction and approvals; no human developers).

---

## 1. Current Harness Audit & Evidence of Overhead

| Artifact | Current size | Role today | Measured overhead / gap |
|---|---|---|---|
| `AGENTS.md` | 118 lines · 11.6 KB | Global rules + commands | Already concise; keep within current budget. |
| `CLAUDE.md` | 15 lines · 1.8 KB | Session startup pointer | **Context leak:** instructs every session to read `docs/HANDOFF.md` upfront. |
| `docs/HANDOFF.md` | 325 lines · 51.7 KB | Rolling historical journal | **High default context cost:** forces ~13k+ tokens of old release history into every session regardless of task. |
| `docs/product/DECISIONS.md` | 321 lines · 158.5 KB | 262 append-only decision rows | Essential audit log, but too large for default loading; retrieve on demand only. |
| `docs/product/SPEC.md` + `FAMILY-BRANDED-APPS.md` | 595 lines · 111.9 KB | Canonical requirements (136 IDs) | Essential intent; load only relevant domain section per task. |
| `docs/quality/REGRESSION-SCENARIOS.md` | 1,160 lines · 229.8 KB | Manual catalogue of 1,010 tests + 41 scenarios | **Severe drift risk:** 1,030 `#L` line-number anchors; any test edit shifts lines and causes diff churn. |
| `docs/quality/REQUIREMENTS-TRACEABILITY.md` | 371 lines · 129.3 KB | Manual RTM + 105 clauses + 76 WL rows | **Duplicated maintenance:** 74 `#L` anchors, hardcoded automated counts, and ~50 WL rows repeating parent `WL-ACxx` lists. |
| `BASELINE-219.md` / `BASELINE-219-REVIEW.md` | 461 lines · 118.5 KB | #219 consolidation & review record | Valuable historical snapshot; should be frozen, not continuously edited. |

**External benchmarks applied:** OpenAI Harness Engineering (short navigable index + mechanical checks), StrongDM Software Factory (independent executable scenarios over prose), Anthropic Long-Running Harnesses (bounded assignments + evaluator/implementer split), and Gloaguen et al. (2026) showing bloated always-loaded instruction files can increase inference cost >20% without improving task success.

---

## 2. Four-Layer Architecture & Artifact Disposition

| Layer | Authoritative source | Disposition of existing Qorbaa artifacts |
|---|---|---|
| **1. Agent instructions** | `AGENTS.md`, `CLAUDE.md` | **Retain & simplify:** Keep `AGENTS.md` concise; remove mandatory full `HANDOFF.md` startup read from `CLAUDE.md` (replace with a ≤30-line "current state" pointer; archive older `HANDOFF.md` history). |
| **2. Active product intent** | `SPEC.md`, `FAMILY-BRANDED-APPS.md`, `FAMILY-GOVERNANCE-152.md`, `GEDCOM-IMPORT.md`, `DECISIONS.md` | **Retain:** Active domain specs remain the source of intent; `DECISIONS.md` stays append-only and retrieved on demand when resolving provenance/ambiguity. Update active spec + decision log together on behavior change. |
| **3. Executable verification** | Automated tests (`149` files), `ops/acceptance/`, manual/device procedures (`SM-*`, `DEV-*`, `MAN-*`), `TESTING.md` | **Retain & strengthen:** Keep `TESTING.md` concise; keep the 41 non-automated/planned scenarios (`SM-*`, `DEV-*`, `MAN-*`, `WL-AC*`) as the only manually authored scenario file; automate test selection via high-risk trigger map. |
| **4. Generated evidence** | Deterministic Node script (reusing existing workspace TS parser) | **Generate / Archive:** **Generate** automated test inventory, counts, and RTM views from one compact mapping + runner output; **Archive** `BASELINE-219.md` and `BASELINE-219-REVIEW.md` as frozen historical snapshots; simplify `.github/pull_request_template.md` to reference generated output instead of manual tables. |

---

## 3. Traceability Mapping & Verification Depth (No Bulk Renaming)

### Tagging option comparison
| Option | Churn on 149 existing files | Multi-requirement support | Verdict |
|---|---|---|---|
| Prefix test titles (`test("[FR-101] ...")`) | **High** (1,010 edits, breaks `-t` filters) | Cluttered when tests span 3–5 IDs | **Reject** |
| Inline `// @req FR-103.b` comments only | Medium–High if retrofitted across 149 files | Clean | **Use for new/edited tests** |
| **Compact JSON/YAML mapping (`file` + exact test title → `SC-ID`, `req/clause IDs`, `internal`)** | **Zero** on existing tests; **zero `#L` line anchors** | Clean, 1-to-many | **Adopt as single source** (+ optional `// @req` for new tests) |

### Five-dimension verification model (preventing false coverage)
Generated reports must keep these five dimensions separate:
1. **Linkage:** Requirement/clause ID mapped to stable `SC-ID` (`file + exact test title`).
2. **Verification method:** `static-guard` (e.g., `TextIntegrity.test.ts` regex on `sw.js`) | `unit` | `api-db` | `browser-e2e` | `ops-drill` | `physical-device`.
3. **Behavioral coverage:** `positive` | `negative` | `boundary` | `recovery/concurrency` (tagged per clause/scenario).
4. **Adequacy:** `partial` | `independently verified` — **evaluator judgment only**, never inferred from tag count or green CI.
5. **Execution status:** `passed` | `failed` | `skipped` | `blocked` | `not run` (ingested from actual Vitest/Playwright/node:test JSON reports).

---

## 4. GitHub Identity, Permissions & Acceptance Protection Audit

### Live repository audit (`2026-12-09`)
- **Collaborators:** `agenticfactory15` (`admin`) and `AgenticAgents` (`write` — non-admin, non-maintain).
- **`main` branch protection:** `enforce_admins: true`, `required_approving_review_count: 1`, `dismiss_stale_reviews: true`, `require_last_push_approval: true`, **`require_code_owner_reviews: false`**, `rulesets: []`.
- **Required status checks:** Only `check` (`foundation.yml`), `strict: false`. **`Qorbaa release acceptance` (`release-acceptance.yml`) is NOT currently a required status check on `main`.**
- **Workflow permissions:** `default_workflow_permissions: "read"`, `can_approve_pull_request_reviews: false`.

### Practical two-stage enforcement (role-based so Codex/Claude can swap roles)
| Control | Stage 1 — Immediate (low complexity) | Stage 2 — Role-isolated (owner-authorized) |
|---|---|---|
| **Agent identity** | Existing credentials (`agenticfactory15` owner token) | **Implementer** runs under `AgenticAgents` (`write`, non-admin); **Evaluator/Owner** reviews under `agenticfactory15` (`admin`). |
| **Protected acceptance paths** (`ops/acceptance/`, future `tests/acceptance/`, `.github/workflows/`) | **CI tripwire check** flagging edits to protected paths for owner inspection. Explicitly classified as a **detection/visibility tripwire, NOT a security boundary**, because an admin credential can modify/bypass it. | Add `.github/CODEOWNERS` assigning protected paths to `@agenticfactory15` + enable `require_code_owner_reviews: true` (or GitHub Ruleset). Token separation alone does not restrict file paths; rulesets/CODEOWNERS + non-admin identity enforce it together. |
| **Required checks** | Keep `check` + manually verify `Qorbaa release acceptance`. | Add `Qorbaa release acceptance` to `main` required status checks. |
| **Private holdout suite** | **Defer** (no real isolation under shared owner identity). | Selectively add only for P0 invariants (`B-01`–`B-03`) once Stage 2 identity separation is live. |

---

## 5. Conservative Automated Regression Selection & Risk-Based Review

Preserve all four regression levels (`Targeted`, `Impact-based`, `Product-wide smoke`, `Full regression`) and all mandatory gates. Replace manual catalog scanning with a small script (`pnpm verify --changed | --smoke | --req <ID> | --full`) combining static `--changed` discovery with a **deterministic high-risk trigger map** (selection may **escalate**, never silently weaken required gates):

| Changed path / domain | Minimum automated + gate verification | Independent review tier |
|---|---|---|
| Isolated UI / game scoring / docs-only (`docs/**/*.md`) | Targeted + impacted (`--changed`) + smoke (or static doc validator) | **Low:** Automated checks + implementer self-check (no full dual-agent pass). |
| Routine domain feature (feed, gatherings, knowledge, messages) | Targeted + impacted + smoke | **Medium:** Focused independent review of changed behavior and acceptance criteria. |
| `services/api/src/policy/`, `identity/`, `governance/`, `roles/`, `ihsan/`, `imports/`, `migrations/`, `apps/web/public/sw.js` | **Deterministic escalation:** Targeted + critical domain suite (`policy`, `governance-state-175`, `fund-governance`, `imports`, `founding`) + `release-acceptance` browser gate | **High / Critical:** Independent acceptance evaluation + affected/full regression; escalate material exceptions to owner. |
| Unknown or unbounded impact / release candidate | **Full applicable regression** + mandatory gates | **Critical:** Protected acceptance suite + independent review + owner release gate. |

---

## 6. Remediation Hierarchy & Lightweight Factory Metrics

**Remediation hierarchy** (applied to every escaped defect or review finding to prevent instruction bloat):
1. **Mechanical prevention:** TypeScript types, PostgreSQL constraints/triggers, lint rules, or CI checks (zero prompt tokens).
2. **Executable regression / acceptance test:** Deterministic Vitest or Playwright assertion.
3. **Domain spec clarification:** Update the active domain spec only when product intent was ambiguous.
4. **Global instruction edit (`AGENTS.md` / `CLAUDE.md`):** Last resort; must justify context cost and compress/remove stale lines.

**Lightweight factory metrics** (tracked per PR/release via GitHub PR metadata + Vitest/CI JSON outputs—no external database or dashboard):
- **Cost & speed:** Agent sessions/runs per accepted PR (proxy when token counts are unavailable), time from issue authorization to merge, CI/regression wall time.
- **Quality:** First-pass acceptance rate, review correction cycles per PR, escaped defects post-merge.
- **Overhead:** % of PR diff lines spent on manual traceability/doc synchronization (target: near 0% after F1.1).

---

## 7. Prioritized Implementation Proposal (Requires Separate Owner Authorization)

| Phase | Minimal deliverable | Justification (cost / quality / safety) | Measurable acceptance criteria |
|---|---|---|---|
| **F1.1 (P1 · First)** | One small Node script (`tools/trace/check.mjs`) + compact `docs/quality/trace-map.json` (bootstrapped from existing PR #222 catalogue, **dropping all 1,104 `#L` anchors**). Generates RTM counts, validates IDs/files/titles, and separates verification method. | Eliminates highest recurring maintenance churn and token waste using existing Node/TS tooling; zero new dependencies. | 0 `#L` anchors in generated views; script runs in <3 s; catches renamed/deleted test declarations and orphan IDs with 0 false positives on existing 1,010 cases. |
| **F1.2 (P1 · Second)** | Slim `CLAUDE.md` startup read (split active ≤30-line state from archived `HANDOFF.md`) + add `pnpm verify` wrapper implementing the high-risk trigger map. | Cuts default session context by ~50 KB (~12k+ tokens/session) and removes manual test-plan assembly while making high-risk escalation deterministic. | Default session startup reads <15 KB total; changing `policy/` or `migrations/` deterministically triggers the critical suite; isolated game edit stays Targeted+Smoke. |
| **F1.3 (P2 · Owner-gated)** | Add `.github/CODEOWNERS` + `Qorbaa release acceptance` required check + enable `require_code_owner_reviews: true` + configure Implementer role on `AgenticAgents`. | Converts CI protection from an honor-system tripwire into real role-based enforcement without private holdout overhead. | PR opened by `AgenticAgents` touching `ops/acceptance/` or `.github/workflows/` is mechanically blocked from merge without `@agenticfactory15` approval. |

---

## 8. الملخص التنفيذي بالعربية

- **التشخيص:** مخرجات `#219` نجحت في توحيد المتطلبات (`136` متطلبًا) والقرارات (`262` صفًا) وكشف الفجوات، لكن إدامة فهرس السيناريوهات (`229.8 KB` و`1,030` رابط رقم سطر `#L`) ومصفوفة التتبع (`129.3 KB` وعدادات يدوية) وقراءة `HANDOFF.md` (`51.7 KB`) في كل جلسة يفرض عبئًا توثيقيًا وتكلفة استدلال غير ضرورية في مصنع برمجيات يعتمد كليًا على الوكلاء.
- **التدقيق الفعلي لصلاحيات GitHub:** المستودع يمتلك بالفعل حسابًا غير إداري (`AgenticAgents` بصلاحية `write`) وحماية فرع `main` مفعّلة (`enforce_admins: true` و`require_last_push_approval: true`)، لكن الوكلاء يعملون حاليًا بصلاحية المالك (`agenticfactory15`)، و`require_code_owner_reviews` معطّل، وفحص `Qorbaa release acceptance` غير مضاف كفحص إلزامي. لذلك فإن أي حارس CI حالي يُصنّف كـ **جرس إنذار ورصد (tripwire)** وليس حدودًا أمنية مستقلة حتى تفعيل الفصل الفعلي للهويات.
- **المقترح الأدنى على 3 مراحل (لا يعطّل `#219` أو `#220`):**
  1. **F1.1:** سكريبت Node خفيف يولّد فهرس الاختبارات والعدادات من خريطة مدمجة (`file + test title`) ويلغي الـ`1,104` رابط رقم سطر دون إعادة تسمية الاختبارات، مع فصل نوع الاختبار عن كفايته ونتيجته.
  2. **F1.2:** تقليص القراءة الافتراضية في `CLAUDE.md`/`HANDOFF.md` بأكثر من 50 KB وإضافة أمر `pnpm verify` بخريطة تصعيد حتمية للمسارات الحرجة (`policy`, `identity`, `governance`, `ihsan`, `imports`, `migrations`, `sw.js`).
  3. **F1.3 (بقرار المالك):** تفعيل الفصل الحقيقي للأدوار عبر `AgenticAgents` + `CODEOWNERS` + إضافة `Qorbaa release acceptance` للفحوصات الإلزامية، وتأجيل اختبارات الـ Holdout الخاصة حتى يثبت الفصل الفعلي.

# Handoff: current state

**Baseline:** `main` at `0398c8f7` · Canonical requirements & regression baseline in `#219` (136 requirements, `D-001`–`D-261` incl. `#218 v1.3` `SA1`–`SA9`).  
**Live state:** Always verify current PR/issue approval status via GitHub (`gh pr view`, `gh issue list`) rather than assuming this snapshot is final.  
**Owner rules:** Reply in **Arabic** unless the owner writes in English. Plain non-technical explanations; one decision at a time; never ask for passwords. No deploy, merge, credential/CI change, or production coding without explicit owner approval (D-090).

## Active tracks & gates
| Track | State | Gate / next step |
|---|---|---|
| `#219` Requirements & regression baseline | PR #222 (`c1c5f7f`) checks & focused verification passed | Blocked on GitHub `REVIEW_REQUIRED` (needs non-author `APPROVE`, e.g., `AgenticAgents`, or owner merge) to close `#219` and unblock `#220` Stage B. |
| `#220` Family-branded apps (`#218 v1.3`) | Preliminary Stage A (`PR #221`) | Stage B final architecture & R1 scope after `#219` closure; feasibility experiments require separate authorization. |
| `B-01`–`B-04` (`#223`–`#226`) | Open P0/P1 safety/release gates | Required before affected production releases (or explicit owner exception with expiry). |
| `R-01`–`R-02` (`#227`–`#228`) | Open P1 release gates | Required for native candidate (`R-01`) and high-impact RTL/scale (`R-02`) releases. |
| `F-01` (`#229`) | Implementation in PR #231 (`F1.2a`, `F1.1`, `F1.2b`; `F1.3` excluded) | Owner review/merge approval; does not block `#220`. |

## On-demand knowledge retrieval (do NOT load all at startup)
- **Product requirements:** `docs/product/SPEC.md` (load only the relevant section)
- **Domain specs:** `FAMILY-BRANDED-APPS.md` (`#218 v1.3`), `FAMILY-GOVERNANCE-152.md` (`#152`), `GEDCOM-IMPORT.md` (`FR-093`/`106`)
- **Decision provenance:** `docs/product/DECISIONS.md` (append-only; retrieve specific `D-*` rows on demand)
- **Verification & traceability:** `docs/quality/TESTING.md §6`, `pnpm verify -- --changed` (`--run` to execute), `pnpm trace:check`, `pnpm trace:report`
- **Historical session log (archived):** [`docs/archive/HANDOFF-2026-12.md`](archive/HANDOFF-2026-12.md)
- **Historical #219 snapshots (frozen):** `docs/quality/BASELINE-219.md`, `docs/quality/BASELINE-219-REVIEW.md`

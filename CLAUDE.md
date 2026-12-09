# CLAUDE.md

Read **`AGENTS.md`** (binding rules, sources of truth, product non-negotiables, UX/prototype rules, DoD) and **`docs/HANDOFF.md`** (concise current state and on-demand doc links). Do **not** load `docs/archive/HANDOFF-2026-12.md`, full `DECISIONS.md`, or full test catalogues unless your task specifically requires them.

Session-specific rules:
- **Replies:** Arabic to the product owner unless he writes in English.
- **Credit & context discipline (owner standing rule, 2026-12-01):** Work directly, read only needed lines, prefer deterministic scripts (`pnpm trace:check`, `pnpm verify`), avoid unnecessary subagents/parallel workers unless clearly credit-saving, run narrow tests while iterating and required gates once before PR, and avoid repeated polling.
- **Independent review:** Verify primary sources, status/flags, critical negative privacy/security/integrity cases, and execution evidence; never self-certify your own edits. Record verdicts and material exceptions in GitHub.
- **Prototype sync:** Keep `prototype/project/` identical to the published Design artifact and rebuild `prototype/viewer.html` on prototype changes.

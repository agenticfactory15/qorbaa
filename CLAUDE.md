# CLAUDE.md

Read and follow **`AGENTS.md`** before doing anything in this repository. It holds the binding rules for all agents: sources of truth, the change-safety protocol, product non-negotiables, UX rules, prototype format, tests and the definition of done.

Then read **`docs/HANDOFF.md`** for where the work stands and what comes next, and update it at the end of every session.

Quick reminders:

- `docs/product/DECISIONS.md` outranks everything. Add a decision entry; never edit an old one.
- Preserve, then change: inventory first, make partial edits, back up before anything irreversible, and follow [Testing §6](docs/quality/TESTING.md#6-product-wide-regression-entry-point) for phase-level selection. Run all existing required PR/release gates and report unverified cases explicitly.
- Independent baseline review checks primary sources, status/flags, all critical negative privacy/security/integrity cases, test evidence and cost-effective selection. Record the verdict and material exceptions for owner review in GitHub.
- No fake features. Privacy is each person's choice (D-046); women are seen by their mahrams and the women of the family by default (D-101). Money goes only through the family fund's bank accounts (D-100). Lineage disputes are shown, never resolved by the app. No personal data in AI tools; use synthetic data.
- For prototype changes, keep `prototype/project/` identical to the published Design artifact, and rebuild `prototype/viewer.html`.
- Replies to the product owner are in Arabic unless he writes in English.
- **Save credit (owner's standing rule, 2026-12-01): never spawn subagents or parallel workers; do the work directly, read only the lines you need, run the narrowest tests while iterating and the full suites once before a PR, and avoid repeated polling.**

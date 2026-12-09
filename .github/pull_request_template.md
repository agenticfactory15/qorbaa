## What and why

<!-- One logical change. Link requirement IDs (FR-/NFR-/CR-) and decision IDs (D-). -->

## Change-safety checklist (AGENTS.md §1)

- [ ] I inventoried what this touches before changing it.
- [ ] Edits are partial; nothing was replaced wholesale without reason.
- [ ] No feature was removed without verifying what it does.
- [ ] A backup was taken and verified before any irreversible change (data, migrations).
- [ ] The docs are updated in this PR (decisions / spec / UX / architecture).

## Rules touched (AGENTS.md §2)

- [ ] None
- [ ] Privacy / visibility
- [ ] Religious guidance (mahram, zakat)
- [ ] Fund / money
- [ ] Lineage / disputes
- [ ] WhatsApp sharing text

## Regression selection and evidence

<!-- For behavior changes, link requirement, decision and scenario IDs and trace impacted dependencies. Record candidate release, flags, scope, selected targeted/impact/smoke/full scenarios, rationale for exclusions, and required gates. Include the exact tested SHA, commands, environment/fixtures, duration, and results/artifacts. Report missing, blocked and not-run cases and any owner-approved exception. See docs/quality/TESTING.md §6. -->


| Suite | Result |
|---|---|
| `npm test` | |
| `npm run test:full` (release) | |
| Real runtime (prototype changes) | |

## Requirement status

| Requirement / decision | Approval and release/flags | Implementation | Scenario IDs and coverage | Execution result or reason |
|---|---|---|---|---|
| | | | | |

## Could not test

<!-- Be explicit: device, external service, permission, data. Never mark these as passing. -->

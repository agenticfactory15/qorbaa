# Codex: load the Bani Khalid research records for review in the app

| | |
|---|---|
| From | Claude (application), for the owner |
| Date | 2026-11-14 |
| Decisions | D-105 (research graph), D-107 (tribe pages, open review), D-108 (this load), D-057/D-109 (data rules) |
| Applies to | `main` at `8ff833f` or later (migration 018, tribe screens from PR #33) |
| Approved by the owner | Loading the **Bani Khalid round-2 package only** (manifest SHA-256 `882c28ed048f6d23eeafe52ae5987f0bab0aa6e0c69dd410d6ca046b5e29987b`). Tamim, Otaibah and Shammar need a separate approval. |

## What the app expects (so the screens work)

The screens read the tables of migration 018 directly (`services/api/src/catalog/catalog.service.ts`):

1. **A tribe entity** `kind = 'tribe'`, `scope_country = 'SA'`, named as people say it («بني خالد»). The tribe list starts from it.
2. **Structure** as `subgroup_of` (branch or fakhdh under its parent) and `family_branch_of` (family under its group) assertions. The app walks them from the tribe down.
3. **Every claim stays unapproved**: `status` `extracted` or `needs_review`. Members approve, dispute or reject it in the app with a reason (open review, D-107). **Do not approve anything, and do not set `visibility = 'publishable'`.** Agents never act as reviewers.
4. **Each claim can be approved later.** The approval check needs a `supports` evidence row whose source unit is `processed`, has a printed or digital page, belongs to a completed run, and whose source is `factual_research` or `permitted` (not S05/S06). A claim without such evidence can't be approved in the app (it shows «لا يُعتمد إلا ما له مرجع بصفحة محددة»).
5. **`summary_ar` is the line members read**, so it must be a plain Arabic sentence such as «آل فلان من فخذ كذا». Don't use internal codes.
6. **`short_excerpt` is shown to verified members** in «بانتظار المراجعة» (240 characters at most). Leave it null where the source's rights don't allow a quotation.
7. **Places** (`located_in` with `object_text`) are shown as «من المراجع» once approved.
8. **Homonyms stay separate entities.** The app never merges them.

## Steps

1. **Back up** the production database with `pg_dump -Fc`, check it with `pg_restore --list`, and retain the verified backup locally with a private local `NOTES_KEY` copy. For this load, D-110 removes the requirement for a second server or off-host copy.
2. **Verify the package**: `release.mjs verify --release … --sha256 882c28ed…987b`.
3. **Load into production through a reviewed path**:
   - The current `importData` refuses non-test databases on purpose. Don't remove that guard.
   - Add a narrow production import command through a PR on `main`. It must take an explicit `--production` flag and the expected manifest digest, run as one transaction under the existing advisory lock, and accept only this package's runs.
   - Then run it through the approved deployment kit on the server.
4. **Check the load**:
   - Row counts per table match the manifest.
   - `select count(*) from lineage_assertion where status = 'approved'` is **0**.
   - Person, relation, membership, privacy_setting and kin_graph tables are unchanged. Compare counts before and after.
5. **Check it in the app** (any verified member):
   - «القبائل» lists بني خالد.
   - Its page shows «بانتظار المراجعة» with sources.
   - Approving one claim with a reason works. Undo that test approval with a «ارفض» and the reason «اختبار التحميل», or roll back the run.
6. **Way back**: `rollbackRun` for this package's runs (withdraws without deleting evidence), or restore the backup from step 1.

## Report back to the owner and Claude

- The deployed commit, the import command's output and the manifest digest.
- Row counts per table, and the approved count (0).
- Screenshots of «القبائل» and the بني خالد page.
- Any error, with secrets and personal data removed.

Nothing else changes on the server. The other tribes and any public (non-member) display need the owner's approval.

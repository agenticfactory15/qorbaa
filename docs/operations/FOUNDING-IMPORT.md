# Founding import of the family tree (runbook)

| | |
|---|---|
| Purpose | Import the family's whole tree from the owner's GEDCOM (.ged) file into Qurba as a new tree, once, before members are invited. |
| Who | The server operator or a stepped-up super admin. The tree owner's approval is obtained outside the app (D-090, D-159). |
| Rules | `GEDCOM-IMPORT.md` (what is read and how), `SOLUTION-ARCHITECTURE.md` §5.10 (trial, reconciliation, rollback), D-057 (the real file never goes into AI tools), D-091. |
| Tool | `services/api/dist/imports/founding-cli.js` (built with the API). Code: `services/api/src/imports/founding.ts`, tests `services/api/test/founding.test.ts`. |

## What it does

- Reads the file exactly like the member's branch import: GEDCOM 5.5.1, 5.5 and 7.0 core tags; UTF-8, UTF-16, Windows-1256 after the sample is confirmed; at most 50 MB and 100,000 individuals; lineage facts only, never contact details, notes or media.
- Writes everyone as **new people in a new tree, with no anchor**: nothing is linked to anyone already in Qurba. Each record keeps the file's xref (`person_record.legacy_id`) and the batch id. People without a name or sex are skipped and listed, never guessed. Possible duplicates inside the file are listed and imported as separate people, never merged.
- Writes in **one transaction, as one change set**, then **reconciles** the database with the file, person by person and link by link (names, sex, both parents' links, marriages, divorces). It commits only when the result is **MATCH 100 %**; otherwise nothing is kept.
- Can be **rolled back as a whole** until the first person in the tree joins. After that, fix mistakes inside the app (corrections, «ليس هو», reports).
- For the CLI, the batch belongs to a technical **operator account** with no person in the tree. Invitations from it show «إدارة قُربى» as the inviter.

## Import a new family from the admin console (D-159)

In «العائلات», open «استورد عائلة جديدة». Enter the family name, pick a saved tribe or enter a new one, and select the GEDCOM or Excel file. Optionally configure the family privacy defaults (D-160). Preview runs a trial transaction and rolls back. Confirm the Arabic sample if needed, then review the person, link and separate-tree counts. Commit checks the same file and reconciles it again. After commit, copy the 30-day family invitation.

This path records the admin as the actor. The family invitation covers its group memberships across the separate tree components. It neither adds relationships between the components nor bypasses individual verification. A family with the same name and tribe is refused. A new group, imported records, audit entry and invitation are committed together. The raw upload is read on the application server for each operation, with no saved upload file.

## Steps on the server

Run from the API folder on the server (the same image and `DATABASE_URL` as the API; `APP_ORIGIN` set). Take a verified backup before `commit` (`BACKUP-AND-RESTORE.md`).

```bash
F=/secure/path/family.ged               # copied to the server only; delete it after step 6
C="node dist/imports/founding-cli.js"

$C check  "$F"          # 1. read only: counts, problems, possible duplicates. No database.
$C trial  "$F"          # 2. write, reconcile, roll back. Leaves nothing. Must end with "MATCH 100 %".
$C commit "$F" --tribe="اسم القبيلة"   # 3. with the owner's approval: write, reconcile, commit (the family's tribe, D-102). Prints the batch id.
$C list                 # 4. batches, people, links, separate trees, how many have joined
$C invite <batch> <xref>  # 5. first invitation, e.g. the owner's own xref from the file (@I12@)
shred -u "$F"           # 6. remove the file
```

- **ANSI files:** `check` prints an Arabic sample. If it reads correctly, add `--encoding-ok` to `trial` and `commit`; if not, export the file again as UTF-8.
- **Blocking problems** (for example someone who is their own ancestor) stop `trial` and `commit`. Fix them in the source program and export again. Non-blocking problems (missing sex, impossible dates, duplicates) are reported; decide with the family whether to fix the file first.
- **Separate trees:** `list` and the reconciliation show how many unconnected families the file holds. More than one usually means people with no parents or children recorded, or a divorced spouse with no children. Each becomes its own small tree in Qurba.
- **`--json`** prints the full report for keeping with the change record.
- Exit codes: 0 done, 1 refused or failed (the reason is printed), 2 usage.

## After the commit: the first members

1. `invite <batch> <xref>` for the **owner** (or the first trusted member). The person needs a father in the file: the invitation opens with the father's name. Send the link to that person only. It is single-use and expires.
2. The owner opens it, answers with the father's name, and saves his sign-in (email and password, or Google).
3. **Super admin:** `node scripts/grant-super-admin.mjs <the owner's person id>` (printed by `invite`).
4. In the admin console, **assign the family moderator** for the family group (D-070, D-085).
5. From here on, members invite their relatives **inside the app** (personal links, the public family link, «هذا أنا»). No more operator invitations are needed.

## Undo

```bash
$C rollback <batch>             # refused once anyone has joined the tree
$C rollback <batch> --confirm   # also removes later edits by members, if any (only possible while nobody has joined)
```

Rollback removes the batch's people, names, links, marriages, family graphs and unused invitations, and records a reverting change set. The same file can then be imported again.

## Measured (container, synthetic file)

| File | `trial` | `commit` | `rollback` |
|---|---|---|---|
| 100,000 individuals, 99,999 links, 10.1 MB (`big()` from `@qurba/gedcom`) | 10.3 s | 11.3 s | 28.0 s |

The target is 5 minutes (G14). Measure again on the production server with the same synthetic file before the real one (`DEPLOYMENT-REQUIREMENTS.md` §10, item 7).

## Prune before a corrected import (D-132)

Use this when an imported tree turns out to be wrong, but members have already joined, so it can no longer be rolled back as a whole. Prune removes the batch's people **except**:
- registered members;
- people edited inside the app: a link a member added or changed, a correction or proposal about them, a merge;
- people the app's own data points to: posts, memories, family events, help and need requests, gatherings, games, private notes, declarations, photos;
- with `--keep-invited`, people who were sent an invitation that is still open (without it, their invitation links stop working);
- the fathers of everyone kept, up to the root.

Nobody added inside the app is touched. The links of the people kept, which came from the old file, stay as they are.

```bash
C="node dist/imports/founding-cli.js"
$C batches                                      # 1. every committed import; pick the wrong one
$C prune <batch> --out=/secure/kept.csv         # 2. plan: counts, the top of the kept lines (should be the root),
                                                #    and every person kept with the reason. Nothing changes.
                                                #    Read the list (Excel opens the .csv), then delete it.
# 3. a verified backup (BACKUP-AND-RESTORE.md)
$C prune <batch> --apply=<N>                    # 4. N = the number the plan said it would remove. If anything changed
                                                #    since the plan, nothing is removed and the plan must be run again.
```

Then import the corrected file **from the app**, not with `commit`: «استيراد ملف» → choose yourself in the file → the plan. The people kept are matched by name (four agreeing names link without asking, D-129). The rest are asked or added as new, and you confirm once. `commit` would add everyone as new people a second time.

The list of names is printed on the server and in the .csv file only. It is never pasted into an AI tool (D-057).

## Merge copies of one person (D-133)

```bash
$C duplicates                 # plan: each group (who stays ← its copies, and why) and the namesakes left; nothing changes
$C duplicates --apply=<N>     # merges exactly the N copies the plan named, or nothing
$C merge <copy> <keep>        # one copy chosen from the list, by the short ids printed (8 characters)
```
A copy is someone added in the app whose name and sex match exactly one person (or several who are one person). They must share a husband/wife, a father/mother or a child, or be a copied couple (each married to a copy of the other's spouse), repeated until nothing more is found. Fathers that differ, a parent and child, two members, and two of the imported file's own people are never merged. Each line shows the person's source, father, spouses and number of children, so the remaining namesakes can be judged and merged with `merge`.

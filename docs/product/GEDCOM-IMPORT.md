# GEDCOM import: specification (MVP v3, D-077, D-079, D-086)

| | |
|---|---|
| Status | Specification 2026-11-12. **Branch import implemented** (`packages/gedcom`, `services/api/src/imports`, `/import`): fixtures G1–G13 pass in tests, G14 analysis of 100,000 individuals in about 1.6 s. Differences and gaps, listed in §7. |
| Requirement | `SPEC.md` FR-093 (GEDCOM import). The father's old app (FR-016) is imported through the same pipeline. |
| Out of scope | GEDCOM **export** (deferred, D-077). Updating an earlier import in place (a later import is a new batch). Automatic merging of any kind. |

## 1. Who imports, and where the people go

| Case | Who | Result |
|---|---|---|
| **Founding import** of a family (the father's app, FR-016) | The server operator or a stepped-up super admin in «العائلات», with the tree owner's approval outside the app (D-159) | A new family tree. Runs the trial-import and reconciliation steps of `SOLUTION-ARCHITECTURE.md` §5.10 first. |
| **Branch import** by a member | A verified member, from the tree's «استيراد ملف GEDCOM» | The file's people are added as new records. The member chooses **one anchor**: the person in the file who is already in Qurba (usually himself or his father). The anchor is mapped to that existing person; the mapping is a sensitive edit (`FR-026`) and stays pending until confirmed. Until then the imported branch is visible only to the uploader and the confirmers. |

The family content moderator (D-070) does not approve imports; he handles reports about them.

## 2. Supported input

| Item | Supported | Not supported (reported in the preview, never silently dropped) |
|---|---|---|
| Versions | **5.5.1** and **5.5** (header `GEDC.VERS`); **7.0** for the same core tags | Other versions are refused with a clear message |
| Encoding | **UTF-8** with or without BOM; **UTF-16** LE/BE with BOM; `CHAR ANSI` read as **Windows-1256** only after the uploader confirms that the Arabic sample in the preview reads correctly | ANSEL, and any file whose Arabic sample the uploader rejects |
| Size | Up to **50 MB** and **100,000** individuals per file | Larger files: split by branch or ask the operator |
| Line endings | CR, LF, CRLF; `CONC` and `CONT` joined | — |

**Tags read**

| Record | Tags | Becomes |
|---|---|---|
| Header | `HEAD`, `GEDC.VERS`, `CHAR`, `SOUR` | Batch metadata (source program, version, encoding) |
| Individual | `INDI` xref, `NAME` (with `GIVN`, `SURN`, `NPFX`, `NICK`), `SEX` (`M`/`F`) | `person` + `person_record` (source `gedcom`, `legacy_id` = xref) + `person_name` |
| Life | `BIRT.DATE`, `BIRT.PLAC`, `DEAT` (with or without `DATE`), `BURI` (implies deceased) | Birth and death in the date model (`precision` from the GEDCOM qualifier: `ABT`/`EST` → approx, `BEF`/`AFT`/`BET` → range, year only → year); `life_status` |
| Family | `FAM` xref, `HUSB`, `WIFE`, `CHIL`, `MARR.DATE`, `DIV`; `FAMC`, `FAMS` on individuals | `PARENT_OF` from both parents to each child (paternal **and** maternal), `SPOUSE_OF` with marriage events |
| Sources | `SOUR` title and `PAGE` on a fact or link | `relation_source` / `person_fact_source` as a citation text |

**Never imported** (counted in the preview): `ADDR`, `PHON`, `EMAIL`, `WWW`, `NOTE`, `OBJE` (media), `RESI`, `OCCU`, `RELI`, custom `_` tags, `SUBM` details. Reason: data minimisation for living people (D-050, PDPL); a member who is not the person cannot publish someone else's contact details (D-043).

**Lineage rules:** a `FAMC` with `PEDI adopted`, `foster` or `sealing` is **not** a parent link (adoption does not create nasab); it is listed for the uploader. Milk kinship has no standard GEDCOM tag; custom milk tags are listed, not imported, and can be added afterwards in Qurba with the usual confirmation (FR-014).

## 3. The journey (UX-SPEC §8.4)

1. **Choose the file.** The page says what is imported and what is not, before upload.
2. **Read and check (dry run).** Nothing is written to the tree. The server parses into a staging area tied to an `import_batch` in state `preview`.
3. **Preview.** Counts: individuals, families, generations, men and women, alive / deceased / unknown, parent and spouse links, maternal links. Problems, each with the xref and a plain explanation: broken references, a child with more than two parents, cycles, a person who is his own ancestor, impossible dates (death before birth, parent younger than 12 at the child's birth), missing sex, duplicate xrefs, unsupported records. **Possible duplicates**: same normalised name, same father's name and close dates, either inside the file or against people already in the family (search only within what the uploader may see, NFR-020).
4. **Choose the anchor** (branch import) and decide each possible duplicate: «شخص جديد» (import as a separate person, the default) or «هو نفسه» (map to the existing person: a reversible identity link, sensitive, pending confirmation). There is no "merge all".
5. **Confirm.** The import is written in **one transaction** as one change set. Any error rolls the whole batch back and the tree is unchanged.
6. **Result.** Counts written, links pending confirmation, items skipped and why. The uploader can download the problem list (no names of people outside his permissions).
7. **Undo.** The uploader, the super admin or (for a founding import) the owner can roll back a batch: it reverts the batch's change set, its identity links and every later edit that depends only on imported records (listed and counted before confirming). Edits by others that touch imported people are shown and must be confirmed before the rollback.

## 4. Privacy and safety

- The uploaded file is stored encrypted on the KSA server only for the preview and **deleted 30 days after commit or rollback**; the staging rows are deleted with it. Imported facts keep their provenance (`import_batch_id`, xref).
- Imported living persons are **unregistered persons** (D-050): only name, father's name and position are shown to verified relatives; nothing else from the file is published.
- Nothing from an import is visible to anyone outside the family's verified relatives; the anchor link grants nothing until confirmed (FR-026).
- The file never goes to AI tools. Tests use synthetic files only (D-057).
- Rate limits: one running import per member; three imports per member per day.

## 5. Data (DATA-MODEL §2.2b)

`import_batch` (id, kind `legacy`/`gedcom`, family group, uploaded_by, file_sha256, gedcom_version, encoding, counts json, state `preview`/`committed`/`failed`/`rolled_back`, change_set_id, anchor_xref, anchor_person_id, created_at, committed_at, rolled_back_at, purge_after), `import_item` (batch_id, xref, kind `INDI`/`FAM`, person_record_id, issues json), `import_candidate` (batch_id, xref, person_id, score, decision `new`/`same`). The same file (same SHA-256) cannot be committed twice into the same family.

## 6. Acceptance tests (TESTING.md §5)

| # | Fixture (synthetic) | Expected |
|---|---|---|
| G1 | 5.5.1, UTF-8, 6 generations, both parents on every family | Counts match; paternal and maternal links both present; path tests pass across maternal links |
| G2 | Same tree in 5.5 and in 7.0 | Same result as G1 |
| G3 | Arabic names with diacritics, tatweel, «عبد ال», alef forms; UTF-8 with BOM; UTF-16 | Names stored exactly; search keys normalised; no mojibake |
| G4 | `CHAR ANSI` Windows-1256 | Preview asks for confirmation; after confirming, names correct |
| G5 | ANSEL; version 4.0 | Refused with a clear message; nothing staged |
| G6 | Broken `FAMC`/`CHIL` references, missing `SEX`, duplicate xref, a cycle, death before birth | Each reported with its xref; commit allowed only for the valid part, or blocked for cycles |
| G7 | Contact details, notes and media on living people | Not imported; counted in the preview |
| G8 | `PEDI adopted` | Not a parent link; listed |
| G9 | Two people with the same name and father inside the file, and one matching an existing person | Shown as possible duplicates; nothing merged; «هو نفسه» creates a pending identity link only |
| G10 | Failure injected mid-commit | No rows from the batch remain |
| G11 | Commit then rollback; and rollback after a dependent edit | Tree identical to before; dependent edits listed and handled as specified |
| G12 | The same file committed twice | Second commit refused |
| G13 | A member without permission to see a branch | Duplicate search does not reveal hidden people |
| G14 | 100,000 individuals | Preview within 60 s and commit within 5 min on the production-size server |

## 7. Implementation notes (2026-11-12)

- **The raw file is never stored.** Only the parsed staging model is kept (it holds no contact details, notes or media, which are counted, not read), and it is purged 30 days after commit or rollback. This is stricter than §4.
- **Possible duplicates inside the file** (D-097) need the same full recorded lineage and sex (birth years within 5 when known), and are shown with that lineage; they are listed; each is imported as a separate person (no «هو نفسه» between two imported records yet). «هو نفسه» is offered against people already in the family, found only among the uploader's verified relatives (G13).
- **People without a name or sex are skipped and reported**, never guessed. A cycle blocks the commit.
- **Life status:** deceased when the file says so (`DEAT`, `BURI`); living when born within 100 years; otherwise unknown.
- **Sources** (`SOUR`, `PAGE`) are read into the staging model but not yet written to `relation_source` (that table is not built).
- **Founding import (2026-11-13, D-091):** built as an operator command on the server (`docs/operations/FOUNDING-IMPORT.md`) and extended to the admin console by D-159: check → trial with a reconciliation report → commit only on a 100 % match → first invitation → rollback while nobody has joined. 100,000 individuals commit in about 11 s in the container (G14 target 5 min); measure again on the production server. Family ids of imported people are computed in memory (they link only to each other until an anchor is confirmed).
- **Not built yet:** the father's legacy app (FR-016) in its own format, if it cannot export GEDCOM.
- **Confirmations (FR-026):** the anchor and every «هو نفسه» are pending identity links; the affected person confirms if registered, otherwise two close verified relatives (not the author); one «لا» rejects. Until then the imported branch is its own island and nobody in the family sees it. `/confirmations` lists what waits for the member, including changes opened before he joined.

## 8. Import decisions, server slice (WP1, #234 D07/D08/GAP-R6, F1-01…F1-10; 2026-12-10)

- **Rows and lists.** Every person of a draft is in exactly one list: `newPeople`, `matchedPeople`, `unconnected`,
  `skipped` (no name or sex, or «تخطَّ»), `left` («لا تضفه»), `ask` (a suggestion near the anchor), `deferred` («أجّل»).
  `GET /api/imports/:id/rows?list=&offset=&limit=&q=&anchorXref=&anchorPersonId=` pages any list (and `people`,
  `issues`) with its true `total`, by names (name, father, grandfather, family, years); the xref is secondary. A page is
  at most 1,000 rows. The plan returns its lists in full with `totals` and `paged`; the view's `people` and `issues`
  are first pages (2,000 / 500) with `totals` and `paged`.
- **Decisions.** `POST /api/imports/:id/decisions` `{ action: add|skip|leave_out|same|defer, xrefs | category | list+q,
  personId?, anchorXref, anchorPersonId }`; `POST …/bulk-preview` (same body) returns `{ count, dependents, ambiguous }`
  and stores nothing; `POST …/decisions/:decisionId/undo`. Stored in `import_decision` (append-only; undo sets
  `undone_at`). The state of each row is the replay of the active decisions, so an undo is exact. «هو نفسه» in bulk is
  refused (`bulk_merge_refused`); a row with more than one candidate is never decided in bulk (left untouched, reported
  in `ambiguous`). **Precedence:** a row a stored decision covers follows its latest active decision; the body's
  `same`/`skip` still apply to the rows no decision covers (the current screen).
- **Commit (D08).** The commit needs the plan's `planHash` (`plan_hash_required`) and refuses a stale one
  (`plan_changed`). The hash covers the tree around the anchor (graph version, names and the facts the engine reads),
  the batch's candidates, the stored decisions, the anchor, and the normalized body choices (`same`, `skip` with
  `leaveNew`, `sameInFile`, `rootPersonId`, `fill`, `edits`, `families`, `spousesOwn`, family-group membership), so a
  choice changed after the plan is refused. The plan is sent with `leaveNew` (the new people left out) so it hashes the
  same choices the commit sends; the screen keeps «استورد» disabled until the plan of the current choices has arrived.
  The commit computes the hash on its own transaction (no second pool connection). A decision and its undo lock the
  batch row and re-check `preview`, so neither can race a commit. The
  result adds `created`, `linked` (pending or applied links; a record linked at the commit leaves no copy person) and
  `deferred`; deferred rows are kept in `import_deferred` with the minimal data to complete them.
- **Drafts (GAP-R6).** `draft_expires_at` = 14 days from the last activity (upload, plan, decision, undo, encoding).
  `POST /api/imports/purge-expired` and the maintenance job set expired drafts to `expired` and remove their staging
  and candidates; a commit is then `410 draft_expired`. Committed imports keep their deferred items, decisions, change
  sets and rollback records; only their staging goes after 30 days, as before.
- **Undo after commit (D-152/#224).** The response carries `rollback: { removed, kept, keptPeople: [{ personId,
  reason: member | father_of_member | money_help_record | father_of_named }] }`. A kept person's link to someone who
  was already in the tree (such as the anchor) moves to that person's own record (the one no import brought, first),
  so the kept line stays attached; when the same link already exists there, the import's copy is deleted instead.
- `POST /api/imports/purge-expired` needs a member with a person in the tree (`no_person` otherwise); it only removes
  drafts past their time. No index on `import_decision(account_id)`: no query reads by it.
- **Review screen (WP1 UI, 2026-12-10).** `apps/web/src/imports/ImportReview.tsx` with `ImportScreen.tsx`. The new
  people («الجدد») and the unsettled «هو نفسه» questions («الملتبسون») are regions with their true total; each row is
  told apart by name, father, grandfather and years (never the xref). «حدّد الكل» and the row checkboxes feed one bar,
  «الإجراء على المحدّدين» (أضفهم / لا تضفهم / أجّلهم; no «هو نفسه» or merge there): a choice first asks
  `bulk-preview` and says «سيشمل هذا n …» and how many ambiguous rows stay untouched; only «أكّد القرار» posts
  `decisions`, always with the `xrefs` of the rows the screen holds (never `category`, which the server would rebuild
  from the anchor alone). The row checkboxes sit under «حدّد للإجراء الجماعي»: they pick rows for one action and do not
  say who is added. The selection and its preview are cleared after a decision, an undo, «لا تضف أحدًا منهم», and when
  the plan's lists change; focus then moves to «قراراتك». «أجّل» on a row opens «سبب التأجيل» and
  posts `{ action: 'defer', xrefs: [x], reason }`. «قراراتك» lists the active decisions, each with «ألغِ القرار».
  A «هو نفسه» question shows «في الملف» beside «في الشجرة» (father and years). A long list shows «يُعرض n من m» and
  «اعرض المزيد» (then `rows?list=…&offset=`). An open draft says «تنتهي مسودتك في» its Umm al-Qura date; an expired
  draft, or a commit answered `410 draft_expired`, says so with «ارفع الملف من جديد». After the commit, «نتيجة الاستيراد»
  shows what the commit did (أُضيف / رُبط / أُجّل), and «بقي عليك إكمالها (n)» the deferred items with their reasons.
  «أراجعهم اسمًا اسمًا» keeps the per-person choice and corrections (D-149). The anchor note is announced with
  `aria-live`, so the bulk preview is the screen's one `status` (it is mounted when the preview arrives: a status
  mounted empty beforehand would be the one the acceptance test reads).
- **Server additions for the screen.** `plan.newPeople` rows carry `name, father, grandfather, birthYear, deathYear`
  (one helper, `rowFieldsOf`, serves the plan and the rows endpoint; `family` stays the family he joins). Each
  `plan.ask` entry (and `view.candidates`) carries `file` (the file row) and `tree` (`{ name, father, birthYear,
  deathYear }`), the tree side only as the tree shows it: `null` for a woman whose name is hidden from him (D-101,
  D-154), who is also «كريمة» in the candidate's own `name` and `nasab` (plan, view and rows); for everyone else the
  name and father (lineage), with the years only when the policy's profile field allows it (`allowed`, D-050, D-147,
  D-160), so an unregistered person, a private profile and a block either way look the same (D-046). `POST
  …/decisions` takes an optional `reason` with «أجّل» (control characters and bidi overrides removed; at most 200
  characters: `reason_too_long`; not text: `reason_invalid`; ignored for other actions), stored in `import_decision.reason` (migration 064, still append-only) and kept with the
  deferred item (`view.deferred[].reason`, and `import_deferred.reason` at the commit; the default text otherwise).
- **Limits kept (they refuse with an error or say so):** `MAX_INDIVIDUALS` 100,000 and 50 MB (`gedcom_too_many`,
  `gedcom_too_large`); `MAX_DUPLICATES` 500 in-file pairs, reported by the `many_duplicates` issue; the Excel check
  lists its first 500 problems with their count in the message; the anchor picker's type-ahead shows 40 (the full search
  is the rows endpoint).

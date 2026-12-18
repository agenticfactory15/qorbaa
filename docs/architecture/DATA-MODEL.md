# Data Model and Kinship Engine

Logical model for PostgreSQL 16. Names are indicative. Each module owns its tables (see `SOLUTION-ARCHITECTURE.md` §4).

**v2.1 (2026-11-12):** global person graph with reversible record linking (D-042), marriage and nursing events (D-044), the four-layer kinship engine (D-045), equal privacy settings with per-type audiences and block (D-046, D-047), open editing with confirmations and roles as data (D-043), and the invitee journeys (D-052). Storage and precomputation choices for kinship stay **Proposed until Spike A** (D-058).

- **Identifiers:** UUID v7 for all primary keys.
- **Timestamps:** `timestamptz`, stored in UTC.
- **Sensitive columns:** marked 🔒 and envelope-encrypted (ADR-0011).

## 1. Entity overview

```mermaid
erDiagram
  ACCOUNT ||--o| PERSON : "is (verified link)"
  ACCOUNT ||--o{ CREDENTIAL : "passkeys, phone"
  ACCOUNT ||--o{ ROLE_ASSIGNMENT : "roles"
  PERSON ||--o{ PERSON_RECORD : "linked records (reversible)"
  PERSON_RECORD ||--o{ RELATION : "from / to"
  RELATION ||--o{ RELATION_SOURCE : "evidence"
  RELATION ||--o| MARRIAGE_EVENTS : "contract, end"
  RELATION ||--o| NURSING : "milk"
  PERSON ||--o{ MEMBERSHIP : "belongs to"
  KIN_GROUP ||--o{ MEMBERSHIP : "family / fakhdh / tribe"
  KIN_GROUP }o--o| KIN_GROUP : "parent group"
  PERSON ||--o{ PERSON_NAME : "name forms"
  PERSON ||--o| PRIVACY_SETTING : "chooses"
  ACCOUNT ||--o{ BLOCK : "blocks"
  ACCOUNT ||--o{ INVITE : "sends"
  ACCOUNT ||--o{ VERIFICATION_CASE : "subject"
  VERIFICATION_CASE ||--o{ VERIFICATION_VOTE : "relatives answer"
  CHANGE_SET ||--o{ CHANGE_CONFIRMATION : "needs"
  CHANGE_SET }o--|| ACCOUNT : "author"
  PERSON ||--o{ MAHRAM_ENTRY : "computed, consented"
  KNOWLEDGE_PAGE ||--o{ REVISION : "history"
  POST ||--|| AUDIENCE : "visible to"
  POST }o--o| PERSON : "about (needs consent)"
  ACCOUNT ||--o{ INBOX_ITEM : "receives"
  ACCOUNT ||--o{ GROWTH_SUGGESTION : "receives"
  ACCOUNT ||--o{ CONTACT_LOG : "logs"
  ACCOUNT ||--o{ PRIVATE_NOTE : "writes 🔒"
  FUND ||--o{ CASE : "P3"
  AUDIT_EVENT }o--|| ACCOUNT : "actor"
```

## 2. Core tables

### 2.1 Identity, invitations and verification

| Table | Key columns | Notes |
|---|---|---|
| `account` | id, status (`active`/`suspended`/`deleted`), tz (IANA), locale, simple_mode, created_at | An account need not have a phone (the personal link starts the session, FR-004). |
| `credential` | id, account_id, kind (`google`/`apple`/`password`/`passkey`/`phone`/`whatsapp_phone`), provider_subject (Google or Apple `sub`; unique per kind), email 🔒, email_verified_at, password_hash (Argon2id), phone_e164 🔒, phone_hash, public_key, verified_at, last_used_at, revoked_at | **MVP v3: `google` and `password`** (D-084, D-088; `apple` designed in, deferred). For Google and Apple only the subject id is stored; for `password` the verified email and the hash. `passkey`, `phone` and `whatsapp_phone` are designed in, **not enabled**. |
| `email_token` | id, credential_id, purpose (`verify`/`reset`), token_hash, expires_at (≤ 1 h for reset), used_at | Single use. Verify links live 72 h. A reset link goes only to a **verified** address, and using it ends every other session. |
| `oauth_flow` | state_hash, provider (`google`), mode (`link`/`signin`), account_id NULL, nonce, code_verifier, expires_at | A Google sign-in in progress (PKCE), ten minutes, deleted on use. The state is also bound to the browser by a short cookie. |
| `rate_event` | bucket, key_hash, at | Sign-in, reset and mail rate limits. Keys (email, IP) are stored only as SHA-256. Events older than a day are pruned. |
| `session` | id, account_id, device_label, created_at, last_seen, revoked_at | Device-bound refresh. Listed in settings with «إنهاء». |
| `device` | id, account_id, push_subscription (Web Push endpoint and keys), platform, standalone (bool), last_seen | Web Push only in the PWA (D-055). |
| `invite` | id, kind (`personal`/`public`/`recovery`), person_record_id NULL, inviter_account_id, invitee_display_name, token_hash, expires_at, used_at, declined_at, attempts | Personal: single use, 14 days, bound to one record; from any node or in bulk (FR-094, ≤ 50 a day per inviter). Public: reusable family link, rate-limited. Recovery: a verified relative's link for a member who lost his Google account (D-080). |
| `verification_case` | id, subject_account_id, method (`personal_invite`/`public_match`/`record_claim`), target_person_id, required_yes (default 2), state (`open`/`verified`/`paused`/`expired`/`rejected`), opened_at, closed_at | FR-002, FR-006, FR-008. A `record_claim` attaches an account to one existing record; it never merges trees (D-071). |
| `verification_vote` | case_id, voter_account_id, answer (`yes`/`dont_know`/`not_him`), at | The claimant never sees voters. One `not_him` pauses the case for the super admin. |
| `role_assignment` | id, account_id, role (`super_admin`/`family_moderator`/`fund_treasurer`/`fund_reviewer`/…), scope_type (`global`/`fund`/`group`), scope_id, granted_by, starts, ends | Roles are data (D-043, FR-091). **One or more active `family_moderator` rows per family group, with no maximum** (D-299, D-304; one active role per account and family, unique partial index; «never the last» is checked by the API under a lock on the family): first the family's creator, then whoever a moderator or the super admin adds (D-085, D-299); he moderates content and has no power over ordinary tree edits. New roles need no schema change. |
| `consent_record` | id, account_id, purpose, notice_version, granted_at, withdrawn_at | PDPL. |
| `block` | blocker_account_id, blocked_account_id, created_at | Silent and **bidirectional in effect** (FR-076): neither sees the other's personal data, posts or activity, and neither can message the other. Lineage is untouched. |

### 2.2 Persons, relations and groups

The design separates **what a source asserted** (records) from **who someone is** (persons), so a wrong link can be undone exactly (D-042).

| Table | Key columns | Notes |
|---|---|---|
| `person` | id, account_id NULL, gender (`m`/`f`), life_status (`alive`/`deceased`/`unknown`), birth (date model), death (date model), birth_estimate_year (derived, never displayed), birthplace, city, phone_e164 🔒, photo_object, bio, occupation, deleted_account (bool) | One logical person (D-062). Field audiences come from `privacy_setting`. `birth_estimate_year` is computed from the generation and used only for prompts (elders, «حيّ أم متوفى؟»). |
| `person_fact_source` | person_id, field, source_id, added_by, at | Who added each fact and from where. |
| `person_record` | id, person_id, source (`user`/`import`/`gedcom`), import_batch_id, legacy_id, created_by, created_at | Every relation points at records. **Several records may point at one person**; linking and unlinking only changes `person_id` here. |
| `identity_link` | id, record_id, from_person_id, to_person_id, actor, reason, at, reverted_at, reverted_by | The history of `person_record.person_id`. Revert replays it backwards with no data loss. |
| `person_name` | person_id, given, family, kunya, nickname, ancestor_names[] (father, grandfather, … as entered or imported), normalised search key | Entered in separate fields (D-061). `ancestor_names` keeps the chain for imported or matched records whose ancestors are not yet persons; once the ancestors exist as persons the chain is derived from relations. |
| `relation` | id, type (`PARENT_OF` · `SPOUSE_OF` · `NURSED_BY`), from_record, to_record, status (`confirmed`/`unconfirmed`/`disputed`), created_by, change_set_id | Stored edges only. Milk father, siblings and in-laws are **derived**. Two persons may be connected by several paths at once (D-045). |
| `relation_source` | relation_id, kind (`member`/`document`/`oral`/`import`), citation, added_by | Every edge keeps its sources. |
| `marriage_event` | relation_id, kind (`contract`/`end`), date (date model), end_reason (`divorce`/`khul`/`death`/`annulment`/`unknown`) | **Consummation is never stored.** Ending a marriage never removes permanent in-law mahram status (D-044). |
| `nursing` | relation_id, nursing_mother_record, child_record, period (date model), conditions_state (`unknown`/`confirmed_by_her`/`confirmed_by_mother`/`recorded`), confirmed_at | A member's milk-mother entry is effective immediately and uses `recorded` (D-158). Historical states retain their meaning (D-031). |
| `kin_group` | id, kind (`tribe`/`fakhdh`/`family`), name, parent_group_id, about_page_id | Classification, separate from biological edges (D-042). |
| `membership` | person_id, group_id, basis (`lineage`/`marriage`/`other`), status, source | A woman can belong to her father's family and, by marriage, her husband's. |
| `date model` (composite) | calendar (`hijri_umq`/`greg`), y, m, d, precision (`exact`/`year`/`approx`/`range`), y_to, source_id | Never fabricate exact dates (E-18). |

### 2.2a Changes, confirmations and growth

| Table | Key columns | Notes |
|---|---|---|
| `change_set` | id, author_account_id, kind, payload_json, reason, source_id, sensitivity (`normal`/`sensitive`), state (`applied`/`pending`/`rejected`/`reverted`), created_at, reverts_change_set_id | Every edit (FR-026). Sensitive edits wait as `pending` and grant nothing. A revert is a new change set. |
| `change_confirmation` | change_set_id, confirmer_account_id, answer, at | The affected person, or two close verified relatives of the affected person. |
| `inbox_item` | id, account_id, kind, object_ref, created_at, read_at, dedupe_key | The primary notification channel (D-055). Permission re-checked on open. |
| `growth_suggestion` | id, account_id, rule_id, object_ref, shown_at, acted_at, dismissed_at, never_again (bool) | One active suggestion per account per day (D-053). Rules live in code with tests. |

### 2.2b Imports (FR-016, FR-093, D-079)

| Table | Key columns | Notes |
|---|---|---|
| `import_batch` | id, kind (`legacy`/`gedcom`), group_id, uploaded_by, file_object 🔒, file_sha256, gedcom_version, encoding, counts_json, state (`preview`/`committed`/`failed`/`rolled_back`), change_set_id, anchor_xref, anchor_person_id, created_at, committed_at, rolled_back_at, purge_after | One import = one change set, committed atomically, reversible as a whole. Same SHA-256 cannot be committed twice into one family. File and staging rows purged 30 days after commit or rollback. |
| `import_item` | batch_id, xref, kind (`INDI`/`FAM`), person_record_id NULL, issues_json | Staging and provenance; `person_record.import_batch_id` and `legacy_id` (the xref) stay after the purge. |
| `import_candidate` | batch_id, xref, person_id, score, decision (`new`/`same`) | Possible duplicates. `same` creates a **pending** `identity_link` (sensitive, FR-026); nothing merges automatically. |

Both parents are imported (`PARENT_OF` from father and mother). Contact details, notes and media in the file are never imported (GEDCOM-IMPORT.md §2).

### 2.3 Knowledge (family, fakhdh and tribe pages: MVP v3; user-facing governance deferred)

| Table | Key columns | Notes |
|---|---|---|
| `knowledge_page` | id, subject_type, subject_id (a `kin_group` or person), current_revision_id | |
| `revision` | id, page_id, author, reason (required), body_json, created_at, reverts_revision_id, hidden_by, hidden_reason | Append-only. A revert is a new revision. Everyone edits (D-043). Kept internally in MVP v3; the user-facing edit log is deferred (FR-022). The moderator can hide a revision (FR-025). |
| `source` | id, kind (`written`/`oral`/`document`), citation, attachment_object, added_by | |
| `narration` | id, subject (field or relation), value, source_ids, chosen (bool), chosen_reason | *Deferred (FR-023).* In MVP v3 a dispute is the relation's `disputed` status plus its sources. |
| `memory_entry` | id, person_id (deceased), author_account_id, text, state (`published`/`objected`/`hidden`), created_at | Written virtues and memories (FR-098). An objection hides the entry until reviewed. |

### 2.4 Feed and occasions

| Table | Key columns | Notes |
|---|---|---|
| `post` | id, author, kind (`text`/`news`/`occasion`), subtype, body, about_person_id, occurs (date model, occasions only), place_text, state (`draft`/`pending_subject_consent`/`published`/`hidden`/`removed`) | News about a person waits for consent (E-07). An occasion is a dated, located post with no RSVP (D-074). `hidden` = hidden by the moderator, reversible. No images in MVP v3. |
| `audience` | post_id (or object ref), type (`self`/`mahrams_women`/`verified`/`close`/`degree`/`group`/`list`), param | Blocks are applied on top of every type. |
| `audience_member` | object_ref, account_id | Materialised for hot feeds. RLS reads it. |
| `reaction`, `saved`, `comment` | post_id, account_id, … | Likes and saves are keyed by post id (never by list position). |
| `content_report` | id, reporter_account_id, object_ref, reason, state (`open`/`dismissed`/`hidden`/`escalated`), handled_by, handled_at | Goes to the family moderator, then the super admin (FR-095). |
| `notification_pref` | account_id, category, push (bool) | Per-category push preference (FR-100); the inbox always receives. |
| `feedback` | id, account_id, kind (`problem`/`idea`/`data_request`), text, attachment_object, state, created_at | FR-096; `data_request` is the PDPL route (FR-075). |
| `occasion`, `rsvp`, `checkin_session` | — | *Deferred (D-076): no calendar, RSVP or check-in in MVP v3.* |

### 2.5 صلة (private to the author; MVP v3 keeps only `private_note`)

| Table | Key columns | Notes |
|---|---|---|
| `contact_log` | id, account_id, person_id, kind (`call`/`visit`/`msg`/`meet`), at | *Deferred (D-076).* |
| `private_note` 🔒 | id, account_id, person_id, text, tags (`sensitive`, `ask_next`) | Never readable by others. Excluded from share text when tagged `sensitive` (D-032). |
| `reminder_pref` | account_id, person_id, frequency_days (0 = off) | *Deferred (D-076).* |

### 2.6 Ihsan and fund (MVP v3, gated by licence and legal review)

| Table | Key columns | Notes |
|---|---|---|
| `fund` | id, group_id, legal_name (living person's triple name), ncnp_licence_no, licence_verified_at, verified_by, status (`draft`/`enabled`/`suspended`) | Naming rule D-023. **Nothing in Ihsan is visible until `status = enabled`**, set by the super admin after the licence and legal review (D-073). |
| `fund_account` | fund_id, purpose (`sadaqa`/`zakat`), bank, iban 🔒 | Zakat only in its own account, where the fund has one. |
| `fund_role` | fund_id, account_id, role (`treasurer`/`reviewer`) | |
| `help_request` 🔒 | id, requester_account_id or referrer, subject_person_id, category, text, identity_visibility, consent_id, state (`received`/`reviewing`/`approved`/`helped`/`closed`/`withdrawn`), purge_after | Treasurer-only. A referral needs the subject's consent before anyone reads it. Withdrawal deletes the narrative. The narrative is purged 90 days after closure (E-08); financial records are kept as the law requires. |
| `case` | id, fund_id, public_title, category, target, raised, state | Anonymised. No identifying fields. |
| `contribution` | id, case_id, account_ref 🔒 (encrypted when `hidden`), purpose, amount_sar, transfer_reference, anonymous_code, visibility (`public`/`beneficiary_only`/`treasurer_only`/`hidden`), state (`declared`/`matched`/`rejected`), matched_by, matched_at | No payment data; the transfer happens at the bank. The donor chooses who sees his name (D-082). With `hidden` the treasurer sees only `anonymous_code`; the account link is encrypted and opened only on a formal legal request by two people, audited. The bank statement still shows the sender to the fund. |
| `receipt` 🔒 | contribution_id, object_ref | *Upload deferred*; the treasurer matches by transfer reference. |
| `disbursement` | id, case_id, amount, approved_by_1, approved_by_2 NULL, approval_note, paid_at | Recorded by the treasurer. Where the fund's rules or the law require a second approval it is recorded here even though the dual-approval screen is deferred (D-073). |
| `anon_thread`, `anon_message` | case_id, side (`helper`/`owner`), text | Identities never exposed to the other side; treasurer reads are audited. |

### 2.7 Privacy and audit

| Table | Key columns | Notes |
|---|---|---|
| `privacy_setting` | person_id, profile_audience, media_audience, messaging_audience, phone_audience, city_audience, lockscreen_hide, quiet_from, quiet_to (unused since D-130: pushes go out at any hour), weekly_digest (deferred) | Audiences: `verified`/`close`/`mahrams_women`/`self`. Defaults (D-046, D-059), equal for men and women: all five `verified`. `mahrams_women` is valid only when the person is a woman (D-060). |
| `mahram_entry` | person_id, other_person_id, basis (`nasab`/`radaa`/`musahara`), rule_id, rule_table_version, state (`computed`/`needs_confirmation`/`confirmed`/`disputed`) | Used for the `mahrams_women` audience of women (D-060). Recomputed when relations or the rule table change. |
| `audit_event` | id, actor, action, object_ref, at, ip_hash | Append-only. Retention to be confirmed with legal. |

## 3. Kinship engine (four layers, D-045)

| Layer | Answers | Inputs | Notes |
|---|---|---|---|
| 1. Lineage | Common ancestors; the blood path; degree | `PARENT_OF` edges | Only `confirmed` edges count for permissions; `unconfirmed` and `disputed` edges are shown as such but grant nothing. |
| 2. Relations | All the ways two persons are related (paternal, maternal, in-law, milk), each with a path and a title | Layer 1 + `SPOUSE_OF`, `NURSED_BY`, marriage events | Returns a **list**, not one answer: two cousins may also be in-laws. |
| 3. Mahram | Mahram or not, with the rule that applied | Layer 2 + the approved rule table (§3.4) | Separate and versioned. Unknowable facts return `needs_confirmation`. |
| 4. Privacy | May viewer V see object O? | Layers 1–3 + settings + blocks + verification state | Kinship never grants access by itself. |

### 3.1 Derived relations
- **Siblings:** share at least one parent (full / paternal / maternal is derived).
- **Milk relations:** the nursing mother's husband at the time of nursing (the milk father, لبن الفحل) and their children are the nursed child's milk relatives. **Only the nursed child and his descendants** become milk relatives of the milk family; his own brothers and parents do not.
- **In-laws:** spouse's parents and ascendants; parent's spouse; child's spouse; spouse's children and descendants. The marriage events decide which are permanent (§3.4).

### 3.2 Path, degree and "close relatives"
- **Path:** shortest path by BFS over parent, child and spouse edges, with milk edges optional. Each step is labelled F (father), M (mother), S (son), D (daughter), B (brother), Z (sister), H (husband), W (wife), and m (milk).
- **Degree** (E-03): the number of parent/child steps on the shortest path **without** spouse or milk edges. A brother is 2, an uncle 3, a first cousin 4.
- **Verified relatives:** persons connected to me by a path of `confirmed` edges, at any depth (D-046), excluding blocked accounts.
- **Close relatives** (D-047): degree ≤ 4; plus spouse, spouse's parents and children, a child's spouse and a parent's spouse; plus confirmed milk relatives at the equivalent degree.

### 3.3 Titles
A rule table maps path signatures to titles in the viewer's perspective, with gendered forms. Examples:

| Path | Title |
|---|---|
| `F,B` | عمّك |
| `M,B` | خالك |
| `F,F,B` | عمّ أبيك |
| `M,Z,S` | ابن خالتك |
| `W,F` | والد زوجتك |
| `mM,S` | أخوك من الرضاعة |
| `F,F,S,S,S` | حفيد عمك (D-123: far relatives through the nearest known one) |

### 3.4 Mahram definition (approved by the owner, D-060)

Mahram (محرم) here means a person one may never marry, permanently, by lineage, marriage or nursing. Temporary prohibitions (e.g. a wife's sister) do **not** make someone a mahram. The table is written from a **woman's** perspective; a man's mahrams are the mirror image (his mother, daughters, sisters, aunts, nieces, and so on).

| # | Basis | A woman's mahrams | Condition | Output |
|---|---|---|---|---|
| N1 | Lineage | Her father and all grandfathers on both sides, however high | — | mahram |
| N2 | Lineage | Her sons and grandsons (sons' and daughters' sons), however low | — | mahram |
| N3 | Lineage | Her brothers (full, paternal or maternal) | — | mahram |
| N4 | Lineage | Her brothers' sons and sisters' sons, and their male descendants | — | mahram |
| N5 | Lineage | Her paternal and maternal uncles, and the uncles of her father, mother and every grandparent | — | mahram |
| N6 | Lineage | Cousins (sons of uncles or aunts) | — | **not** mahram |
| M1 | Marriage | Her husband's father and grandfathers | The marriage contract (even after divorce or death) | mahram |
| M2 | Marriage | Her husband's sons and grandsons from another wife | The marriage contract (even after divorce or death) | mahram |
| M3 | Marriage | Her daughter's husband, and her granddaughter's husband | The contract with the daughter (even after divorce or death) | mahram |
| M4 | Marriage | Her mother's husband (stepfather) and her grandmother's husband | Only if he consummated the marriage with her mother. **A child he has with her mother (or grandmother) establishes it** (D-078). Otherwise the app never asks or stores this | **mahram** with a shared child; otherwise **needs her confirmation** |
| M5 | Marriage | Her sister's husband, her aunt's husband, her husband's brother, nephew or cousin | — | **not** mahram |
| R1 | Nursing | The milk equivalent of every N rule (milk father, milk brothers, milk uncles, milk nephews, milk sons) and the milk equivalent of M1–M4 | **Five separate, complete nursings within the first two years** (the position followed in Saudi Arabia), an active link attested by her or her mother or recorded through the milk-mother flow (D-158) | mahram |
| R2 | Nursing | The same, not yet confirmed by her | — | **needs her confirmation** |

Rules applied to every row:
1. `unconfirmed` or `disputed` edges never produce `mahram`.
2. `needs_confirmation` never grants visibility until she confirms it.
3. A marriage ending never removes M1–M3 or their milk equivalents (D-044).
4. The table is versioned; every `mahram_entry` stores the version that produced it.
5. The definition is used **only for women's privacy**: the `mahrams_women` audience is offered to women and never shown to men (D-060).

### 3.5 Invalidation and caching (D-045)
- Every relation or identity-link change increments a **graph version** for the affected connected component, in the same transaction.
- Derived results (paths, audiences, mahram entries, reach counts) carry the graph version they were computed from. A result with an older version is **never served**: it is recomputed, or the request falls back to the database.
- Whether to precompute ancestors (e.g. a closure table) or relations is decided by Spike A measurements, not in advance.

## 4. Visibility algorithm (sketch)

```text
canView(viewer, object, field):
  if object.owner == viewer: return true
  if blocked(viewer, owner) or blocked(owner, viewer): return field == 'lineage_basic' ? lineageVisible(viewer, owner) : false
  if field == 'lineage_basic': return lineageVisible(viewer, owner)          // name, father, position
  if not owner.registered: return false                                       // D-050: minimum lineage only
  aud = setting(owner, field)                                                // profile, media, messaging, phone, city
  switch aud:
    self:           return false
    verified:       return kinship.connectedConfirmed(viewer, owner)          // any depth, confirmed edges only
    close:          return kinship.isClose(viewer, owner)                     // D-047
    mahrams_women:  return (viewer.gender == 'f' and kinship.connectedConfirmed(viewer, owner))
                           or mahram(owner, viewer) == 'mahram'               // D-060, owner is a woman
lineageVisible(viewer, owner) = viewer.verified and kinship.connectedConfirmed(viewer, owner)
// Then object-specific rules: help requests (treasurer only), private notes (author only), pending changes (grant nothing).
```

The real implementation is table-driven and covered by the policy test matrix (`SOLUTION-ARCHITECTURE.md` §7).

## 6. MVP v3.0 and this model (D-069 to D-081)

The tables above already carry the v3 changes: Google, Apple and email credentials (§2.1, D-084), family moderator role (§2.1), imports (§2.2b), memories (§2.3), occasion posts, reports, notification preferences and feedback (§2.4), private notes only (§2.5), the gated fund with donor visibility and treasurer records (§2.6), and mahram rule M4 (§3.4). Deferred tables are marked *Deferred* and must not become dependencies of MVP code. Not added, by decision: in-app fund custody, public aid identity, automatic cross-tree merge, contact log or reminders. The migrations that exist are only those in `services/api/migrations/` (so far: identity and tree, sign-in, profile with `privacy_setting`, `change_set` and `nursing`, kinship with `person.component_id`, `kin_graph` and `marriage_event`, imports with `import_batch`, `import_candidate`, `identity_link` and `change_confirmation`); everything else here is design.

## 7. Historical lineage research (internal, 2026-11-13)

Migration `018_lineage_research.sql` adds an independent graph of entities, claims,
evidence, source-page checkpoints, places, review history and cited profile
revisions. The live kin_group/member/person model above is unchanged.
See [ADR-0022](ADR-0022-lineage-research.md) for the contract mapping and integrity
rules and [CLI runbook](../../tools/lineage-research/README.md) for local trials.
Research claims cannot grant kinship, membership, mahram status or visibility.

## 8. Qurba Games (migration 022, D-113 to D-117)

| Table | Holds | Notes |
|---|---|---|
| `game_round` | One scored round: person, account, game, mode (solo, challenge, guest), seed, score, detail, `score_pi` (0–1000 index at the time), `client_id` | `client_id` unique per person, so an offline round sent twice is stored once |
| `game_setting` | Per person: `results_audience`, `champions_opt_in` (null until asked), `accept_challenges` | Defaults by D-117 |
| `game_challenge` | From person/account, to person, game, seed, both round ids, guest token hash, guest score and time, `guest_imported`, `expires_at` | A guest's round is copied into `game_round` when he joins through the invitation |
| `game_congrats` | From, to, week | Primary key keeps it to once a week per pair |

Indices (game, ability, overall), champions, branches and age bands are computed on request from `game_round` (`services/api/src/games/scoring.ts`); nothing is stored about relatives' standing.

## 9. Help identity and timeline reactions (migrations 029–030, 2026-11-17)

| Table / column | Holds | Rule |
|---|---|---|
| `direct_help_payment.show_name` | Whether the helper lets the person in need see his name | Default false: «فاعل خير من أقاربك»; never shown to others |
| `timeline_reaction` | (share id, account id) | One «أعجبني» per member per card; only members who may see the card |
| `timeline_comment` | Share id, author account, body, time | Visible with the card; the author deletes his own |

## 10. Conversations and general needs (migration 031, D-124)

| Table | Holds | Rule |
|---|---|---|
| `need_request` | A general need: kind (job, qard hasan, lift, other), a line, optional note, audience (close or verified), `show_name`, state (open, met, closed) | No amount and no repayment is ever recorded (D-124). At most five open per member |
| `message_thread` | One conversation about one subject: `context` (direct bill, need, gathering) and its id, the owner side and the other side, and whether each side shows his name | Started only by the side that does not own the subject, and only if he may see it; one per helper per subject |
| `thread_message` | Body (1–1000 characters), sender, time | Read only by the two sides; one inbox notice a day per conversation, without names |
| `thread_read` | When each side last read the conversation | For «رسائلي» counts |

## 11. Removal, import agreement and challenge starts (migrations 032–034, D-128, D-129)

| Change | Holds | Rule |
|---|---|---|
| `person.removed_at`, `person.removed_by` | When a person was removed from the tree and by whom | Set only by an applied `remove_person` change; his relations and membership are deleted, the record is kept for the history. Registered people and people with children cannot be removed |
| `import_candidate.agree` | How many names of the nasab agree with the tree person (1 + depth) | 4 or more, with one match on each side, links without asking |
| `game_challenge.to_started_at`, `game_challenge.guest_started_at` | When the challenged relative (or the guest) started the round | A second start after 20 seconds is refused (`challenge_started`) |


## 12. Release of 2026-11-18 (migrations 035–038, D-135 to D-144)

| Change | Holds | Rule |
|---|---|---|
| `game_round.rules` | The rules version of a round (1 before the fixed times, 2 now) | Scores, champions, abilities and challenges read only `rules = 2`; older rounds are kept and still count for achievements (D-136) |
| `knowledge_page.person_id` (and `group_id` nullable) | A person's biography as a knowledge page with revisions | A page belongs to a family or to a person, never both; one per person (D-139) |
| `chat_link` | A family's or a branch's WhatsApp group link | Only `https://chat.whatsapp.com/…`; one per family and branch head; family link set by moderators, branch link by a member of that line (D-142) |
| `ops_check` | Each backup, off-site copy and restore test result (counts and sizes only) | Written by the server jobs through `ops-cli.js record`; late after 26 h (backups) or 35 days (restore test) (D-137) |

The Excel import (D-144) adds no table: a checked table is converted to the GEDCOM model and stored in `import_batch` like a .ged file (its `file_name` keeps the .xlsx or .csv name).

## 13. Owner's notes of 2026-11-18 evening (migrations 039–040, D-146 to D-149)

| Change | Holds | Rule |
|---|---|---|
| `privacy_setting.*_audience` nullable, no default | null = the default for the person's sex: verified for men, mahrams and women for women | D-147; existing women's rows that only held the old default were reset to null |
| `privacy_setting.kunya_public` | A woman shows her kunya in the tree to those who do not see her name | D-147; only in the tree views, never in search |
| `identity_link.fill_facts` | Complete the tree person from the imported one when the link is applied | D-149; only what the tree lacks, never a member's facts |

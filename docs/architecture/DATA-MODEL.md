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
| `credential` | id, account_id, kind (`passkey`/`phone`/`whatsapp_phone`), phone_e164 🔒, phone_hash, public_key, verified_at, last_used_at, revoked_at | E.164 numbers, international accepted (D-051). `whatsapp_phone` is designed in, **not enabled**. A phone number re-registered by someone else revokes the old credential (recycling). |
| `session` | id, account_id, device_label, created_at, last_seen, revoked_at | Device-bound refresh. Listed in settings with «إنهاء». |
| `device` | id, account_id, push_subscription (Web Push endpoint and keys), platform, standalone (bool), last_seen | Web Push only in the PWA (D-055). |
| `invite` | id, kind (`personal`/`public`), person_record_id NULL, inviter_account_id, invitee_display_name, token_hash, expires_at, used_at, attempts | Personal: single use, 14 days, bound to one record. Public: reusable family link, rate-limited. |
| `verification_case` | id, subject_account_id, method (`personal_invite`/`public_match`/`record_claim`), target_person_id, required_yes (default 2), state (`open`/`verified`/`paused`/`expired`/`rejected`), opened_at, closed_at | FR-002, FR-006, FR-008. |
| `verification_vote` | case_id, voter_account_id, answer (`yes`/`dont_know`/`not_him`), at | The claimant never sees voters. One `not_him` pauses the case for the super admin. |
| `role_assignment` | id, account_id, role (`super_admin`/`fund_treasurer`/`fund_reviewer`/…), scope_type (`global`/`fund`/`group`), scope_id, granted_by, starts, ends | Roles are data (D-043, FR-091). New roles need no schema change. |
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
| `nursing` | relation_id, nursing_mother_record, child_record, period (date model), conditions_state (`unknown`/`confirmed_by_her`/`confirmed_by_mother`), confirmed_at | Milk kinship counts only after her (or her mother's) confirmation (D-031). |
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

### 2.3 Knowledge (Wikipedia-style, P2)

| Table | Key columns | Notes |
|---|---|---|
| `knowledge_page` | id, subject_type, subject_id (a `kin_group` or person), current_revision_id | |
| `revision` | id, page_id, author, reason (required), body_json, created_at, reverts_revision_id | Append-only. A revert is a new revision. Everyone edits (D-043). |
| `source` | id, kind (`written`/`oral`/`document`), citation, attachment_object, added_by | |
| `narration` | id, subject (field or relation), value, source_ids, chosen (bool), chosen_reason | A dispute keeps every narration (FR-023). |

### 2.4 Feed and calendar

| Table | Key columns | Notes |
|---|---|---|
| `post` | id, author, kind (`tweet`/`news`/`event`), subtype, body, about_person_id, state (`draft`/`pending_subject_consent`/`published`/`removed`) | News about a person waits for consent (E-07). |
| `audience` | post_id (or object ref), type (`self`/`mahrams_women`/`verified`/`close`/`degree`/`group`/`list`), param | Blocks are applied on top of every type. |
| `audience_member` | object_ref, account_id | Materialised for hot feeds. RLS reads it. |
| `reaction`, `saved`, `comment` | post_id, account_id, … | Likes and saves are keyed by post id (never by list position). |
| `occasion`, `rsvp` | id, kind, starts (date model), host_person_id, audience / occasion_id, account_id, answer | |
| `checkin_session` | occasion_id, code_hash, opens, closes (≤ 2 h) | "Around me" without location (E-16). |

### 2.5 صلة (private to the author)

| Table | Key columns | Notes |
|---|---|---|
| `contact_log` | id, account_id, person_id, kind (`call`/`visit`/`msg`/`meet`), at | |
| `private_note` 🔒 | id, account_id, person_id, text, tags (`sensitive`, `ask_next`) | Never readable by others. Excluded from share text when tagged `sensitive` (D-032). |
| `reminder_pref` | account_id, person_id, frequency_days (0 = off) | `next_due = last contact + frequency`. |

### 2.6 Ihsan and fund

| Table | Key columns | Notes |
|---|---|---|
| `fund` | id, legal_name (living person's triple name), ncnp_licence_no, status | Naming rule D-023. |
| `fund_account` | fund_id, purpose (`sadaqa`/`zakat`), bank, iban 🔒 | Kept separate. |
| `fund_role` | fund_id, account_id, role (`treasurer`/`reviewer`) | |
| `help_request` 🔒 | id, requester_account_id or referrer, subject_person_id, category, text, identity_visibility, consent_id, state, purge_after | Treasurer-only. Purged 90 days after closure (E-08). |
| `case` | id, fund_id, public_title, category, target, raised, state | Anonymised. No identifying fields. |
| `contribution` | id, case_id, account_id, purpose, amount_sar, visibility (`named`/`treasurer_only`/`anonymous`), state (`declared`/`matched`/`rejected`) | No payment data. |
| `receipt` 🔒 | contribution_id, object_ref | |
| `disbursement` | id, case_id, amount, approved_by_1, approved_by_2, paid_at | Two signatures above the threshold. |
| `anon_thread`, `anon_message` | case_id, side (`donor`/`owner`), text | Identities never exposed. |

### 2.7 Privacy and audit

| Table | Key columns | Notes |
|---|---|---|
| `privacy_setting` | person_id, profile_audience, media_audience, messaging_audience, phone_audience, city_audience, lockscreen_hide, quiet_from, quiet_to, weekly_digest | Audiences: `verified`/`close`/`mahrams_women`/`self`. Defaults (D-046, D-059), equal for men and women: all five `verified`. `mahrams_women` is valid only when the person is a woman (D-060). |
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
| M4 | Marriage | Her mother's husband (stepfather) and her grandmother's husband | Only if he consummated the marriage with her mother; the app never asks or stores this | **needs her confirmation** |
| M5 | Marriage | Her sister's husband, her aunt's husband, her husband's brother, nephew or cousin | — | **not** mahram |
| R1 | Nursing | The milk equivalent of every N rule (milk father, milk brothers, milk uncles, milk nephews, milk sons) and the milk equivalent of M1–M4 | **Five separate, complete nursings within the first two years** (the position followed in Saudi Arabia), confirmed by her or her mother | mahram |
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


## MVP v3.0 model delta (2026-11-12)

Release scope is governed by `docs/product/MVP-V3-SCOPE.md` and D-069–076. Before implementation, reconcile the existing schema with: family-scoped content moderator (not tree editor gate), aid case with consent/withdrawal and confidentiality, case-status transitions, confidential helper/case-owner communication, licensed family-fund identity, external contribution reference and donor audience settings, treasurer audit records, and text occasion post with date/place but no RSVP. Preserve global person graph, maternal/in-law/milk edges, status/source, reversible sensitive edits, verified-link permissions and women-only mahram audience. Do not add in-app fund custody, public aid identity, cross-tree automatic merge or a contact-log/reminder model as an MVP dependency. Exact table/field migrations require engineering review and data-policy tests; this note is a scope constraint, not a claim that migrations exist.


### MVP v3.0 amendment: GEDCOM import (D-077)

Model GEDCOM import batches and source cross-references (INDI/FAM), provenance, candidate matches and recoverable/atomic writes; map child/parent and spouse links without assuming paternal-only trees. Preserve source encoding/Unicode handling, avoid automatic merging and protect living-person fields. The exact supported GEDCOM versions/tags must be recorded in the implementation spec.

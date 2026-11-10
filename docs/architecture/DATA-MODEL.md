# Data Model and Kinship Engine

Logical model for PostgreSQL 16. Names are indicative. Each module owns its tables (see `SOLUTION-ARCHITECTURE.md` §4).

- **Identifiers:** UUID v7 for all primary keys.
- **Timestamps:** `timestamptz`, stored in UTC.
- **Sensitive columns:** marked 🔒 and envelope-encrypted (ADR-0011).

## 1. Entity overview

```mermaid
erDiagram
  ACCOUNT ||--o| PERSON : "linked to (approved claim)"
  ACCOUNT ||--o{ GUARDIANSHIP : "guards"
  PERSON ||--o{ RELATION : "from"
  PERSON ||--o{ RELATION : "to"
  RELATION ||--o{ RELATION_CLAIM : "proposed by"
  PERSON }o--|| FAMILY_SPACE : "home space"
  FAMILY_SPACE }o--o| FAKHDH : "belongs to"
  FAKHDH }o--|| TRIBE : "belongs to"
  FAMILY_SPACE ||--o{ SPACE_ROLE : "editors / owner"
  PERSON ||--o{ PERSON_NAME : "name forms"
  PERSON ||--o{ PRIVACY_SETTING : "chooses"
  PERSON ||--o{ MAHRAM_ENTRY : "computed, consented"
  KNOWLEDGE_PAGE ||--o{ REVISION : "history"
  REVISION }o--o{ SOURCE : "cites"
  KNOWLEDGE_PAGE ||--o{ NARRATION : "alternatives"
  POST ||--|| AUDIENCE : "visible to"
  POST ||--o{ REACTION : ""
  POST ||--o{ COMMENT : "congratulations"
  POST }o--o| PERSON : "about (needs consent)"
  ACCOUNT ||--o{ CONTACT_LOG : "logs"
  ACCOUNT ||--o{ PRIVATE_NOTE : "writes 🔒"
  ACCOUNT ||--o{ REMINDER_PREF : "per relative"
  OCCASION ||--o{ RSVP : ""
  FUND ||--o{ FUND_ACCOUNT : "sadaqa / zakat"
  FUND ||--o{ CASE : ""
  CASE ||--o{ CONTRIBUTION : ""
  CONTRIBUTION ||--o| RECEIPT : "🔒"
  CASE ||--o{ DISBURSEMENT : "two signatures"
  HELP_REQUEST ||--o| CASE : "becomes"
  ACCOUNT ||--o{ CONSENT_RECORD : ""
  AUDIT_EVENT }o--|| ACCOUNT : "actor"
```

## 2. Core tables

### 2.1 Identity

| Table | Key columns | Notes |
|---|---|---|
| `account` | id, phone_e164 (unique), status, tz (IANA), locale, simple_mode, created_at | One account per phone. `phone_e164` is hashed for lookups and encrypted at rest. |
| `device` | id, account_id, push_token, platform, last_seen | Push tokens only. |
| `guardianship` | guardian_account_id, ward_person_id, scope, consent_id, starts, ends | For elders and minors. Every action is audited. |
| `invite` | id, person_id, inviter_account_id, token_hash, expires_at, used_at | Single use, 14 days, bound to one person. |
| `consent_record` | id, account_id, purpose, notice_version, granted_at, withdrawn_at | PDPL. |

### 2.2 Kinship

| Table | Key columns | Notes |
|---|---|---|
| `person` | id, family_space_id, gender (`m`/`f`), is_living, birth (date model), death (date model), account_id NULL | People who are not users exist too (data minimised, E-06). |
| `person_name` | person_id, given, father_given, grandfather_given, family, kunya, form (`full`/`kunya`/`bint`) | `displayName` is decided by the policy layer. |
| `relation` | id, type (`PARENT_OF` · `SPOUSE_OF` · `MILK_MOTHER_OF`), from_person, to_person, starts, ends, status (`confirmed`/`pending`/`disputed`), evidence | Stored edges only. Milk father, siblings and in-laws are **derived**. |
| `relation_claim` | id, relation_id, claimant_account_id, state, decided_by, reason | Two-witness verification (FR-018) adds `witness` rows. |
| `same_person_link` | person_a, person_b, state | Links duplicates across spaces without merging them (E-10). |
| `date model` (composite) | calendar (`hijri_umq`/`greg`), y, m, d, precision (`exact`/`year`/`approx`/`range`), y_to, source_id | Never fabricate exact dates (E-18). |

### 2.3 Knowledge (Wikipedia-style)

| Table | Key columns | Notes |
|---|---|---|
| `tribe`, `fakhdh`, `family_space` | id, name, parent, about_page_id | `family_space` is also the governance unit. |
| `space_role` | space_id, account_id, role (`owner`/`editor`/`moderator`) | |
| `knowledge_page` | id, subject_type, subject_id, current_revision_id | |
| `revision` | id, page_id, author, reason (required), body_json, created_at, reverts_revision_id | Append-only. A revert is a new revision. |
| `source` | id, kind (`written`/`oral`/`document`), citation, attachment_object, added_by | |
| `narration` | id, subject (field or relation), value, source_ids, chosen (bool), chosen_reason | A dispute keeps every narration (FR-023). |

### 2.4 Feed and calendar

| Table | Key columns | Notes |
|---|---|---|
| `post` | id, author, kind (`tweet`/`news`/`event`), subtype, body, about_person_id, state (`draft`/`pending_subject_consent`/`published`/`removed`) | News about a person waits for consent (E-07). |
| `audience` | post_id (or object ref), type (`self`/`mahrams_women`/`confirmed`/`degree`/`space`/`tribe`/`list`), param | |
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
| `privacy_setting` | person_id, account_visibility (`mahrams_women`/`confirmed`/`space`), name_form, lockscreen_hide, quiet_from, quiet_to, weekly_digest | Defaults for women: `mahrams_women`, `bint`. |
| `mahram_entry` | woman_person_id, other_person_id, basis (`nasab`/`radaa`/`musahara`), rule_id, rule_table_version, state (`computed`/`needs_confirmation`/`confirmed`/`disputed`) | Stored only with her consent (D-031). |
| `audit_event` | id, actor, action, object_ref, at, ip_hash | Append-only. Kept 5 years (to be confirmed). |

## 3. Kinship engine

### 3.1 Derived relations
From the three stored edge types:

- **Siblings:** share at least one parent (full / paternal / maternal is derived).
- **Milk relations:** a milk mother's husband (at the time of nursing) is the milk father. Children of the milk mother or milk father are milk siblings.
- **In-laws:**
  - spouse's parents
  - parent's spouse
  - child's spouse
  - spouse's children

### 3.2 Path and degree
- **Path:** shortest path by BFS over parent, child and spouse edges, with milk edges optional. Each step is labelled F (father), M (mother), S (son), D (daughter), B (brother), Z (sister), H (husband), W (wife), and m (milk).
- **Degree** (E-03): the number of parent/child steps on the shortest path **without** spouse or milk edges. For example, a brother is 2 and a first cousin is 4. In-law and milk relatives are scopes, not degrees.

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

### 3.4 Mahram guidance: rule table (to be approved by a scholar)

Rules are evaluated **from a woman's perspective** over paths. This draft must be reviewed and versioned before use (D-031). Each rule returns `mahram`, `not_mahram` or `needs_confirmation`.

| Basis | Rule (draft) | Output |
|---|---|---|
| Lineage | Male ascendants (father, grandfathers) | mahram |
| Lineage | Male descendants (sons, grandsons) | mahram |
| Lineage | Brothers and their male descendants (nephews) | mahram |
| Lineage | Sisters' male descendants | mahram |
| Lineage | Brothers of any ascendant (paternal and maternal uncles, including great-uncles) | mahram |
| Lineage | Cousins (sons of uncles or aunts) | not_mahram |
| Marriage | Husband's father and ascendants; husband's sons and descendants | mahram |
| Marriage | Daughter's husband (son-in-law) | mahram |
| Marriage | Mother's husband (stepfather): requires the marriage to have been consummated, a fact the app must not store | needs_confirmation |
| Marriage | Aunt's husband; sister's husband | not_mahram |
| Milk | The equivalent of each lineage rule through a milk relation that the woman (or her mother) has confirmed as meeting the approved conditions (number and age of nursings) | mahram |
| Milk | The same, but not yet confirmed by her | needs_confirmation |

`needs_confirmation` rows are never used to grant visibility until the woman confirms them.

## 4. Visibility algorithm (sketch)

```text
canView(viewer, object):
  if object.owner == viewer: return true
  a = audience(object)
  switch a.type:
    self:            return false
    mahrams_women:   return viewer.gender == 'f' (and is a confirmed relative)
                     or viewer in confirmed mahram_entry(owner)
    confirmed:       return kinship.connected(viewer, owner, confirmedOnly=true)
    degree(n):       return kinship.degree(viewer, owner) <= n
    space:           return viewer.space == owner.space
    tribe:           return viewer.tribe == owner.tribe
    list:            return viewer in a.members
  // Then apply object-specific overrides: minors, help requests (treasurer only), private notes (author only).
```

The real implementation is table-driven and covered by the policy test matrix (`SOLUTION-ARCHITECTURE.md` §7).

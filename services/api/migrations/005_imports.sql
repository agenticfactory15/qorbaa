-- 005: GEDCOM import (FR-093, D-079, GEDCOM-IMPORT.md, DATA-MODEL §2.2b) and the confirmation of sensitive edits (FR-026).

alter table person
  add column death_calendar text check (death_calendar in ('hijri_umq', 'greg')),
  add column death_year int,
  add column death_precision text check (death_precision in ('exact', 'year', 'approx', 'range'));

-- One import = one change set, committed atomically, reversible as a whole. The raw file is never stored: only the parsed
-- staging model, which holds no contact details, notes or media (they are counted, not read). Staging is purged 30 days
-- after commit or rollback.
create table import_batch (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('legacy', 'gedcom')),
  uploaded_by uuid not null references account (id),
  component_id uuid,
  file_sha256 text not null,
  file_name text,
  gedcom_version text,
  encoding text not null,
  encoding_confirmed boolean not null default false,
  counts_json jsonb not null default '{}',
  staging jsonb,
  state text not null default 'preview' check (state in ('preview', 'committed', 'failed', 'rolled_back', 'discarded')),
  change_set_id uuid references change_set (id),
  anchor_xref text,
  anchor_person_id uuid references person (id),
  created_at timestamptz not null default now(),
  committed_at timestamptz,
  rolled_back_at timestamptz,
  purge_after timestamptz
);
create index import_batch_uploader on import_batch (uploaded_by, state);
alter table person_record add constraint person_record_import_fk foreign key (import_batch_id) references import_batch (id);

-- Possible duplicates against people already in the family (decided per pair; nothing merges automatically).
create table import_candidate (
  batch_id uuid not null references import_batch (id) on delete cascade,
  xref text not null,
  person_id uuid not null references person (id),
  decision text not null default 'new' check (decision in ('new', 'same')),
  primary key (batch_id, xref, person_id)
);

-- Identity links (D-042): the history of person_record.person_id. Linking a record to an existing person is sensitive
-- (FR-026): pending until confirmed, and it grants nothing until then. Revert replays it backwards with no data loss.
create table identity_link (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references person_record (id),
  from_person_id uuid not null references person (id),
  to_person_id uuid not null references person (id),
  change_set_id uuid references change_set (id),
  actor uuid references account (id),
  reason text,
  state text not null default 'pending' check (state in ('pending', 'applied', 'rejected', 'reverted')),
  at timestamptz not null default now(),
  applied_at timestamptz,
  reverted_at timestamptz,
  reverted_by uuid references account (id)
);

-- Who confirmed or declined a sensitive edit: the affected person if registered, otherwise two close verified relatives.
create table change_confirmation (
  change_set_id uuid not null references change_set (id),
  confirmer_account_id uuid not null references account (id),
  answer text not null check (answer in ('yes', 'no')),
  at timestamptz not null default now(),
  primary key (change_set_id, confirmer_account_id)
);
alter table change_set add column target_person_id uuid references person (id);

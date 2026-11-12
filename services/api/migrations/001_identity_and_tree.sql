-- 001: the first tables of DATA-MODEL §2.1 and §2.2 needed by the personal invitation (UX-SPEC §8.1, FR-002).
-- Kinship computations are not here: they wait for the owner's approval of Spike A (D-058).

create table account (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  tz text not null default 'Asia/Riyadh',
  locale text not null default 'ar',
  simple_mode boolean not null default false,
  created_at timestamptz not null default now()
);

-- Only a hash of the session token is stored; the token itself lives in an httpOnly cookie.
create table session (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  token_hash text not null unique,
  device_label text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  revoked_at timestamptz
);

create table kin_group (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('tribe', 'fakhdh', 'family')),
  name text not null,
  parent_group_id uuid references kin_group (id)
);

create table person (
  id uuid primary key default gen_random_uuid(),
  account_id uuid unique references account (id),
  gender text not null check (gender in ('m', 'f')),
  life_status text not null default 'unknown' check (life_status in ('alive', 'deceased', 'unknown')),
  created_at timestamptz not null default now()
);

-- Names in separate fields (D-061). search_key is the normalised given name (@qurba/arabic).
create table person_name (
  person_id uuid primary key references person (id) on delete cascade,
  given text not null,
  family text,
  kunya text,
  nickname text,
  ancestor_names text[] not null default '{}',
  search_key text not null
);
create index person_name_search on person_name (search_key);

-- Records point at persons; relations point at records (D-042, reversible identity links).
create table person_record (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  source text not null check (source in ('user', 'import', 'gedcom')),
  import_batch_id uuid,
  legacy_id text,
  created_by uuid references account (id),
  created_at timestamptz not null default now()
);
create index person_record_person on person_record (person_id);

create table relation (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('PARENT_OF', 'SPOUSE_OF', 'NURSED_BY')),
  from_record uuid not null references person_record (id),
  to_record uuid not null references person_record (id),
  status text not null default 'confirmed' check (status in ('confirmed', 'unconfirmed', 'disputed')),
  created_by uuid references account (id),
  change_set_id uuid,
  created_at timestamptz not null default now()
);
create index relation_to on relation (to_record, type);
create index relation_from on relation (from_record, type);

create table membership (
  person_id uuid not null references person (id),
  group_id uuid not null references kin_group (id),
  basis text not null check (basis in ('lineage', 'marriage', 'other')),
  status text not null default 'active',
  primary key (person_id, group_id)
);

-- Personal invitation: single use, 14 days, bound to one record, at most 3 father's-name attempts.
create table invite (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('personal', 'public')),
  person_record_id uuid references person_record (id),
  inviter_account_id uuid not null references account (id),
  invitee_display_name text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  declined_at timestamptz,
  attempts int not null default 0,
  created_at timestamptz not null default now()
);

create table verification_case (
  id uuid primary key default gen_random_uuid(),
  subject_account_id uuid not null references account (id),
  method text not null check (method in ('personal_invite', 'public_match', 'record_claim')),
  target_person_id uuid not null references person (id),
  required_yes int not null default 2,
  state text not null check (state in ('open', 'verified', 'paused', 'expired', 'rejected')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);

-- The in-app inbox is the primary notification channel (D-055); items are shown by a later screen.
create table inbox_item (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  kind text not null,
  object_ref text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  dedupe_key text,
  unique (account_id, dedupe_key)
);

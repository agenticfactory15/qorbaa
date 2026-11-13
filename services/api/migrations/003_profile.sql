-- 003: profile completion after verification (FR-007, D-064) and the privacy settings it shows (D-046, D-059, D-060).
-- Every edit is a change set (FR-026, D-042): who, when, what, and reversible.

-- Date model, minimal for MVP v3: calendar + year + precision (never fabricate exact dates, E-18).
alter table person
  add column birth_calendar text check (birth_calendar in ('hijri_umq', 'greg')),
  add column birth_year int,
  add column birth_precision text check (birth_precision in ('exact', 'year', 'approx', 'range')),
  add column city text,
  add column phone_e164 text check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  add check ((birth_year is null) = (birth_calendar is null));

-- Audiences: verified (default) / close / mahrams_women (women only, D-060) / self. Same defaults for men and women.
-- A missing row means every default. The full settings screen comes later; profile completion sets phone and city.
create table privacy_setting (
  person_id uuid primary key references person (id) on delete cascade,
  profile_audience text not null default 'verified',
  media_audience text not null default 'verified',
  messaging_audience text not null default 'verified',
  phone_audience text not null default 'verified',
  city_audience text not null default 'verified',
  updated_at timestamptz not null default now(),
  check (profile_audience in ('verified', 'close', 'mahrams_women', 'self')),
  check (media_audience in ('verified', 'close', 'mahrams_women', 'self')),
  check (messaging_audience in ('verified', 'close', 'mahrams_women', 'self')),
  check (phone_audience in ('verified', 'close', 'mahrams_women', 'self')),
  check (city_audience in ('verified', 'close', 'mahrams_women', 'self'))
);

-- Edit log (DATA-MODEL §2.2a). Sensitive edits wait as pending and grant nothing.
create table change_set (
  id uuid primary key default gen_random_uuid(),
  author_account_id uuid references account (id),
  kind text not null,
  payload_json jsonb not null default '{}',
  reason text,
  sensitivity text not null default 'normal' check (sensitivity in ('normal', 'sensitive')),
  state text not null default 'applied' check (state in ('applied', 'pending', 'rejected', 'reverted')),
  reverts_change_set_id uuid references change_set (id),
  created_at timestamptz not null default now()
);
alter table relation add constraint relation_change_set_fk foreign key (change_set_id) references change_set (id);

-- Nursing details (DATA-MODEL §2.2): milk kinship counts only after her (or her mother's) confirmation (D-031).
create table nursing (
  relation_id uuid primary key references relation (id) on delete cascade,
  conditions_state text not null default 'unknown' check (conditions_state in ('unknown', 'confirmed_by_her', 'confirmed_by_mother')),
  confirmed_at timestamptz
);

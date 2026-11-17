-- 027: family history (D-118 §5), text only. Dated events of a family or branch page, exact or approximate, Hijri or
-- Gregorian, each with its source and an optional link to a person. Edited like the pages (every change keeps the
-- previous version with its author and reason); removing keeps the row. Sharing in the timeline is optional (#32).
create table family_event (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references kin_group (id),
  author_account_id uuid not null references account (id),
  title text not null check (length(title) between 3 and 120),
  body text check (body is null or length(body) <= 2000),
  calendar text not null check (calendar in ('hijri_umq', 'greg')),
  year int not null,
  month int check (month is null or month between 1 and 12),
  day int check (day is null or day between 1 and 30 and month is not null),
  approx boolean not null default false,
  source text not null check (length(source) between 3 and 300),
  url text check (url is null or length(url) <= 300),
  person_id uuid references person (id),
  removed_at timestamptz,
  removed_by uuid references account (id),
  removed_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index family_event_group on family_event (group_id, year);
create table family_event_version (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references family_event (id),
  author_account_id uuid not null references account (id),
  reason text not null check (length(reason) between 3 and 300),
  before jsonb,
  created_at timestamptz not null default now()
);
alter table timeline_share drop constraint timeline_share_source_kind_check;
alter table timeline_share add constraint timeline_share_source_kind_check check (source_kind in ('memory', 'group_about', 'family_event'));

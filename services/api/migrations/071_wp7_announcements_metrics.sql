-- WP7 (Decision 4 / R7.4 / ADR-4): family-wide announcements and privacy-preserving daily app metrics.
create table if not exists family_announcement (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references family_app (id) on delete cascade,
  kin_group_id uuid not null references kin_group (id),
  author_account_id uuid not null references account (id),
  body text not null check (char_length(body) between 1 and 500),
  recipient_count int not null default 0 check (recipient_count >= 0),
  created_at timestamptz not null default now()
);
create index if not exists family_announcement_app_created on family_announcement (app_id, created_at desc);

create table if not exists family_app_daily_metric (
  app_id uuid not null references family_app (id) on delete cascade,
  day date not null default current_date,
  invite_opens int not null default 0 check (invite_opens >= 0),
  installs int not null default 0 check (installs >= 0),
  onboarding_complete int not null default 0 check (onboarding_complete >= 0),
  primary key (app_id, day)
);

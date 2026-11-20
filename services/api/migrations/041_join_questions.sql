create table join_challenge (
  token_hash text primary key,
  claimant_key text not null unique,
  target_person_id uuid not null references person (id) on delete cascade,
  subject_account_id uuid references account (id) on delete cascade,
  claimed_name jsonb not null,
  questions text[] not null check (cardinality(questions) between 1 and 3),
  attempts int not null default 0 check (attempts between 0 and 6),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);
create index join_challenge_expiry on join_challenge (expires_at);

create table personal_invite_join_evidence (
  joined_person_id uuid primary key references person(id) on delete cascade,
  invite_id uuid not null unique,
  inviter_account_id uuid not null references account(id) on delete cascade,
  joined_account_id uuid not null unique references account(id) on delete cascade,
  family_id uuid not null references kin_group(id) on delete cascade,
  joined_at timestamptz not null default now(),
  check (inviter_account_id <> joined_account_id)
);
create index personal_invite_join_evidence_family_inviter_time
  on personal_invite_join_evidence(family_id, inviter_account_id, joined_at);

-- Owner's report (2026-11-24): a wife who joined through her own family stayed «لم تنضم بعد» on her husband's tree,
-- and he was never told. When a member joins, a relative who recorded the same person in another tree is asked
-- once whether they are the same person. Answering «نعم» adds the existing family reference of D-171 (no merge,
-- reversible); «لا» closes the question. Nothing is linked without the answer (D-042).
create table family_link_suggestion (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),     -- the record in the asker's tree
  candidate_id uuid not null references person (id),  -- the member who joined in another family
  family_id uuid not null references kin_group (id),  -- the member's lineage family
  account_id uuid not null references account (id),   -- who is asked
  created_at timestamptz not null default now(),
  answer text check (answer in ('yes', 'no')),
  answered_at timestamptz,
  unique (person_id, candidate_id, account_id),
  check (person_id <> candidate_id)
);

create index family_link_suggestion_open on family_link_suggestion (account_id) where answer is null;

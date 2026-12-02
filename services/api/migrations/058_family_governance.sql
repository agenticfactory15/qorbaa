-- Family governance (#152, D-216–D-225): one policy per family, stored whole and versioned. A version is never edited:
-- a change writes the next version. A family without a row follows the «مرنة» template (D-225: existing families start
-- flexible). Governance requests keep the version they were filed under and are re-checked before they are executed.
create table family_policy (
  family_id uuid not null references kin_group (id),
  version int not null check (version >= 1),
  mode text not null check (mode in ('flexible', 'balanced', 'conservative', 'custom')),
  rules jsonb not null,
  author_account_id uuid references account (id),
  effective_at timestamptz not null default now(),
  primary key (family_id, version)
);

create function family_policy_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'family_policy is append-only';
end $$;
create trigger family_policy_no_update before update or delete on family_policy for each row execute function family_policy_append_only();

-- A tree operation waiting for approval. The operation is a known kind run by its own service when approved; the
-- arguments are what the author sent, re-validated by that service at execution.
create table gov_request (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references kin_group (id),
  policy_version int not null,
  families jsonb not null default '[]',          -- every affected family with the version read there: [{family, version}]
  category text not null,
  approval text not null check (approval in ('TWO_RELATIVES', 'MODERATOR_APPROVAL')),
  op text not null,
  args jsonb not null,
  target_person_id uuid references person (id),
  summary jsonb not null default '{}',           -- what the reviewer reads: the change in words, no private values
  author_account_id uuid not null references account (id),
  idempotency_key text not null,
  state text not null default 'pending' check (state in ('pending', 'executing', 'applied', 'rejected', 'withdrawn', 'failed')),
  failure text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
-- The same request sent again while it waits is the same request (a resend never counts as a second approval).
create unique index gov_request_once on gov_request (author_account_id, idempotency_key) where state in ('pending', 'executing');
create index gov_request_family_pending on gov_request (family_id) where state = 'pending';
create index gov_request_author on gov_request (author_account_id, created_at desc);

create table gov_vote (
  request_id uuid not null references gov_request (id),
  account_id uuid not null references account (id),
  answer text not null check (answer in ('yes', 'no')),
  as_moderator boolean not null default false,
  at timestamptz not null default now(),
  primary key (request_id, account_id)
);

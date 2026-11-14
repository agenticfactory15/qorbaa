-- 020: enabling an existing family fund through its treasurer (#31). The fund may already exist outside Qurba: members
-- name its treasurer, three different verified members confirm him, he accepts, and only then he holds the role and can
-- enable the fund in Qurba and add other treasurers (who accept too). No money moves, no bank link (D-022, D-100).
create table fund_nomination (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references kin_group (id),
  fund_id uuid references fund (id),
  nominee_person_id uuid not null references person (id),
  nominee_account_id uuid not null references account (id),
  nominated_by uuid not null references account (id),
  -- 'family': named by a member, needs three confirmations; 'treasurer': added by an enabled treasurer, needs acceptance only.
  via text not null check (via in ('family', 'treasurer')),
  nominee_answer text not null default 'pending' check (nominee_answer in ('pending', 'accepted', 'declined')),
  state text not null default 'open' check (state in ('open', 'granted', 'declined', 'closed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index fund_nomination_open on fund_nomination (group_id, nominee_person_id) where state = 'open';

-- One answer per member account per nomination, kept on the server (a repeated tap changes nothing).
create table fund_nomination_vote (
  nomination_id uuid not null references fund_nomination (id) on delete cascade,
  account_id uuid not null references account (id),
  answer text not null check (answer in ('confirm', 'not_him')),
  at timestamptz not null default now(),
  primary key (nomination_id, account_id)
);

-- The summary every verified member sees once the fund is enabled. Entered by a treasurer, shown as entered by hand
-- (nothing here is verified against a bank).
alter table fund
  add column balance_sar numeric(14, 2),
  add column contributions_sar numeric(14, 2),
  add column disbursements_sar numeric(14, 2),
  add column figures_as_of date,
  add column figures_source text check (length(figures_source) <= 200),
  add column figures_updated_at timestamptz,
  add column figures_updated_by uuid references account (id);

-- Direct help without the fund (#31): a member shares a bill (for example electricity) with the relatives he chooses, one
-- relative says he will pay it outside Qurba, and the requester confirms it was paid. Qurba never pays, never verifies a
-- payment, and never claims a bill is paid until the requester says so. The bill number is encrypted at rest.
create table direct_help (
  id uuid primary key default gen_random_uuid(),
  component_id uuid,
  requester_account_id uuid not null references account (id),
  requester_person_id uuid not null references person (id),
  biller text not null check (length(biller) between 2 and 60),
  ref_ct bytea not null, ref_iv bytea not null, ref_tag bytea not null,
  amount_sar numeric(12, 2) not null check (amount_sar > 0),
  audience text not null check (audience in ('close', 'verified')),
  state text not null default 'open' check (state in ('open', 'pledged', 'declared_paid', 'confirmed', 'withdrawn')),
  helper_account_id uuid references account (id),
  pledged_at timestamptz,
  declared_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index direct_help_open on direct_help (component_id, state);

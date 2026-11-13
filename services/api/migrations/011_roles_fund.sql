-- 011: roles as data (FR-091, D-043, D-070, D-085), the platform admin's audit and step-up (FR-090),
-- and Ihsan with the licensed family fund (FR-060–065, D-021–D-023, D-073, D-082, D-089).

create table role_assignment (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  role text not null check (role in ('super_admin', 'family_moderator', 'fund_treasurer', 'fund_reviewer')),
  scope_type text not null check (scope_type in ('global', 'group', 'fund')),
  scope_id uuid,
  granted_by uuid references account (id),
  starts timestamptz not null default now(),
  ends timestamptz
);
-- Exactly one active moderator per family (D-070).
create unique index one_moderator_per_family on role_assignment (scope_id) where role = 'family_moderator' and ends is null;
create index role_lookup on role_assignment (account_id, role) where ends is null;

-- Every admin, moderator and treasurer action, and every read of a confidential case (FR-064, FR-090).
create table audit_log (
  id bigserial primary key,
  actor_account_id uuid references account (id),
  action text not null,
  object_ref text,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
alter table session add column stepped_up_at timestamptz;

-- The fund. Nothing in Ihsan is visible to members until status = 'enabled', set by the super admin (D-073, D-089).
create table fund (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references kin_group (id),
  component_id uuid,
  legal_name text not null,
  ncnp_licence_no text,
  licence_verified_at timestamptz,
  verified_by uuid references account (id),
  status text not null default 'draft' check (status in ('draft', 'enabled', 'suspended')),
  created_at timestamptz not null default now(),
  check (status <> 'enabled' or (ncnp_licence_no is not null and licence_verified_at is not null))
);
create unique index one_fund_per_group on fund (group_id) where status <> 'suspended';

-- Bank accounts; the IBAN is encrypted at rest. Zakat only in its own account (D-023).
create table fund_account (
  fund_id uuid not null references fund (id),
  purpose text not null check (purpose in ('sadaqa', 'zakat')),
  bank text not null,
  iban_ct bytea not null, iban_iv bytea not null, iban_tag bytea not null,
  primary key (fund_id, purpose)
);

-- Help requests: confidential, treasurer-only; a referral is unreadable until its subject consents (D-024, FR-063).
create table help_request (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references fund (id),
  requester_account_id uuid not null references account (id),
  subject_person_id uuid not null references person (id),
  category text not null check (category in ('debt', 'bills', 'orphan', 'services', 'empowerment')),
  text_ct bytea, text_iv bytea, text_tag bytea,
  consent_by_subject text not null default 'not_needed' check (consent_by_subject in ('not_needed', 'pending', 'given', 'refused')),
  state text not null default 'received' check (state in ('received', 'reviewing', 'approved', 'helped', 'closed', 'withdrawn', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  purge_after timestamptz
);
create table help_request_event (
  id bigserial primary key,
  request_id uuid not null references help_request (id) on delete cascade,
  state text not null,
  at timestamptz not null default now()
);

-- A case on the needs board: anonymised, no identifying fields (FR-060).
create table fund_case (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references fund (id),
  request_id uuid references help_request (id),
  public_title text not null check (length(public_title) between 3 and 120),
  category text not null check (category in ('debt', 'bills', 'orphan', 'services', 'empowerment')),
  target_sar numeric(12, 2) not null check (target_sar > 0),
  state text not null default 'open' check (state in ('open', 'funded', 'closed')),
  created_by uuid references account (id),
  created_at timestamptz not null default now()
);

-- Contributions are declared by the donor after his own bank transfer; the app never moves money (D-022).
-- With visibility 'hidden' the account is stored only encrypted and the treasurer sees the anonymous code (D-082).
create table contribution (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references fund_case (id),
  account_id uuid references account (id),
  account_ct bytea, account_iv bytea, account_tag bytea,
  purpose text not null check (purpose in ('sadaqa', 'zakat')),
  amount_sar numeric(12, 2) not null check (amount_sar > 0),
  transfer_reference text not null check (length(transfer_reference) between 3 and 60),
  anonymous_code text not null unique,
  visibility text not null check (visibility in ('public', 'beneficiary_only', 'treasurer_only', 'hidden')),
  state text not null default 'declared' check (state in ('declared', 'matched', 'rejected')),
  matched_by uuid references account (id),
  matched_at timestamptz,
  created_at timestamptz not null default now(),
  check ((visibility = 'hidden') = (account_id is null and account_ct is not null))
);

-- Payments out, recorded by the treasurer; a second approval is recorded where the fund's rules require it (D-073).
create table disbursement (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references fund_case (id),
  purpose text not null check (purpose in ('sadaqa', 'zakat')),
  amount_sar numeric(12, 2) not null check (amount_sar > 0),
  approved_by_1 uuid not null references account (id),
  approved_by_2 uuid references account (id),
  approval_note text,
  paid_at timestamptz not null default now()
);

-- Confidential messages between a helper and the case owner, relayed without names (FR-062).
create table anon_thread (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references fund_case (id),
  helper_account_id uuid not null references account (id),
  created_at timestamptz not null default now(),
  unique (case_id, helper_account_id)
);
create table anon_message (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references anon_thread (id) on delete cascade,
  side text not null check (side in ('helper', 'owner')),
  body text not null check (length(body) between 1 and 1000),
  at timestamptz not null default now()
);

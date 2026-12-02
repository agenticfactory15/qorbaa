-- Fund governance (#152 phase 3, D-221 to D-224). Independent of the family's governance: a policy per family (it exists
-- before the fund does), versioned and append-only. «family»: the family nominates the first treasurer with three
-- confirmations (the existing #31 path); «moderator»: the family's moderator (or the super admin) designates him. The
-- nominee always accepts. Spending is «dual» by default; «single» exists but is refused unless the deployment allows it.
create table fund_policy (
  family_id uuid not null references kin_group (id),
  version int not null check (version >= 1),
  selection text not null check (selection in ('family', 'moderator')),
  approval text not null check (approval in ('dual', 'single')),
  author_account_id uuid references account (id),
  effective_at timestamptz not null default now(),
  primary key (family_id, version)
);
create function fund_policy_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'fund_policy is append-only';
end $$;
create trigger fund_policy_no_update before update or delete on fund_policy for each row execute function fund_policy_append_only();

-- A treasurer designated by the moderator (balanced and conservative, or custom).
alter table fund_nomination drop constraint fund_nomination_via_check;
alter table fund_nomination add constraint fund_nomination_via_check check (via in ('family', 'treasurer', 'moderator'));

-- Spending (D-222): a request, an independent approval, then the record of the transfer made outside Qurba. The ledger
-- changes only at the record, once. The approval mode is the one in force when the request was filed.
create table disbursement_request (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references fund (id),
  case_id uuid not null references fund_case (id),
  purpose text not null check (purpose in ('sadaqa', 'zakat')),
  amount_sar numeric(12, 2) not null check (amount_sar > 0),
  note text check (note is null or length(note) <= 300),
  mode text not null check (mode in ('dual', 'single')),
  policy_version int not null default 0,
  requested_by uuid not null references account (id),
  state text not null default 'pending' check (state in ('pending', 'approved', 'recorded', 'rejected', 'cancelled')),
  approved_by uuid references account (id),
  approved_at timestamptz,
  decided_by uuid references account (id),
  recorded_by uuid references account (id),
  recorded_at timestamptz,
  transfer_ref text check (transfer_ref is null or length(transfer_ref) <= 80),
  reason text check (reason is null or length(reason) <= 300),
  created_at timestamptz not null default now()
);
create index disbursement_request_fund on disbursement_request (fund_id, created_at desc);
alter table disbursement add column request_id uuid unique references disbursement_request (id);

-- A change of a fund's bank account after activation (D-223): started by a treasurer who re-authenticated, approved by
-- another authorized account in the dual mode. Both versions are kept sealed; the current account stays until applied.
create table fund_account_change (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references fund (id),
  purpose text not null check (purpose in ('sadaqa', 'zakat')),
  bank text not null check (length(bank) between 1 and 60),
  iban_ct bytea not null, iban_iv bytea not null, iban_tag bytea not null,
  old_bank text,
  old_ct bytea, old_iv bytea, old_tag bytea,
  mode text not null check (mode in ('dual', 'single')),
  requested_by uuid not null references account (id),
  state text not null default 'pending' check (state in ('pending', 'applied', 'rejected', 'cancelled')),
  decided_by uuid references account (id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index fund_account_change_open on fund_account_change (fund_id, purpose) where state = 'pending';

-- Treasurer succession (D-224): who started it, why, and whose role ended. Records stay attributed to their authors.
create table fund_succession (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references fund (id),
  previous_account_id uuid not null references account (id),
  reason text not null check (reason in ('death', 'resignation', 'term_end')),
  started_by uuid not null references account (id),
  started_at timestamptz not null default now()
);

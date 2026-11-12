-- 006: privacy policy (D-046, D-047, D-059, D-060, NFR-020), silent block (FR-076), aggregate contact taps (D-081).

-- Silent block: the blocked person is not told; bidirectional in effect; lineage links are untouched.
create table block (
  blocker_account_id uuid not null references account (id),
  blocked_account_id uuid not null references account (id),
  created_at timestamptz not null default now(),
  primary key (blocker_account_id, blocked_account_id),
  check (blocker_account_id <> blocked_account_id)
);
create index block_blocked on block (blocked_account_id);

-- Audit of block and unblock (FR-076 acceptance: "Block and unblock audited"). Visible to the super admin only.
create table block_audit (
  id bigserial primary key,
  blocker_account_id uuid not null references account (id),
  blocked_account_id uuid not null references account (id),
  action text not null check (action in ('block', 'unblock')),
  at timestamptz not null default now()
);

-- D-081: taps on «اتصل» and «واتساب», counted per day in aggregate only. No person, no account: never a score of anyone.
create table metric_daily (
  day date not null default current_date,
  key text not null,
  count bigint not null default 0,
  primary key (day, key)
);

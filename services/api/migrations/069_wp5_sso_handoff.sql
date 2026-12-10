-- WP5 (ADR-2): single-use cross-origin SSO handoff tickets (reuses 057 hashed-ticket + challenge pattern).
create table sso_handoff_ticket (
  ticket_hash text primary key,
  challenge_hash text not null,
  account_id uuid not null references account (id) on delete cascade,
  target_origin text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  failed_attempts int not null default 0,
  created_at timestamptz not null default now()
);

create index sso_handoff_cleanup_idx on sso_handoff_ticket (expires_at, consumed_at);

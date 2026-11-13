-- 012: reports and moderation (FR-025, FR-095, D-070, D-085), feedback and data-rights requests (FR-096, FR-075),
-- and the legal opening of a hidden donor by two people (D-082).

create table content_report (
  id uuid primary key default gen_random_uuid(),
  reporter_account_id uuid not null references account (id),
  object_type text not null check (object_type in ('post', 'comment', 'memory', 'about')),
  object_id uuid not null,
  component_id uuid,
  reason text not null check (length(reason) between 3 and 500),
  state text not null default 'open' check (state in ('open', 'dismissed', 'hidden', 'escalated')),
  handled_by uuid references account (id),
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_account_id, object_type, object_id)
);
create index content_report_queue on content_report (component_id, state);

create table feedback (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  kind text not null check (kind in ('problem', 'idea', 'data_request')),
  text text not null check (length(text) between 5 and 3000),
  state text not null default 'open' check (state in ('open', 'answered')),
  answer text,
  answered_by uuid references account (id),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);

create table legal_disclosure (
  id uuid primary key default gen_random_uuid(),
  contribution_id uuid not null references contribution (id),
  reason text not null check (length(reason) between 10 and 1000),
  requested_by uuid not null references account (id),
  approved_by uuid references account (id),
  requested_at timestamptz not null default now(),
  opened_at timestamptz,
  check (approved_by is null or approved_by <> requested_by)
);
alter table account add column suspended_reason text;

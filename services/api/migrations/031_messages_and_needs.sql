-- D-124: messaging only where two sides talk about one thing (a help request, a general need, a gathering), never a
-- general mailbox; and general needs (a job, a qard hasan, a lift…) with no money recorded in Qurba.

create table need_request (
  id uuid primary key default gen_random_uuid(),
  component_id uuid,
  requester_account_id uuid not null references account (id),
  requester_person_id uuid not null references person (id),
  kind text not null check (kind in ('job', 'loan', 'transport', 'other')),
  title text not null check (char_length(title) between 3 and 120),
  note text check (note is null or char_length(note) <= 500),
  audience text not null check (audience in ('close', 'verified')),
  show_name boolean not null default false,
  state text not null default 'open' check (state in ('open', 'met', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index need_request_open on need_request (component_id, state);

create table message_thread (
  id uuid primary key default gen_random_uuid(),
  context text not null check (context in ('direct', 'need', 'gathering')),
  context_id uuid not null,
  -- the side that owns the subject (the one in need, the organiser) and the side that wrote first
  owner_account_id uuid not null references account (id),
  other_account_id uuid not null references account (id),
  owner_named boolean not null default false,
  other_named boolean not null default false,
  created_at timestamptz not null default now(),
  unique (context, context_id, other_account_id)
);
create index message_thread_owner on message_thread (owner_account_id);
create index message_thread_other on message_thread (other_account_id);

create table thread_message (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references message_thread (id) on delete cascade,
  from_account_id uuid not null references account (id),
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index thread_message_thread on thread_message (thread_id, created_at);

create table thread_read (
  thread_id uuid not null references message_thread (id) on delete cascade,
  account_id uuid not null references account (id),
  read_at timestamptz not null default now(),
  primary key (thread_id, account_id)
);

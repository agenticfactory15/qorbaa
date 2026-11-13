-- 013: Web Push (FR-036, D-055) and notification preferences by category (FR-100).
-- The inbox stays the primary channel; push is a content-free nudge to open it. Payloads never carry personal data.

create table device (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  standalone boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

-- Categories: joins (invitations and joins), news, comments (comments and reactions), corrections (confirmations,
-- claims, corrections), aid (aid requests). Missing row = push on. The inbox always receives.
create table notification_pref (
  account_id uuid not null references account (id),
  category text not null check (category in ('joins', 'news', 'comments', 'corrections', 'aid')),
  push boolean not null,
  primary key (account_id, category)
);

-- Every inbox item queues one push attempt; the worker decides (preferences, quiet hours, rate) and sends.
create table push_outbox (
  id bigserial primary key,
  account_id uuid not null references account (id),
  kind text not null,
  created_at timestamptz not null default now(),
  state text not null default 'queued' check (state in ('queued', 'sent', 'skipped', 'failed')),
  reason text,
  done_at timestamptz
);
create index push_outbox_queue on push_outbox (state, created_at);

create function queue_push() returns trigger language plpgsql as $$
begin
  insert into push_outbox (account_id, kind) values (new.account_id, new.kind);
  return new;
end $$;
create trigger inbox_item_push after insert on inbox_item for each row execute function queue_push();

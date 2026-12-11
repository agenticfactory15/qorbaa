-- WP5 (ADR-4): selected primary app, device app binding, dual-lane push_outbox routing, and SA8 exception audit.
alter table account add column if not exists selected_app_id uuid references family_app (id) on delete set null;

alter table device add column if not exists app_id uuid references family_app (id) on delete set null;
create index if not exists device_account_app on device (account_id, app_id);

alter table push_outbox add column if not exists lane text not null default 'ordinary' check (lane in ('ordinary', 'announcement'));
create index if not exists push_outbox_lane_queued on push_outbox (lane, created_at) where state = 'queued';

create or replace function queue_push() returns trigger language plpgsql as $$
begin
  insert into push_outbox (account_id, kind, lane)
  values (new.account_id, new.kind, case when new.kind = 'family_announcement' then 'announcement' else 'ordinary' end);
  return new;
end $$;

create table if not exists onboarding_push_exception (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id) on delete cascade,
  app_id uuid not null references family_app (id) on delete cascade,
  reason text not null check (reason in ('unsupported', 'provider_error', 'accessibility_barrier')),
  user_agent_family text,
  created_at timestamptz not null default now()
);
create index if not exists onboarding_push_exception_app on onboarding_push_exception (app_id, created_at);

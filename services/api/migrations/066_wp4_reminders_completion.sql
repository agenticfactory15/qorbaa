-- WP4 (D-273(6), C6): extend relative declarations to 8 categories + 'complete', and add closable/reopenable account reminders.
alter table relative_declaration drop constraint if exists relative_declaration_category_check;
alter table relative_declaration add constraint relative_declaration_category_check
  check (category in ('brothers', 'sisters', 'spouse', 'children', 'paternal_uncles', 'paternal_aunts', 'maternal_uncles', 'maternal_aunts'));

alter table relative_declaration drop constraint if exists relative_declaration_state_check;
alter table relative_declaration add constraint relative_declaration_state_check
  check (state in ('none', 'unknown', 'complete'));

create table if not exists account_reminder_state (
  account_id uuid not null references account (id) on delete cascade,
  reminder_key text not null check (length(reminder_key) between 1 and 64),
  state text not null check (state in ('closed', 'open')),
  updated_at timestamptz not null default now(),
  primary key (account_id, reminder_key)
);

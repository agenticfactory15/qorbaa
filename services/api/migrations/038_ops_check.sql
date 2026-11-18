-- #81 (owner, 2026-11-18): the results of the server's backups and restore tests, written by those jobs themselves
-- (ops-cli.js record), so the platform admin sees real results, never a default. Counts and sizes only: no data.
create table ops_check (
  id bigserial primary key,
  kind text not null check (kind in ('backup', 'offsite', 'restore_test')),
  ok boolean not null,
  at timestamptz not null default now(),
  bytes bigint,
  tables int,
  note text check (length(note) <= 300)
);
create index ops_check_kind_at on ops_check (kind, at desc);

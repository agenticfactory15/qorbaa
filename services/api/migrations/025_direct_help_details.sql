-- 025: direct help without the fund, after the owner's review (notes 8–10, 25, 26; D-120).
-- The requester may hide his name from relatives («أحد أقاربك»), explain the need briefly, and give his household size
-- and the orphans in it. A bill may be paid in parts: each payment the helper declares is answered by the requester as
-- received, partly received (with the amount) or not received; what is still owed is shown and others may take it.
alter table direct_help add column show_name boolean not null default false;
alter table direct_help add column note text check (note is null or length(note) <= 300);
alter table direct_help add column household int check (household is null or household between 1 and 40);
alter table direct_help add column orphans int check (orphans is null or orphans between 0 and 40);
alter table direct_help add column received_sar numeric(12, 2) not null default 0 check (received_sar >= 0);
-- Bills made before 025 showed the requester's name; they keep doing so (no change for what relatives already saw).
update direct_help set show_name = true;

create table direct_help_payment (
  id uuid primary key default gen_random_uuid(),
  help_id uuid not null references direct_help (id),
  helper_account_id uuid not null references account (id),
  declared_sar numeric(12, 2) not null check (declared_sar > 0),
  answer text not null default 'pending' check (answer in ('pending', 'received', 'partial', 'not_received')),
  received_sar numeric(12, 2) check (received_sar is null or received_sar >= 0),
  declared_at timestamptz not null default now(),
  answered_at timestamptz
);
create unique index direct_help_one_pending on direct_help_payment (help_id) where answer = 'pending';

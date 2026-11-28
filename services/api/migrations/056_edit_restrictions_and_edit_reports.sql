-- Edit restrictions (owner-approved, ticket #147): a family moderator may limit what a member edits in HIS family's data.
-- Append-only: rows are never deleted; the only allowed update is lifting a restriction once. The restricted member is never
-- told and the row is never exposed through any member endpoint. 'family' = himself and his direct family, 'self' = own facts.
create table edit_restriction (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  family_id uuid not null references kin_group (id),
  level text not null check (level in ('family', 'self')),
  reason text not null check (length(reason) between 3 and 500),
  imposed_by uuid not null references account (id),
  imposed_at timestamptz not null default now(),
  lifted_by uuid references account (id),
  lifted_at timestamptz,
  check ((lifted_by is null) = (lifted_at is null))
);
create unique index edit_restriction_active on edit_restriction (account_id, family_id) where lifted_at is null;
create index edit_restriction_family on edit_restriction (family_id) where lifted_at is null;

create function edit_restriction_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'edit_restriction is append-only'; end if;
  if old.lifted_at is not null or new.lifted_at is null or new.lifted_by is null
     or (new.id, new.account_id, new.family_id, new.level, new.reason, new.imposed_by, new.imposed_at)
        is distinct from (old.id, old.account_id, old.family_id, old.level, old.reason, old.imposed_by, old.imposed_at) then
    raise exception 'edit_restriction is append-only: it may only be lifted, once';
  end if;
  return new;
end $$;
create trigger edit_restriction_append_only before update or delete on edit_restriction
  for each row execute function edit_restriction_append_only();

-- Reports on edits (ticket #147): a report about an executed change goes to the moderators of the change's family.
alter table content_report drop constraint if exists content_report_object_type_check;
alter table content_report add constraint content_report_object_type_check check (object_type in ('post', 'comment', 'memory', 'about', 'account', 'message', 'change'));
alter table content_report add column report_kind text check (report_kind in ('correction', 'abuse'));
alter table content_report add column family_id uuid references kin_group (id);
create index content_report_family on content_report (family_id, state) where family_id is not null;

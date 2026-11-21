alter table kin_group add column invite_created_by uuid references account(id) on delete set null;
alter table kin_group add column invite_about_revision_id uuid references revision(id) on delete set null;

-- Keep all previously shared names assigned to the same family, including after a rename.
create table family_invite_name (
  slug text primary key check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$'),
  group_id uuid not null references kin_group(id) on delete cascade
);

insert into family_invite_name(slug, group_id)
select lower(invite_slug), id from kin_group where invite_slug is not null;

update kin_group g set invite_created_by = (
  select actor_account_id from audit_log
  where action = 'family.invite_slug_create' and object_ref = 'family:' || g.id::text
    and actor_account_id is not null order by id limit 1
) where g.invite_slug is not null;

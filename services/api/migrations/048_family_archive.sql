alter table kin_group add column archived_at timestamptz;
create index membership_group_id on membership (group_id);

-- Keep the original memberships and account associations for controlled recovery.
create table archived_family_membership (
  archive_group_id uuid not null references kin_group (id),
  group_id uuid not null references kin_group (id),
  person_id uuid not null references person (id),
  basis text not null,
  status text not null,
  previous_account_id uuid references account (id),
  previous_component_id uuid,
  primary key (archive_group_id, group_id, person_id)
);
create index archived_family_membership_person on archived_family_membership (person_id);

-- A request that started before an archive cannot add an archived family or person afterward.
create function membership_group_active() returns trigger language plpgsql as $$
begin
  perform 1 from kin_group where id = new.group_id and archived_at is null for key share;
  if not found then
    raise foreign_key_violation using message = 'Membership requires an active group';
  end if;
  perform 1 from person where id = new.person_id and removed_at is null for key share;
  if not found then
    raise foreign_key_violation using message = 'Membership requires an active person';
  end if;
  return new;
end $$;

create trigger membership_group_active before insert or update of group_id, person_id on membership
  for each row execute function membership_group_active();

-- Archived people retain their source relations for history, outside the live graph.
create or replace view person_link as
  select fp.person_id as a, tp.person_id as b
    from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
    join person a on a.id = fp.person_id and a.removed_at is null
    join person b on b.id = tp.person_id and b.removed_at is null
   where r.status = 'confirmed'
     and not (r.type = 'SPOUSE_OF' and exists (select 1 from marriage_event e where e.relation_id = r.id and e.kind = 'end'))
     and not (r.type = 'NURSED_BY' and not exists (select 1 from nursing n where n.relation_id = r.id and n.conditions_state <> 'unknown'));

-- WP0-access Stage 1 (D-275, C0.3): additive nullable family_id columns + safe backfill from single unambiguous active
-- lineage family on family-service rows. Zero mutations to person.component_id or relation rows; ambiguous or non-lineage stay NULL.

alter table post add column if not exists family_id uuid references kin_group (id);
create index if not exists post_family_feed on post (family_id, state, published_at desc) where family_id is not null;

alter table gathering add column if not exists family_id uuid references kin_group (id);
create index if not exists gathering_family on gathering (family_id, created_at desc) where family_id is not null;

alter table direct_help add column if not exists family_id uuid references kin_group (id);
create index if not exists direct_help_family on direct_help (family_id, state) where family_id is not null;

alter table timeline_share add column if not exists family_id uuid references kin_group (id);
create index if not exists timeline_share_family on timeline_share (family_id, shared_at desc) where withdrawn_at is null and family_id is not null;

with lineage_fam as (
  select m.person_id, (array_agg(g.id))[1] as family_id
    from membership m
    join person p on p.id = m.person_id and p.removed_at is null
    join kin_group g on g.id = m.group_id
   where m.basis = 'lineage'
     and m.status = 'active'
     and g.kind = 'family'
     and g.merged_into is null
     and g.archived_at is null
   group by m.person_id
  having count(*) = 1
)
update post p
   set family_id = lf.family_id
  from lineage_fam lf
 where p.family_id is null
   and p.author_person_id = lf.person_id;

with lineage_fam as (
  select m.person_id, (array_agg(g.id))[1] as family_id
    from membership m
    join person p on p.id = m.person_id and p.removed_at is null
    join kin_group g on g.id = m.group_id
   where m.basis = 'lineage'
     and m.status = 'active'
     and g.kind = 'family'
     and g.merged_into is null
     and g.archived_at is null
   group by m.person_id
  having count(*) = 1
)
update gathering g
   set family_id = lf.family_id
  from lineage_fam lf
 where g.family_id is null
   and g.organizer_person_id = lf.person_id;

with lineage_fam as (
  select m.person_id, (array_agg(g.id))[1] as family_id
    from membership m
    join person p on p.id = m.person_id and p.removed_at is null
    join kin_group g on g.id = m.group_id
   where m.basis = 'lineage'
     and m.status = 'active'
     and g.kind = 'family'
     and g.merged_into is null
     and g.archived_at is null
   group by m.person_id
  having count(*) = 1
)
update direct_help d
   set family_id = lf.family_id
  from lineage_fam lf
 where d.family_id is null
   and d.requester_person_id = lf.person_id;

with lineage_acc as (
  select p.account_id, (array_agg(g.id))[1] as family_id
    from person p
    join membership m on m.person_id = p.id
    join kin_group g on g.id = m.group_id
   where p.account_id is not null
     and p.removed_at is null
     and m.basis = 'lineage'
     and m.status = 'active'
     and g.kind = 'family'
     and g.merged_into is null
     and g.archived_at is null
   group by p.account_id
  having count(*) = 1
)
update timeline_share ts
   set family_id = case
     when ts.source_kind = 'group_about' then (
       select g.id
         from kin_group g
        where g.id = ts.source_id
          and g.kind = 'family'
          and g.merged_into is null
          and g.archived_at is null
        limit 1
     )
     else la.family_id
   end
  from lineage_acc la
 where ts.family_id is null
   and ts.author_account_id = la.account_id;

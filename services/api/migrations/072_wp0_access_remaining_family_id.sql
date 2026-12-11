-- WP0-access Stage 2–5 & U-5(c): additive nullable family_id columns + safe deterministic backfill on need_request and
-- content_report, plus dropping legacy NOT NULL on gathering.component_id so gathering writes scope by family_id.
-- Zero mutations to person.component_id or relation rows; ambiguous or non-lineage rows remain NULL.

alter table gathering alter column component_id drop not null;

alter table need_request add column if not exists family_id uuid references kin_group (id);
create index if not exists need_request_family on need_request (family_id, state) where family_id is not null;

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
update need_request nr
   set family_id = lf.family_id
  from lineage_fam lf
 where nr.family_id is null
   and nr.requester_person_id = lf.person_id;

alter table content_report add column if not exists family_id uuid references kin_group (id);
create index if not exists content_report_family_queue on content_report (family_id, state) where family_id is not null;

update content_report cr
   set family_id = p.family_id
  from post p
 where cr.family_id is null
   and cr.object_type = 'post'
   and cr.object_id = p.id
   and p.family_id is not null;

update content_report cr
   set family_id = p.family_id
  from comment c
  join post p on p.id = c.post_id
 where cr.family_id is null
   and cr.object_type = 'comment'
   and cr.object_id = c.id
   and p.family_id is not null;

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
update content_report cr
   set family_id = lf.family_id
  from memory_entry me
  join lineage_fam lf on lf.person_id = me.person_id
 where cr.family_id is null
   and cr.object_type = 'memory'
   and cr.object_id = me.id;

update content_report cr
   set family_id = g.id
  from kin_group g
 where cr.family_id is null
   and cr.object_type = 'about'
   and cr.object_id = g.id
   and g.kind = 'family'
   and g.merged_into is null
   and g.archived_at is null;

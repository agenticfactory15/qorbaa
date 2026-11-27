-- «التعديلات» in «عائلتي»: a read-only family timeline built on change_set. Status alone does not prove that a change
-- was executed (an import cancel marks a never-applied proposal 'reverted'; a moderator removal marks earlier removal
-- requests 'applied'), so execution is recorded explicitly: when the change took effect and in which family.
alter table change_set add column executed_at timestamptz;
alter table change_set add column family_id uuid references kin_group (id);
create index change_set_family_executed on change_set (family_id, executed_at desc, id desc) where executed_at is not null;

-- Old rows: only those with explicit evidence of execution and of a single provable family. A normal-sensitivity change
-- is created as applied inside the same transaction that did the work, so created_at is its execution time. The person
-- must belong to exactly one active family today. Removals (membership gone) count only when the moderator's family is
-- in the payload. Everything else (identity links, imports, reverted rows, pending ones) is left out: no guessing.
with ev as (
  select cs.id,
         case when cs.kind = 'person.remove' and cs.payload_json->>'family' ~ '^[0-9a-f-]{36}$' then (cs.payload_json->>'family')::uuid end as explicit_family,
         coalesce(cs.target_person_id,
                  case when cs.payload_json->>'node' ~ '^[0-9a-f-]{36}$' then (cs.payload_json->>'node')::uuid end,
                  case when cs.payload_json->>'person' ~ '^[0-9a-f-]{36}$' then (cs.payload_json->>'person')::uuid end) as person
    from change_set cs
   where cs.state = 'applied' and cs.sensitivity = 'normal' and cs.executed_at is null and cs.reverts_change_set_id is null
     and (cs.kind like 'relative.add\_%' or cs.kind in ('relative.set_mother', 'relative.link_milk_mother', 'person.facts', 'person.remove', 'profile.name_details', 'profile.birth')
          or cs.kind like 'profile.add\_%')
), fam as (
  select ev.id, ev.explicit_family,
         (select case when count(*) = 1 then min(m.group_id::text)::uuid end
            from membership m join kin_group g on g.id = m.group_id and g.kind = 'family' and g.archived_at is null and g.merged_into is null
           where m.person_id = ev.person and m.status = 'active') as only_family
    from ev
)
update change_set cs set executed_at = cs.created_at, family_id = coalesce(fam.explicit_family, fam.only_family)
  from fam where cs.id = fam.id and coalesce(fam.explicit_family, fam.only_family) is not null;

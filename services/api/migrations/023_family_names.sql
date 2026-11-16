-- 023: one family, however its name is written (owner's note 21, 2026-11-16): «آل دخيل» = «الدخيل» = «ال دخيل».
-- family_key() mirrors familyKey() in @qurba/arabic. Duplicate family groups INSIDE ONE TREE (same component) are merged
-- into one: memberships, invitations and sub-groups move; the page, moderator and fund move only when the kept group has
-- none (nothing is deleted; the merged group keeps its row with merged_into set, so every old reference still resolves).
-- Groups in different trees are not merged: they may be different families of the same name.

alter table kin_group add column merged_into uuid references kin_group (id);

create or replace function family_key(t text) returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(
           translate(regexp_replace(coalesce(t, ''), '[ًٌٍَُِّْٰـ]', '', 'g'), 'أإآٱىةؤئ', 'اااايهوي'),
           '^\s*(ال\s+|ال)', ''), '\s+', ' ', 'g'))
$$;

create or replace function merge_family_duplicates() returns void language plpgsql as $$
declare
  grp record; canon uuid; dup uuid;
begin
  for grp in
    select p.component_id, family_key(g.name) as k, array_agg(distinct g.id) as ids
      from kin_group g join membership m on m.group_id = g.id join person p on p.id = m.person_id
     where g.kind = 'family' and g.merged_into is null and p.component_id is not null
     group by p.component_id, family_key(g.name) having count(distinct g.id) > 1
  loop
    -- Keep the group linked to a tribe, then the one with a moderator, then the one with the most members.
    select g.id into canon from kin_group g
     where g.id = any(grp.ids) and g.merged_into is null
     order by (g.parent_group_id is null),
              not exists (select 1 from role_assignment r where r.scope_id = g.id and r.role = 'family_moderator' and r.ends is null),
              (select count(*) from membership m where m.group_id = g.id) desc, g.id
     limit 1;
    if canon is null then continue; end if;
    foreach dup in array grp.ids loop
      continue when dup = canon or (select merged_into from kin_group where id = dup) is not null;
      insert into membership (person_id, group_id, basis, status)
        select person_id, canon, basis, status from membership where group_id = dup on conflict do nothing;
      delete from membership where group_id = dup;
      update invite set group_id = canon where group_id = dup;
      update kin_group set parent_group_id = canon where parent_group_id = dup;
      update kin_group k set parent_group_id = d.parent_group_id from kin_group d
       where k.id = canon and k.parent_group_id is null and d.id = dup and d.parent_group_id is not null;
      if not exists (select 1 from knowledge_page where group_id = canon) then
        update knowledge_page set group_id = canon where group_id = dup;
      end if;
      if not exists (select 1 from role_assignment where scope_id = canon and role = 'family_moderator' and ends is null) then
        update role_assignment set scope_id = canon where scope_id = dup and role = 'family_moderator' and ends is null;
      end if;
      if not exists (select 1 from fund where group_id = canon and status <> 'suspended') then
        update fund set group_id = canon where group_id = dup;
        update fund_nomination set group_id = canon where group_id = dup;
      end if;
      insert into lineage_catalog_link (entity_id, group_id, reviewer, reason, approved_at)
        select entity_id, canon, reviewer, reason, approved_at from lineage_catalog_link where group_id = dup on conflict do nothing;
      update kin_group set merged_into = canon where id = dup;
    end loop;
  end loop;
end $$;

select merge_family_duplicates();

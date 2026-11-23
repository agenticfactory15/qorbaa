alter table relation add column limited_family_link boolean not null default false;

create or replace view person_link as
  select fp.person_id as a, tp.person_id as b
    from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
    join person a on a.id = fp.person_id and a.removed_at is null
    join person b on b.id = tp.person_id and b.removed_at is null
   where r.status = 'confirmed' and not r.limited_family_link
     and not (r.type = 'SPOUSE_OF' and exists (select 1 from marriage_event e where e.relation_id = r.id and e.kind = 'end'))
     and not (r.type = 'NURSED_BY' and not exists (select 1 from nursing n where n.relation_id = r.id and n.conditions_state <> 'unknown'));

create index relation_limited_family_link on relation (from_record, to_record) where limited_family_link;

-- Compare entered name parts before bounding the candidate set. Keep this in step with normalizeName().
create function relative_name_key(value text) returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(translate(regexp_replace(coalesce(value, ''), '[ً-ٰٟـ]', '', 'g'),
    'أإآٱىةؤئ٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'اااايهوي01234567890123456789'),
    'عبد[[:space:]]+ال', 'عبدال', 'g'), '[[:space:]]+', ' ', 'g'))
$$;

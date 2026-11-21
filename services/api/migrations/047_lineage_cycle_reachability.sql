-- Preserve lineage integrity; enumerate reachable pairs instead of duplicate evidence paths.
create or replace function lineage_check_graph() returns trigger language plpgsql as $$
begin
 -- Many units may be inserted in one batch. Validate the final graph once per dirty revision,
 -- while still rechecking after SET CONSTRAINTS IMMEDIATE followed by another mutation.
 if current_setting('lineage.checked',true)=current_setting('lineage.revision',true) then return null; end if;
 if exists(select 1 from lineage_assertion a where a.status='approved' and not exists(
  select 1 from lineage_evidence e join reference_source_unit u on u.id=e.source_unit_id
  join reference_source s on s.source_id=u.source_id join lineage_ingest_run r on r.id=a.run_id
  where e.assertion_id=a.id and e.stance='supports' 
   and u.state='processed' and (s.rights='permitted' or s.processing_basis='factual_research') and s.source_id not in ('S05','S06') and r.state='completed'
   and (nullif(trim(u.printed_page),'') is not null or nullif(trim(u.digital_page),'') is not null)
 )) then raise exception 'approved assertion requires supporting evidence, permitted source, page and completed run'; end if;
 if exists(with recursive edges(s,o) as (
  select distinct subject_entity_id,object_entity_id from lineage_assertion
  where status='approved' and predicate in ('subgroup_of','family_branch_of')
 ), reach(s,o) as (
  select s,o from edges
  union
  select r.s,e.o from reach r join edges e on e.s=r.o
 ) select 1 from reach where s=o) then raise exception 'approved lineage cycle'; end if;
 if exists(select 1 from lineage_entity e where e.visibility='publishable' and (
   e.verification_status <> 'approved' or not exists(select 1 from lineage_assertion a where a.subject_entity_id=e.id and a.status='approved') or exists(select 1 from lineage_assertion a where a.subject_entity_id=e.id and a.status in ('disputed','needs_review'))
 )) then raise exception 'unresolved entity cannot be publishable'; end if;
 if exists(select 1 from lineage_profile_paragraph p where not exists(select 1 from lineage_profile_citation c where c.revision_id=p.revision_id and c.ordinal=p.ordinal))
 then raise exception 'profile paragraph requires evidence'; end if;
 if exists(select 1 from lineage_profile_citation c join lineage_profile_revision p on p.id=c.revision_id
 join lineage_evidence e on e.id=c.evidence_id join lineage_assertion a on a.id=e.assertion_id
 where a.subject_entity_id<>p.entity_id or (p.reviewer is not null and (a.status<>'approved' or e.stance<>'supports')))
 then raise exception 'profile citation must support its subject; reviewed profiles require approved claims'; end if;
 if exists(select 1 from lineage_entity_place ep join lineage_evidence e on e.id=ep.evidence_id
 join lineage_assertion a on a.id=e.assertion_id join lineage_place p on p.id=ep.place_id
 where a.subject_entity_id<>ep.entity_id or a.predicate<>'located_in' or a.object_text<>p.name_ar)
 then raise exception 'place evidence must cite its own located_in assertion'; end if;
 perform set_config('lineage.checked',current_setting('lineage.revision'),true);
 return null;
end $$;

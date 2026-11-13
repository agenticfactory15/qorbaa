-- Internal historical research graph. No person, permission or kinship writes.
create table reference_source (
 source_id text primary key, title_ar text not null, author_ar text not null,
 publisher text, edition text, year_hijri text, year_gregorian int, volumes int,
 copy_type text, url text not null, priority text not null,
 rights text not null default 'unknown' check(rights in ('unknown','denied','metadata_only','permitted')),
 permission_locator text, processing_basis text check(processing_basis in ('licensed','factual_research')), rights_notes text, status text not null default 'pending'
 check(status in ('pending','processing','blocked','partial','complete')),
 check(rights <> 'permitted' or nullif(trim(permission_locator),'') is not null)
);
create table lineage_ingest_run (
 id uuid primary key, input_hash text not null, engine_version text not null,
 source_id text not null references reference_source, scope text not null,
 state text not null check(state in ('running','completed','failed','rolled_back')),
 started_at timestamptz not null default now(), finished_at timestamptz, detail jsonb not null default '{}'
);
create table reference_source_unit (
 id uuid primary key, source_id text not null references reference_source,
 edition text not null, volume text not null, printed_page text, digital_page text,
 entry_heading text not null, locator text not null check(length(trim(locator))>0),
 content_hash text not null, source_content_hash text, state text not null check(state in ('pending','processed','blocked','manual_review')),
 reason text, processed_at timestamptz,
 unique(source_id,edition,volume,locator,content_hash),
 check(state not in ('blocked','manual_review') or nullif(trim(reason),'') is not null)
);
create table lineage_entity (
 id uuid primary key, stable_key text not null unique, name_ar text not null,
 normalized_search_name text not null, kind text not null
 check(kind in ('tribe','branch','fakhdh','family','alliance','nisba_label','unknown')),
 description_ar text, reported_history text, historical_origin text, distribution jsonb not null default '[]',
 scope_country text not null check(scope_country in ('SA','other','unknown')), qualifier text not null,
 verification_status text not null default 'extracted' check(verification_status in ('extracted','needs_review','approved','disputed','rejected')),
 visibility text not null default 'internal' check(visibility in ('internal','publishable','withdrawn')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index lineage_entity_search on lineage_entity(normalized_search_name);
create table lineage_name (
 entity_id uuid not null references lineage_entity, name_ar text not null,
 kind text not null check(kind in ('orthographic','historical','nisba')),
 source_unit_id uuid not null references reference_source_unit,
 primary key(entity_id,name_ar,source_unit_id)
);
create table lineage_assertion (
 id uuid primary key, run_id uuid not null references lineage_ingest_run,
 subject_entity_id uuid not null references lineage_entity,
 predicate text not null check(predicate in ('subgroup_of','family_branch_of','allied_with','historically_associated_with','located_in','kind_is','alias_of')),
 object_entity_id uuid references lineage_entity, object_text text,
 summary_ar text not null, source_reported_wording text,
 status text not null default 'extracted' check(status in ('extracted','needs_review','approved','disputed','rejected','withdrawn')),
 reviewer text, decision_reason text, reviewed_at timestamptz,
 check((object_entity_id is null) <> (object_text is null)),
 check(object_entity_id is null or subject_entity_id <> object_entity_id),
 check(predicate not in ('subgroup_of','family_branch_of','allied_with','alias_of') or object_entity_id is not null),
 check(status <> 'approved' or (nullif(trim(reviewer),'') is not null and nullif(trim(decision_reason),'') is not null and reviewed_at is not null))
);
create index lineage_assertion_subject on lineage_assertion(subject_entity_id,predicate,status);
create index lineage_assertion_object on lineage_assertion(object_entity_id) where object_entity_id is not null;
create table lineage_evidence (
 id uuid primary key, assertion_id uuid not null references lineage_assertion,
 source_unit_id uuid not null references reference_source_unit,
 stance text not null check(stance in ('supports','contradicts','context_only')),
 locator text not null check(length(trim(locator))>0), short_excerpt text check(length(short_excerpt)<=240),
 extraction_method text not null, extraction_version text not null, human_checked_at timestamptz,
 unique(assertion_id,source_unit_id,stance,locator)
);
create table lineage_place (
 id uuid primary key, name_ar text not null, region text, country text not null, qualifier text not null,
 unique(name_ar,country,qualifier)
);
create table lineage_entity_place (
 entity_id uuid not null references lineage_entity, place_id uuid not null references lineage_place,
 kind text not null check(kind in ('historical_origin','reported_residence','historical_migration')),
 evidence_id uuid not null references lineage_evidence,
 primary key(entity_id,place_id,kind,evidence_id)
);
create table lineage_review_event (
 id bigserial primary key, assertion_id uuid references lineage_assertion, run_id uuid references lineage_ingest_run,
 actor text not null, reason text not null check(length(trim(reason))>0), before_value jsonb, after_value jsonb,
 created_at timestamptz not null default now()
);
create table lineage_entity_match_candidate (
 a uuid not null references lineage_entity, b uuid not null references lineage_entity,
 reason text not null, status text not null default 'pending' check(status in ('pending','distinct','same_proposed')),
 primary key(a,b), check(a<b)
);
create table lineage_catalog_link (
 entity_id uuid not null references lineage_entity, group_id uuid not null references kin_group,
 reviewer text not null, reason text not null, approved_at timestamptz not null,
 primary key(entity_id,group_id)
);
create table lineage_profile_revision (
 id uuid primary key, entity_id uuid not null references lineage_entity,
 version int not null check(version>0), author text not null, reviewer text, created_at timestamptz not null default now(),
 unique(entity_id,version)
);
create table lineage_profile_paragraph (
 revision_id uuid not null references lineage_profile_revision, ordinal int not null,
 body_ar text not null, primary key(revision_id,ordinal)
);
create table lineage_profile_citation (
 revision_id uuid not null, ordinal int not null, evidence_id uuid not null references lineage_evidence,
 primary key(revision_id,ordinal,evidence_id),
 foreign key(revision_id,ordinal) references lineage_profile_paragraph
);
-- Serialize graph mutation at statement start; deferred checks see final transaction state.
create function lineage_lock() returns trigger language plpgsql as $$
begin
 perform pg_advisory_xact_lock(170017);
 perform set_config('lineage.revision',(coalesce(nullif(current_setting('lineage.revision',true),''),'0')::bigint+1)::text,true);
 return null;
end $$;
create function lineage_check_graph() returns trigger language plpgsql as $$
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
 if exists(with recursive edges as (
  select subject_entity_id s,object_entity_id o from lineage_assertion where status='approved' and predicate in ('subgroup_of','family_branch_of')
 ), walk(s,o,path,cycle) as (
  select s,o,array[s,o],s=o from edges union all
  select w.s,e.o,w.path||e.o,e.o=any(w.path) from walk w join edges e on e.s=w.o where not w.cycle
 ) select 1 from walk where cycle) then raise exception 'approved lineage cycle'; end if;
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
DO $$ declare t text; begin
 foreach t in array array['lineage_assertion','lineage_evidence','reference_source','reference_source_unit','lineage_ingest_run','lineage_entity','lineage_place','lineage_entity_place','lineage_profile_revision','lineage_profile_paragraph','lineage_profile_citation'] loop
 execute format('create trigger lineage_lock before insert or update or delete on %I for each statement execute function lineage_lock()',t);
 execute format('create constraint trigger lineage_integrity after insert or update or delete on %I deferrable initially deferred for each row execute function lineage_check_graph()',t);
 end loop;
end $$;
create function lineage_immutable() returns trigger language plpgsql as $$ begin raise exception 'append-only research history'; end $$;
create trigger lineage_review_immutable before update or delete on lineage_review_event for each row execute function lineage_immutable();
create trigger lineage_profile_immutable before update or delete on lineage_profile_revision for each row execute function lineage_immutable();
create trigger lineage_paragraph_immutable before update or delete on lineage_profile_paragraph for each row execute function lineage_immutable();
create trigger lineage_citation_immutable before update or delete on lineage_profile_citation for each row execute function lineage_immutable();
create function lineage_audit_assertion() returns trigger language plpgsql as $$
begin
 insert into lineage_review_event(assertion_id,run_id,actor,reason,before_value,after_value)
 values(new.id,new.run_id,coalesce(new.reviewer,'ingest'),coalesce(new.decision_reason,'source extraction'),case when TG_OP='UPDATE' then to_jsonb(old) end,to_jsonb(new));
 return new;
end $$;
create trigger lineage_assertion_audit after insert or update on lineage_assertion for each row execute function lineage_audit_assertion();
-- Possible contradictions are review work, not a reason to pick one ancestry.
create table lineage_assertion_conflict (
 a uuid not null references lineage_assertion, b uuid not null references lineage_assertion,
 reason text not null, status text not null default 'unresolved' check(status in ('unresolved','reviewed')),
 primary key(a,b), check(a<b)
);
create table lineage_change_event (
 id bigserial primary key, table_name text not null, operation text not null,
 before_value jsonb, after_value jsonb, at timestamptz not null default now()
);
create trigger lineage_change_immutable before update or delete on lineage_change_event for each row execute function lineage_immutable();
create function lineage_audit_change() returns trigger language plpgsql as $$
begin
 insert into lineage_change_event(table_name,operation,before_value,after_value)
 values(TG_TABLE_NAME,TG_OP,case when TG_OP<>'INSERT' then to_jsonb(old) end,case when TG_OP<>'DELETE' then to_jsonb(new) end);
 return null;
end $$;
DO $$ declare t text; begin
 foreach t in array array['reference_source','reference_source_unit','lineage_ingest_run','lineage_entity','lineage_name','lineage_evidence','lineage_place','lineage_entity_place','lineage_entity_match_candidate','lineage_catalog_link','lineage_assertion_conflict'] loop
 execute format('create trigger lineage_change_audit after insert or update or delete on %I for each row execute function lineage_audit_change()',t);
 end loop;
end $$;

-- 004: what the kinship engine needs (ADR-0013 accepted by D-083, DATA-MODEL §3.5).
-- A component id per person (persons connected by confirmed edges) answers "verified relative?" in one lookup,
-- and a graph version per component makes every cached kinship result stale the moment an edge changes.

alter table person add column component_id uuid;
create index person_component on person (component_id);

create table kin_graph (
  component_id uuid primary key,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- Marriage events (DATA-MODEL §2.2). Consummation is never stored. An ended marriage keeps permanent in-law mahram
-- status (D-044) but no longer connects the two families for "verified relative".
create table marriage_event (
  id uuid primary key default gen_random_uuid(),
  relation_id uuid not null references relation (id) on delete cascade,
  kind text not null check (kind in ('contract', 'end')),
  end_reason text check (end_reason in ('divorce', 'khul', 'death', 'annulment', 'unknown')),
  created_at timestamptz not null default now(),
  check ((kind = 'end') = (end_reason is not null))
);

-- Confirmed person-to-person links that make two people "verified relatives": parent, confirmed milk, current marriage.
create view person_link as
  select fp.person_id as a, tp.person_id as b
    from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
   where r.status = 'confirmed'
     and not (r.type = 'SPOUSE_OF' and exists (select 1 from marriage_event e where e.relation_id = r.id and e.kind = 'end'))
     and not (r.type = 'NURSED_BY' and not exists (select 1 from nursing n where n.relation_id = r.id and n.conditions_state <> 'unknown'));

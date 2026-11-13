-- Founding import (FR-016, GEDCOM-IMPORT.md §1, SOLUTION-ARCHITECTURE.md §5.10): the operator imports a family's whole
-- tree as a new tree, with no anchor, from the server's command line. It is a batch like any other: one change set,
-- reversible as a whole while nobody has claimed a person in it.
alter table import_batch drop constraint import_batch_kind_check;
alter table import_batch add constraint import_batch_kind_check check (kind in ('legacy', 'gedcom', 'founding'));

-- Reconciliation and rollback look records up by batch and marriage events by relation (100,000 people in one batch).
create index person_record_batch on person_record (import_batch_id) where import_batch_id is not null;
create index marriage_event_relation on marriage_event (relation_id);

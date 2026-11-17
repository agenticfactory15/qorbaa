-- Owner, 2026-11-17: a suggestion whose names agree on four or more (the person and three fathers, as far as both
-- lines go, with no disagreement) is linked without asking. «لا تضفه» leaves a person of the file out.
alter table import_candidate add column agree int not null default 0;

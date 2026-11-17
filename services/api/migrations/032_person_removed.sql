-- Owner, 2026-11-17: an unregistered person added by mistake may be removed from the tree (never a member, never one
-- with children recorded). His links are deleted; the row stays, marked, for the change history.
alter table person add column removed_at timestamptz;
alter table person add column removed_by uuid references account (id);

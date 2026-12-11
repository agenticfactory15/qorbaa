-- 063: import decisions (WP1, #234 D01–D10, D07, D08, GAP-R6, F1-01…F1-10). Additive only.

-- GAP-R6: an uncommitted draft (the parsed file and its review) is kept 14 days from its last activity, then purged
-- (state 'expired', staging and candidates removed). Committed imports keep their deferred items and their audit and
-- rollback records; the draft purge never touches them.
alter table import_batch add column draft_expires_at timestamptz;
update import_batch set draft_expires_at = greatest(created_at + interval '14 days', now() + interval '1 day') where state = 'preview';
alter table import_batch drop constraint import_batch_state_check;
alter table import_batch add constraint import_batch_state_check check (state in ('preview', 'committed', 'failed', 'rolled_back', 'discarded', 'expired'));

-- F1-01…F1-04: the member's decisions on the rows of a draft, stored on the server (they survive a new session or
-- device) as an append-only log. A decision is never edited or deleted: undoing it only sets undone_at, so every row
-- returns to exactly the state it had (the state is the replay of the active decisions in order).
create table import_decision (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references import_batch (id),
  account_id uuid not null references account (id),
  action text not null check (action in ('add', 'skip', 'leave_out', 'same', 'defer')),
  scope jsonb not null,                 -- how the rows were chosen: {kind: 'xrefs' | 'category' | 'search', list?, q?}
  xrefs text[] not null,                -- the rows it applies to, fixed when it was made (ambiguous rows never in bulk)
  person_id uuid,                       -- «هو نفسه»: the person in the tree (one of the batch's candidates)
  count int not null,
  dependents int not null default 0,    -- rows outside the decision whose place changed with it, when it was made
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references account (id)
);
create index import_decision_batch on import_decision (batch_id, created_at);

create function import_decision_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.undone_at is null and new.undone_at is not null
     and (new.id, new.batch_id, new.account_id, new.action, new.scope, new.xrefs, new.person_id, new.count, new.dependents, new.created_at)
         is not distinct from (old.id, old.batch_id, old.account_id, old.action, old.scope, old.xrefs, old.person_id, old.count, old.dependents, old.created_at) then
    return new;
  end if;
  raise exception 'import_decision is append-only (only undone_at may be set, once)';
end $$;
create trigger import_decision_no_change before update or delete on import_decision for each row execute function import_decision_append_only();

-- GAP-R6 (2): the rows a committed import left for later («أُجّل»), with the minimal data needed to complete them.
-- Kept after the raw file (staging) is purged.
create table import_deferred (
  batch_id uuid not null references import_batch (id),
  xref text not null,
  given text not null,
  nasab text not null,
  sex text check (sex in ('m', 'f')),
  birth_year int,
  reason_code text not null,
  reason text not null,
  candidates uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (batch_id, xref)
);

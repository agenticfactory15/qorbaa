-- 064: WP1 import UI. A «أجّل» decision may carry the member's own reason (at most 200 characters), shown with the
-- deferred item before and after the commit (import_deferred.reason already holds the text). Additive only; 063 is
-- unchanged. The append-only rule now covers the reason too: only undone_at may be set, once.
alter table import_decision add column reason text check (reason is null or char_length(reason) between 1 and 200);

create or replace function import_decision_append_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.undone_at is null and new.undone_at is not null
     and (new.id, new.batch_id, new.account_id, new.action, new.scope, new.xrefs, new.person_id, new.count, new.dependents, new.created_at, new.reason)
         is not distinct from (old.id, old.batch_id, old.account_id, old.action, old.scope, old.xrefs, old.person_id, old.count, old.dependents, old.created_at, old.reason) then
    return new;
  end if;
  raise exception 'import_decision is append-only (only undone_at may be set, once)';
end $$;

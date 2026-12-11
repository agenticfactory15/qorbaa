-- FR-123/FR-131: keep a stable reference for dispatch-time authorization.
alter table push_outbox add column announcement_id uuid references family_announcement (id) on delete set null;
alter table device add column session_id uuid references session (id) on delete cascade;

create or replace function queue_push() returns trigger language plpgsql as $$
begin
  if new.kind = 'family_announcement' then
    insert into push_outbox (account_id, kind, lane, announcement_id)
    values (new.account_id, new.kind, 'announcement',
      (select id from family_announcement
        where id = substring(new.object_ref from '^announcement:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')::uuid));
  else
    insert into push_outbox (account_id, kind, lane) values (new.account_id, new.kind, 'ordinary');
  end if;
  return new;
end $$;

-- Old queued rows lack a provable event reference. The already authorized inbox entries remain readable.
update push_outbox set state = 'skipped', reason = 'missing_announcement_context', done_at = now()
 where state = 'queued' and kind = 'family_announcement' and announcement_id is null;

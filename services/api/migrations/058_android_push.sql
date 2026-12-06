create table android_push_device (
  session_id uuid primary key references session(id) on delete cascade,
  token text not null unique,
  binding uuid not null,
  updated_at timestamptz not null default now()
);

create view active_android_push_device as
select d.session_id, s.account_id, d.token, d.binding
from android_push_device d join session s on s.id = d.session_id join account a on a.id = s.account_id
where s.revoked_at is null and s.last_seen > now() - interval '90 days' and a.status = 'active';

alter table oauth_flow add column android_challenge text;

create table oauth_android_result (
  ticket_hash text primary key,
  challenge text not null,
  mode text not null check (mode in ('link', 'signin')),
  account_id uuid references account (id) on delete cascade,
  google_subject text,
  error text,
  expires_at timestamptz not null,
  check ((google_subject is null) <> (error is null))
);

-- D-293: a link between two families needs acceptance from both sides. The record stays in the asker's tree; the
-- other family's side (the person, else her or his registered close relatives, else the family's moderator) accepts or
-- declines. The matching record there (candidate) is never shown to the asker.
create table family_link_request (
  id uuid primary key default gen_random_uuid(),
  author_account_id uuid not null references account (id),
  person_id uuid not null references person (id),       -- the record in the asker's tree
  family_id uuid not null references kin_group (id),    -- the other family
  candidate_id uuid references person (id),             -- the matching record in the other family, if one was found
  relation text not null,                               -- how the record is related in the asker's tree (wife, son, …)
  typed_name jsonb not null,                            -- the name as the asker typed it: given, ancestors, family
  state text not null default 'pending' check (state in ('pending', 'linked', 'declined', 'withdrawn')),
  decided_by uuid references account (id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (candidate_id is distinct from person_id)
);

create unique index family_link_request_open on family_link_request (person_id) where state = 'pending';
create index family_link_request_family on family_link_request (family_id) where state = 'pending';
create index family_link_request_author on family_link_request (author_account_id, created_at desc);

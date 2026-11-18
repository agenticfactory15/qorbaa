-- #87 (owner, 2026-11-18): an optional WhatsApp group link for a family page, or for a branch (a man and his
-- descendants) inside it. Only the link: no messages are moved, kept or sent. Who sees and who sets it are separate
-- (pages.service: chatLinks).
create table chat_link (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references kin_group (id),
  head_person_id uuid references person (id),
  url text not null check (url ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]{10,40}$'),
  set_by uuid references account (id),
  updated_at timestamptz not null default now()
);
create unique index chat_link_one on chat_link (group_id, coalesce(head_person_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- #154 §3 «لدي صورة للشجرة»: a request to the platform's team with a photo of the family tree and an optional note.
-- The image is family data: only its sender and the super admin (stepped-up console) read it, and it is deleted when the
-- request is withdrawn or closed. The state is shown to the sender.
create table tree_photo_help (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  family_id uuid references kin_group (id),
  note text check (note is null or length(note) <= 1000),
  mime text check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  bytes bytea,
  state text not null default 'open' check (state in ('open', 'in_progress', 'done', 'declined', 'withdrawn')),
  answer text check (answer is null or length(answer) <= 1000),
  handled_by uuid references account (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((bytes is null) = (mime is null))
);
create index tree_photo_help_account on tree_photo_help (account_id, created_at desc);
create index tree_photo_help_open on tree_photo_help (created_at) where state in ('open', 'in_progress');

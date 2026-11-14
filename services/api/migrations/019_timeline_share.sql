-- 019: sharing content in the timeline with the author's consent (#32). One row per source: the card reads its text from
-- the source (a memory on a وفاء page, or a family or tribe «نبذة»), so there is never a second copy. Off by default;
-- withdrawing keeps the row with withdrawn_at, and the card disappears.
create table timeline_share (
  id uuid primary key default gen_random_uuid(),
  source_kind text not null check (source_kind in ('memory', 'group_about')),
  source_id uuid not null,
  author_account_id uuid not null references account (id),
  component_id uuid,
  audience text not null check (audience in ('verified', 'close')),
  shared_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  unique (source_kind, source_id)
);
create index timeline_share_feed on timeline_share (component_id, shared_at desc) where withdrawn_at is null;

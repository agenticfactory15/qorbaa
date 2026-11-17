-- 030 (owner's note 16, 2026-11-17): «أعجبني» and comments on every card of the family timeline (a memory, a page of
-- the family, its history, a gathering), as on posts. Visibility follows the card itself.
create table timeline_reaction (
  share_id uuid not null references timeline_share (id) on delete cascade,
  account_id uuid not null references account (id),
  created_at timestamptz not null default now(),
  primary key (share_id, account_id)
);
create table timeline_comment (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references timeline_share (id) on delete cascade,
  author_account_id uuid not null references account (id),
  body text not null check (length(body) between 1 and 500),
  state text not null default 'published' check (state in ('published', 'removed')),
  created_at timestamptz not null default now()
);
create index timeline_comment_share on timeline_comment (share_id, created_at);

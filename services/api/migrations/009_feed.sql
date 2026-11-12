-- 009: family news feed (FR-030–035, FR-097, D-074, DATA-MODEL §2.4). Text only: images are deferred.
create table post (
  id uuid primary key default gen_random_uuid(),
  author_account_id uuid not null references account (id),
  author_person_id uuid not null references person (id),
  component_id uuid,
  kind text not null check (kind in ('text', 'news', 'occasion')),
  subtype text check (subtype in ('graduation', 'birth', 'marriage', 'job', 'illness', 'recovery', 'death', 'other')),
  body text not null check (length(body) between 1 and 2000),
  about_person_id uuid references person (id),
  occurs_calendar text check (occurs_calendar in ('hijri_umq', 'greg')),
  occurs_y int, occurs_m int, occurs_d int,
  place_text text check (length(place_text) <= 120),
  audience text not null default 'verified' check (audience in ('verified', 'close', 'mahrams_women')),
  state text not null default 'published' check (state in ('pending_subject_consent', 'published', 'hidden', 'removed')),
  hidden_by uuid references account (id),
  hidden_reason text,
  created_at timestamptz not null default now(),
  published_at timestamptz
);
create index post_feed on post (component_id, state, published_at desc);

-- Consent for news about a person (FR-031): the person himself, or a close verified relative for an unregistered person,
-- illness or death. Until one «نعم» the post is visible to its author only.
create table post_consent (
  post_id uuid not null references post (id) on delete cascade,
  account_id uuid not null references account (id),
  answer text check (answer in ('yes', 'no')),
  answered_at timestamptz,
  primary key (post_id, account_id)
);

create table comment (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references post (id) on delete cascade,
  author_account_id uuid not null references account (id),
  body text not null check (length(body) between 1 and 500),
  state text not null default 'published' check (state in ('published', 'hidden', 'removed')),
  created_at timestamptz not null default now()
);
create index comment_post on comment (post_id, created_at);

-- Keyed by post id, never by position in a list (FR-030).
create table reaction (
  post_id uuid not null references post (id) on delete cascade,
  account_id uuid not null references account (id),
  kind text not null default 'like' check (kind in ('like')),
  created_at timestamptz not null default now(),
  primary key (post_id, account_id)
);
create table saved_post (
  post_id uuid not null references post (id) on delete cascade,
  account_id uuid not null references account (id),
  created_at timestamptz not null default now(),
  primary key (post_id, account_id)
);

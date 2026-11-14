-- 022: Qurba Games R1 (D-113 to D-117, docs/ux/GAMES-R1.md).
-- Rounds, per-member game settings, asynchronous challenges (with guest play for relatives who have not joined),
-- weekly congratulations, and the «الألعاب» notification category.

create table game_round (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id) on delete cascade,
  account_id uuid references account (id),
  game text not null check (game in ('matrix', 'seq', 'eagle', 'color', 'pattern', 'rotate')),
  mode text not null check (mode in ('solo', 'challenge', 'guest')),
  seed int not null,
  score int not null check (score >= 0),
  detail jsonb not null default '{}',
  score_pi int not null check (score_pi between 0 and 1000),
  client_id text,
  challenge_id uuid,
  played_at timestamptz not null default now(),
  unique (person_id, client_id)
);
create index game_round_person on game_round (person_id, game, played_at);
create index game_round_game on game_round (game, played_at);

-- results_audience null = the default (verified for men, mahrams_women for women; D-117).
create table game_setting (
  person_id uuid primary key references person (id) on delete cascade,
  results_audience text check (results_audience in ('verified', 'close', 'mahrams_women', 'self')),
  champions_opt_in boolean,               -- null = not asked yet; false = asked and declined
  accept_challenges boolean not null default true,
  updated_at timestamptz not null default now()
);

create table game_challenge (
  id uuid primary key default gen_random_uuid(),
  from_person_id uuid not null references person (id) on delete cascade,
  from_account_id uuid not null references account (id),
  to_person_id uuid not null references person (id) on delete cascade,
  game text not null,
  seed int not null,
  from_round_id uuid not null references game_round (id) on delete cascade,
  to_round_id uuid references game_round (id) on delete set null,
  guest_token_hash text unique,           -- only for a relative who has not joined (D-117)
  guest_score int,
  guest_detail jsonb,
  guest_played_at timestamptz,
  guest_invited_at timestamptz,
  guest_imported boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index game_challenge_to on game_challenge (to_person_id, created_at);
create index game_challenge_from on game_challenge (from_person_id, created_at);

create table game_congrats (
  from_person_id uuid not null references person (id) on delete cascade,
  to_person_id uuid not null references person (id) on delete cascade,
  week date not null,
  created_at timestamptz not null default now(),
  primary key (from_person_id, to_person_id, week)
);

alter table notification_pref drop constraint if exists notification_pref_category_check;
alter table notification_pref add constraint notification_pref_category_check
  check (category in ('joins', 'news', 'comments', 'corrections', 'aid', 'games'));

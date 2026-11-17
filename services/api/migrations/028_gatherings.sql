-- 028: family gatherings, first version (#30, D-118 §2). An idea with a poll (single or multiple choice questions),
-- aimed at confirmed relatives by common grandfather, city, men or women, and age; then a date and place, an update or
-- a cancellation, and «تم اللقاء». Answers are counted, never listed by name (a helper may choose to show his name to
-- the organiser). An organiser may hide his name from the participants; the system keeps it (accountability).
-- Not in this version: recurring meetings, an annual calendar, repeated reminders, attendance management, AI ideas.
create table gathering (
  id uuid primary key default gen_random_uuid(),
  component_id uuid not null,
  organizer_account_id uuid not null references account (id),
  organizer_person_id uuid not null references person (id),
  hide_organizer boolean not null default false,
  kind text not null check (kind in ('sport', 'coffee', 'gathering', 'trip', 'other')),
  title text not null check (length(title) between 3 and 120),
  idea text check (idea is null or length(idea) <= 1000),
  target jsonb not null,
  invited uuid[] not null default '{}',
  state text not null default 'idea' check (state in ('idea', 'confirmed', 'done', 'cancelled')),
  meet_date date,
  meet_time text check (meet_time is null or length(meet_time) <= 40),
  place text check (place is null or length(place) <= 200),
  details text check (details is null or length(details) <= 1000),
  cancel_reason text,
  attended int check (attended is null or attended between 0 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index gathering_component on gathering (component_id, created_at desc);
create table gathering_question (
  id uuid primary key default gen_random_uuid(),
  gathering_id uuid not null references gathering (id),
  ord int not null,
  text text not null check (length(text) between 3 and 200),
  multi boolean not null default false,
  options text[] not null check (array_length(options, 1) between 2 and 8)
);
create table gathering_answer (
  question_id uuid not null references gathering_question (id),
  account_id uuid not null references account (id),
  choices int[] not null,
  answered_at timestamptz not null default now(),
  primary key (question_id, account_id)
);
create table gathering_response (
  gathering_id uuid not null references gathering (id),
  account_id uuid not null references account (id),
  help boolean not null default false,
  name_to_organizer boolean not null default false,
  coming text check (coming is null or coming in ('yes', 'maybe', 'no')),
  updated_at timestamptz not null default now(),
  primary key (gathering_id, account_id)
);
alter table timeline_share drop constraint timeline_share_source_kind_check;
alter table timeline_share add constraint timeline_share_source_kind_check check (source_kind in ('memory', 'group_about', 'family_event', 'gathering'));

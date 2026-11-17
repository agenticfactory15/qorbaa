-- #71 B6: a challenge is one round for each relative. Its start is recorded, so it cannot be started again after seeing
-- its trials (the same seed for both); a quit leaves it unplayed.
alter table game_challenge add column to_started_at timestamptz;
alter table game_challenge add column guest_started_at timestamptz;

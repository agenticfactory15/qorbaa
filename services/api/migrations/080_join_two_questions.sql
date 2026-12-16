-- D-296 (D-295 item 28): a public claim is verified only after correct answers to two questions of different
-- relation kinds. `passed` counts the correct answers of the open challenge; it is kept across a re-opened challenge
-- like `attempts`, so re-opening never resets progress or tries.
alter table join_challenge add column passed int not null default 0 check (passed between 0 and 3);

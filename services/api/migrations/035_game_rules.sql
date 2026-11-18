-- #80 (owner, 2026-11-18): every game now has a fixed total time (90/90/90/45/60/90 s, display time included).
-- Rounds before it are kept and marked rules = 1; they are never compared with the timed rounds (rules = 2):
-- indices, abilities, champions and challenges read only the current rules. Nothing is rewritten.
alter table game_round add column rules smallint not null default 1;
alter table game_round alter column rules set default 2;
create index game_round_rules_game on game_round (rules, game, played_at);

-- 029 (owner's note 22, 2026-11-17): the one who paid chooses whether the person helped sees his name; by default he
-- is «فاعل خير من أقاربك». Nothing else changes.
alter table direct_help_payment add column show_name boolean not null default false;

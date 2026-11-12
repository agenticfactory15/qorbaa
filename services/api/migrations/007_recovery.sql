-- 007: the relative's recovery link (D-080, ADR-0021): the last fallback for a member who lost his sign-in method.
-- Same single-use, 14-day, 3-try link as a personal invitation, but it opens his EXISTING account (never a new one),
-- and every older session of that account ends.
alter table invite drop constraint invite_kind_check;
alter table invite add constraint invite_kind_check check (kind in ('personal', 'public', 'recovery'));

-- 079: a family may have more than one moderator (D-295 (5), D-299; amends D-070 and D-085).
-- The one-moderator index goes; an account holds the family's moderator role at most once at a time. The maximum per
-- family (5) and «never the last» are checked by the API under a lock on the family row (ModeratorsService).
drop index if exists one_moderator_per_family;
create unique index if not exists one_moderator_role_per_account on role_assignment (scope_id, account_id)
  where role = 'family_moderator' and ends is null;

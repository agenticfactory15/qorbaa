-- D-291: a revoked family link name stops opening the family and stays reserved (never reassigned, never revived).
alter table family_invite_name add column revoked_at timestamptz;

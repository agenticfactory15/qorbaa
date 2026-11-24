-- The person asking the family fund for help states the amount he needs; the treasurer does not guess it (owner, 2026-11-24).
-- Kept with the confidential request (treasurer and requester only); the public case shows only its anonymised target.
-- When the treasurer opens the case with a different target, his reason is kept sealed beside the request and shown
-- to the requester. Additive only; older requests have no amount and the treasurer still enters a target for them.
alter table help_request add column amount_sar numeric(12, 2) check (amount_sar is null or amount_sar > 0);
alter table help_request add column target_note_ct bytea, add column target_note_iv bytea, add column target_note_tag bytea;
-- fund.ncnp_licence_no is no longer entered or shown (owner, 2026-11-24); the column stays, unused.

-- 065: WP3 new lineage claims (#234 GAP-R1/R2/R3, D-263, D-272, D-277, D-278). Additive only.
-- A new lineage claim (a person not in the tree who says he is the son or daughter of a recorded man) no longer
-- verifies at once: it waits as 'pending_confirm' while up to three eligible relatives per wave are asked (two waves of
-- seven days), with the family's policy deciding how many «نعم» are needed. «المعلومات غير صحيحة» before confirmation
-- makes it 'disputed' (shown, never resolved by the app); two waves without a decision end as 'expired_unlinked' for the
-- family moderator's help. Nothing is revoked on expiry. The same machine serves a personal invitation that has no safe
-- question ('invite_confirm'). Older states and rows keep their meaning.

alter table verification_case drop constraint verification_case_state_check;
alter table verification_case add constraint verification_case_state_check check (state in (
  'open', 'verified', 'paused', 'expired', 'rejected', 'withdrawn', 'pending_confirm', 'disputed', 'expired_unlinked'));
alter table verification_case drop constraint verification_case_method_check;
alter table verification_case add constraint verification_case_method_check check (method in (
  'personal_invite', 'public_match', 'record_claim', 'child_of', 'invite_confirm'));

-- expires_at (008) is the end of the current wave for these cases; required_yes (001) is the policy's number at opening.
alter table verification_case
  add column wave int check (wave in (1, 2)),
  add column family_id uuid references kin_group (id),
  add column policy_mode text check (policy_mode in ('flexible', 'balanced', 'conservative', 'custom')),
  add column moderators_only boolean not null default false,
  add column invite_context jsonb,
  add column invite_id uuid references invite (id);
create index verification_case_wave_end on verification_case (expires_at) where state = 'pending_confirm';
create index verification_case_family_state on verification_case (family_id, state) where family_id is not null;

-- The wave an ask belongs to: only the current wave's asks are shown and answered; nobody is asked twice (primary key).
alter table verification_ask add column wave int not null default 1;

alter table verification_vote drop constraint verification_vote_answer_check;
alter table verification_vote add constraint verification_vote_answer_check check (answer in ('yes', 'dont_know', 'not_him', 'info_incorrect'));

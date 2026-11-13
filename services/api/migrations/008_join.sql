-- 008: public invitation and «هذا أنا» (FR-006, FR-008, D-071, UX-SPEC §8.2, DATA-MODEL §2.1).
-- A visitor's claim on an existing, unregistered record is verified by his close relatives: up to ten are asked,
-- two «نعم» verify him, one «ليس هو» pauses the claim for the super admin. He never sees who was asked.

alter table invite alter column inviter_account_id drop not null;
alter table invite add column group_id uuid references kin_group (id);
alter table invite add column component_id uuid;

alter table verification_case
  add column claimed_name jsonb,
  add column expires_at timestamptz,
  add column attempt int not null default 1,
  add column paused_reason text;
alter table verification_case drop constraint verification_case_state_check;
alter table verification_case add constraint verification_case_state_check check (state in ('open', 'verified', 'paused', 'expired', 'rejected', 'withdrawn'));
create index verification_case_target on verification_case (target_person_id, state);

-- Who was asked (only they may answer) and what they answered.
create table verification_ask (
  case_id uuid not null references verification_case (id) on delete cascade,
  account_id uuid not null references account (id),
  asked_at timestamptz not null default now(),
  primary key (case_id, account_id)
);
create table verification_vote (
  case_id uuid not null references verification_case (id) on delete cascade,
  voter_account_id uuid not null references account (id),
  answer text not null check (answer in ('yes', 'dont_know', 'not_him')),
  at timestamptz not null default now(),
  primary key (case_id, voter_account_id)
);

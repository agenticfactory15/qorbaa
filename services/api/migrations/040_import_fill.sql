-- D-149 (owner, 2026-11-18): when a person of an imported file is found in the tree, the member chooses to keep the
-- tree as it is or to complete what the tree lacks from the file (birth and death years, whether deceased). The choice
-- rides on each identity link and is applied with it, never over a member's own facts.
alter table identity_link add column fill_facts boolean not null default false;

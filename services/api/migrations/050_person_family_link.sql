-- Family association from the person editor. A reference leaves the original
-- person, memberships, account and confirmed relationships where they are.
create table person_family_link (
  person_id uuid primary key references person(id),
  family_id uuid not null references kin_group(id),
  matched_person_id uuid references person(id),
  change_set_id uuid not null unique references change_set(id),
  check (matched_person_id is distinct from person_id)
);

create index person_family_link_matched on person_family_link (matched_person_id)
  where matched_person_id is not null;

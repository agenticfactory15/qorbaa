-- 024: «اكتمال ملفك وعائلتك» (D-119). A member may say a category of close relatives does not apply to him («ليس لدي
-- إخوة»، «لم أتزوج»…) or that he does not know yet. «none» removes the category from the completion denominator;
-- «unknown» keeps it incomplete. A declaration never creates, hides or deletes a person or a link, and it is ignored as
-- soon as such a relative is recorded. Every change is also written to change_set.
create table relative_declaration (
  person_id uuid not null references person (id),
  category text not null check (category in ('brothers', 'sisters', 'spouse', 'children')),
  state text not null check (state in ('none', 'unknown')),
  account_id uuid not null references account (id),
  updated_at timestamptz not null default now(),
  primary key (person_id, category)
);

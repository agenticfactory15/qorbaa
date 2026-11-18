-- #84 (owner, 2026-11-18): a free-text biography on a person's page, with links to outside photos, documents and
-- videos (never uploaded or stored here). It reuses the family page's wiki: a knowledge page with revisions, each
-- with its reason, source and references. A page now belongs to a family OR to a person.
alter table knowledge_page alter column group_id drop not null;
alter table knowledge_page add column person_id uuid unique references person (id);
alter table knowledge_page add constraint knowledge_page_owner check ((group_id is null) <> (person_id is null));

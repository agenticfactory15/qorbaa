-- 026: family and tribe pages written like Wikipedia (D-118 §4), text only. Each revision keeps its numbered
-- references (author, title, page, optional link, or a source of the lineage catalog) cited in the text as [1], [2]…,
-- and differing narrations of the lineage, each with its references, shown side by side and never resolved by the app.
-- History, differences and reverting work on whole revisions, so a revert restores the text with its references.
alter table revision add column refs jsonb not null default '[]'::jsonb;
alter table revision add column narrations jsonb not null default '[]'::jsonb;

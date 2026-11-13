-- 010: relationship memory (FR-040, D-032, NFR-022), the deceased person's page (FR-098), family knowledge pages (FR-020).

-- Private notes: readable by their author only, never shared, searched or shown to anyone, admins included.
-- The text is encrypted at the field level (AES-256-GCM; the key lives outside the database: NOTES_KEY).
create table private_note (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references account (id),
  person_id uuid not null references person (id),
  ciphertext bytea not null,
  iv bytea not null,
  tag bytea not null,
  sensitive boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index private_note_owner on private_note (account_id, person_id);

-- «محاسن موتاكم»: attributed memories of a deceased person. An objection hides the entry until reviewed.
create table memory_entry (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references person (id),
  author_account_id uuid not null references account (id),
  body text not null check (length(body) between 2 and 2000),
  state text not null default 'published' check (state in ('published', 'objected', 'hidden', 'removed')),
  created_at timestamptz not null default now()
);
create index memory_entry_person on memory_entry (person_id, created_at);
create table memory_objection (
  entry_id uuid not null references memory_entry (id) on delete cascade,
  account_id uuid not null references account (id),
  reason text not null check (length(reason) between 3 and 500),
  at timestamptz not null default now(),
  primary key (entry_id, account_id)
);

-- Family, fakhdh and tribe pages: append-only revisions with a required reason (D-017, FR-020). The user-facing history
-- is deferred (FR-022); the moderator or super admin can revert.
create table knowledge_page (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null unique references kin_group (id),
  current_revision_id uuid
);
create table revision (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references knowledge_page (id),
  author_account_id uuid references account (id),
  reason text not null check (length(reason) between 3 and 300),
  source text check (length(source) <= 300),
  body text not null check (length(body) <= 10000),
  reverts_revision_id uuid references revision (id),
  hidden_by uuid references account (id),
  hidden_reason text,
  created_at timestamptz not null default now()
);
alter table knowledge_page add constraint knowledge_page_current_fk foreign key (current_revision_id) references revision (id);

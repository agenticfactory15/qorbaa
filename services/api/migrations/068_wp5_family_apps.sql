-- WP5 (ADR-1, ADR-3, D-274): core independent family application tables, revisions, and reserved alias registry.
create table family_app (
  id uuid primary key default gen_random_uuid(),
  kin_group_id uuid not null unique references kin_group (id),
  subdomain_label text not null unique check (
    subdomain_label ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
    and subdomain_label not in ('www', 'api', 'app', 'admin', 'preview', 'staging', 'auth', 'mail')
  ),
  status text not null default 'draft' check (status in ('draft', 'published', 'suspended', 'retired')),
  co_branded boolean not null default true,
  mandatory_push boolean not null default true,
  branding jsonb not null default '{}'::jsonb,
  hidden_modules text[] not null default '{}',
  draft jsonb,
  entitlement_plan text not null default 'manual_r1',
  entitlement_state text not null default 'active' check (entitlement_state in ('trial', 'active', 'grace', 'expired')),
  entitlement_expires_at timestamptz,
  entitlement_grace_until timestamptz,
  published_revision_id uuid,
  first_install_at timestamptz,
  first_exposed_at timestamptz,
  created_by uuid references account (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table family_app_revision (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references family_app (id) on delete cascade,
  version int not null,
  snapshot jsonb not null,
  author_account_id uuid references account (id),
  created_at timestamptz not null default now(),
  unique (app_id, version)
);

alter table family_app
  add constraint family_app_published_revision_fk
  foreign key (published_revision_id) references family_app_revision (id);

create table family_app_alias (
  label text primary key check (
    label ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'
    and label not in ('www', 'api', 'app', 'admin', 'preview', 'staging', 'auth', 'mail')
  ),
  app_id uuid not null references family_app (id) on delete cascade,
  retired_at timestamptz
);

create or replace function family_app_revision_append_only() returns trigger as $$
begin
  raise exception 'family_app_revision is append-only';
end;
$$ language plpgsql;

create trigger family_app_revision_no_mutate
  before update or delete on family_app_revision
  for each row execute function family_app_revision_append_only();

create or replace function family_app_lock_timestamps_immutable() returns trigger as $$
begin
  if old.first_install_at is not null and new.first_install_at is distinct from old.first_install_at then
    raise exception 'family_app.first_install_at is immutable once set';
  end if;
  if old.first_exposed_at is not null and new.first_exposed_at is distinct from old.first_exposed_at then
    raise exception 'family_app.first_exposed_at is immutable once set';
  end if;
  return new;
end;
$$ language plpgsql;

create trigger family_app_immutable_locks
  before update on family_app
  for each row execute function family_app_lock_timestamps_immutable();

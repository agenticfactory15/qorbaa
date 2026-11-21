alter table kin_group add column invite_slug text;
alter table kin_group add constraint family_invite_slug_valid check (
  invite_slug is null or (kind = 'family' and invite_slug ~ '^[A-Za-z0-9][A-Za-z0-9-]{1,30}[A-Za-z0-9]$')
);
create unique index family_invite_slug_unique on kin_group (lower(invite_slug)) where invite_slug is not null;

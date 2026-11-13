-- 014: one profile photo per member (D-087), shown by the owner's photos-and-news audience (media_audience, D-046).
-- Never hidden or blurred because of gender. Unregistered persons have no photo (D-050). Albums stay deferred.
create table person_photo (
  person_id uuid primary key references person (id) on delete cascade,
  mime text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  bytes bytea not null check (octet_length(bytes) <= 1048576),
  updated_at timestamptz not null default now()
);

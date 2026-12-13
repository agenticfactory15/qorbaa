-- D-292: a published family app's address starts the member journey, which verifies relatives through the family's link.
-- Families with a published app but no link get an internal link name (never shown; the app address is the invitation).
with need as (
  select g.id, rtrim(left(a.subdomain_label, 20), '-') || '-' || left(replace(g.id::text, '-', ''), 8) as slug
    from family_app a join kin_group g on g.id = a.kin_group_id
   where a.status = 'published' and g.invite_slug is null and g.merged_into is null and g.archived_at is null
), named as (
  insert into family_invite_name (slug, group_id)
  select lower(slug), id from need on conflict (slug) do nothing
  returning slug, group_id
)
update kin_group g set invite_slug = n.slug from named n where g.id = n.group_id and g.invite_slug is null;

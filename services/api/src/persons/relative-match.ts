import { normalizeName, sameName } from '@qurba/arabic';
import type { Db, Gender } from './persons';

/** Directory results are limited to family metadata already safe to publish. */
export async function relativeFamilies(c: Db, name: string, homeId: string | null) {
  return (await c.query<{ id: string; name: string; tribe: string | null; about: string | null; home: boolean }>(
    `select g.id, g.name, t.name as tribe, r.body as about, coalesce(g.id = $2, false) as home
       from kin_group g
       left join lateral (
         with recursive parents(id, kind, name, parent_group_id) as (
           select id, kind, name, parent_group_id from kin_group where id = g.parent_group_id and archived_at is null
           union select k.id, k.kind, k.name, k.parent_group_id from kin_group k
             join parents p on p.parent_group_id = k.id and p.kind <> 'tribe' where k.archived_at is null
         ) select name from parents where kind = 'tribe' order by id limit 1
       ) t on true
       left join revision r on r.id = g.invite_about_revision_id and r.hidden_by is null
      where g.kind = 'family' and g.merged_into is null and g.archived_at is null
        and family_key(g.name) = family_key($1)
        and (g.id = $2 or exists (select from membership m join person p on p.id = m.person_id
              where m.group_id = g.id and m.status = 'active' and m.basis = 'lineage' and p.removed_at is null))
      order by home desc, g.name, g.id limit 20`, [name, homeId])).rows;
}

interface Candidate { id: string; component: string; ancestors: string[] }

/** Match only typed values. Recorded parent links take precedence over the imported name chain. */
export async function matchRelative(
  c: Db,
  node: string,
  group: string | null,
  gender: Gender,
  given: string,
  ancestors: string[],
  hide?: (ids: string[]) => Promise<Set<string>>,
) {
  const { rows } = await c.query<Candidate>(`
    select p.id, p.component_id as component, coalesce(nullif(line.names, '{}'), pn.ancestor_names) as ancestors
      from person p join person_name pn on pn.person_id = p.id
      left join lateral (
        with recursive fathers(id, seen, depth) as (
          select p.id, array[p.id], 0
          union all
          select parent.id, f.seen || parent.id, f.depth + 1 from fathers f
          cross join lateral (
            select fp.id from person_record child join relation r on r.to_record = child.id
            join person_record parent on parent.id = r.from_record join person fp on fp.id = parent.person_id
            where child.person_id = f.id and fp.gender = 'm' and fp.removed_at is null
              and r.type = 'PARENT_OF' and r.status = 'confirmed' and not r.limited_family_link
            order by r.created_at, r.id limit 1
          ) parent
          where f.depth < 10 and not (parent.id = any(f.seen))
        )
        select array_agg(n.given order by f.depth) filter (where f.depth > 0) as names
          from fathers f join person_name n on n.person_id = f.id
      ) line on true
     where p.id <> $1 and p.removed_at is null and p.gender = $3 and pn.search_key = $4
       and (case when $2::uuid is null then p.component_id = (select component_id from person where id = $1)
                 else exists (select from membership m where m.person_id = p.id and m.group_id = $2 and m.status = 'active' and m.basis = 'lineage') end)
       and not exists (select from unnest($5::text[]) with ordinality as typed(name, depth)
         where relative_name_key((coalesce(nullif(line.names, '{}'), pn.ancestor_names))[typed.depth::int]) <> typed.name)
     order by p.id limit 201`, [node, group, gender, normalizeName(given), ancestors.map(normalizeName)]);
  const matched = rows.filter(row => ancestors.every((name, index) => sameName(name, row.ancestors?.[index] ?? '')));
  // F3-11: exclude candidates hidden from the viewer before deciding none / one / ambiguous so hidden records never trigger ask_more_names.
  const hidden = hide && matched.length ? await hide(matched.map(row => row.id)) : new Set<string>();
  const matches = matched.filter(row => !hidden.has(row.id));
  if (rows.length > 200 && matches.length >= 1) return { kind: 'ambiguous' as const, next: ancestors.length < 10 ? ancestors.length + 2 : null };
  if (!matches.length) return { kind: 'none' as const };
  if (matches.length === 1) return { kind: 'one' as const, person: matches[0]! };
  return { kind: 'ambiguous' as const, next: matches.filter(row => row.ancestors?.[ancestors.length]).length > 1 && ancestors.length < 10 ? ancestors.length + 2 : null };
}

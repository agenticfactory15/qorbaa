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

interface Candidate { id: string; component: string | null; ancestors: string[] }

/** Match only typed values. Recorded parent links take precedence over the imported name chain. */
export async function matchRelative(
  c: Db,
  node: string,
  group: string | null,
  gender: Gender,
  given: string,
  ancestors: readonly string[],
  hide?: (ids: string[]) => Promise<Set<string>>,
  viewerAccount?: string,
  parents: readonly string[] = [],
) {
  let after: string | null = null;
  let first: Candidate | undefined;
  let count = 0;
  let withMoreNames = 0;
  const next = ancestors.length < 10 ? ancestors.length + 2 : null;
  for (;;) {
    const { rows }: { rows: Candidate[] } = await c.query<Candidate>(`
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
       and ($6::uuid is null or p.id > $6)
       and not exists (
         select from block b where (b.blocker_account_id = $7 and b.blocked_account_id = p.account_id)
                                or (b.blocker_account_id = p.account_id and b.blocked_account_id = $7))
       and not exists (select from unnest($5::text[]) with ordinality as typed(name, depth)
         where relative_name_key((coalesce(nullif(line.names, '{}'), pn.ancestor_names))[typed.depth::int]) <> typed.name)
       -- Owner report 2026-12-17: a record with another recorded father or mother (confirmed or not) is not the
       -- son or brother added under these parents.
       and not exists (
         select from relation r join person_record y on y.id = r.to_record join person_record x on x.id = r.from_record
           join person a on a.id = x.person_id and a.removed_at is null
          where r.type = 'PARENT_OF' and r.status <> 'disputed' and y.person_id = p.id and a.id <> all($8::uuid[])
            and exists (select from person k where k.id = any($8::uuid[]) and k.gender = a.gender))
     order by p.id limit 200`, [node, group, gender, normalizeName(given), ancestors.map(normalizeName), after, viewerAccount ?? null,
      [...parents]]);
    const matched = rows.filter(row => ancestors.every((name, index) => sameName(name, row.ancestors?.[index] ?? '')));
    const hidden = hide && matched.length ? await hide(matched.map(row => row.id)) : new Set<string>();
    // F3-11: page through candidates without using their raw number to classify the result.
    for (const candidate of matched) {
      if (hidden.has(candidate.id)) continue;
      first ??= candidate;
      count++;
      if (candidate.ancestors?.[ancestors.length]) withMoreNames++;
      if (count >= 2 && (next === null || withMoreNames >= 2)) return { kind: 'ambiguous' as const, next };
    }
    if (rows.length < 200) break;
    after = rows.at(-1)!.id;
  }
  if (count > 1) return { kind: 'ambiguous' as const, next: null };
  if (first) return { kind: 'one' as const, person: first };
  return { kind: 'none' as const };
}

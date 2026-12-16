import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { normalizeName } from '@qurba/arabic';
import { inScopeIds } from '../access/scope-check';
import { hiddenFrom } from '../policy/presence';

/**
 * D-295 (7), D-298: «أصهار العائلة». The families joined to this family by marriage, in two lists:
 * - `daughters` «تزوّجوا من بناتنا»: the families of the men who married the family's daughters;
 * - `sons` «تزوّجنا من بناتهم»: the families of the women who married the family's men.
 *
 * Privacy (all on the server, NFR-020): only confirmed marriages that are not pending cross-family links; both spouses
 * not removed, in the viewer's component and in his scope (C0.2); a block either way drops the couple. A wife whose name
 * the viewer may not see (D-101, D-154, D-160, D-204 via `hiddenFrom`) is dropped with her family, before grouping, so
 * no count, key or name carries her. A daughter whose name he may not see stays as «كريمة» beside her husband, as in the
 * tree (D-154), with no id. Computed per viewer; nothing is cached.
 */
export const HIDDEN_NAME = 'كريمة';
export const NO_FAMILY = 'لم تُذكر العائلة';

export interface InLawPerson { personId: string | null; name: string }
export interface InLawCouple { ours: InLawPerson; theirs: InLawPerson }
export interface InLawFamily { key: string; name: string; couples: InLawCouple[] }
export interface InLaws { family: { id: string; name: string }; daughters: InLawFamily[]; sons: InLawFamily[] }

interface Pair { ours: string; theirs: string }
interface PersonRow { id: string; gender: 'm' | 'f'; given: string; family: string | null; father: string | null; account_id: string | null; linked: string | null; grp_name: string | null }

export async function familyInLaws(pool: Pool, kin: Kinship, viewer: string, viewerAccount: string, group: { id: string; name: string }): Promise<InLaws> {
  const pairs = (await pool.query<Pair>(
    `with fam as (
       select m.person_id from membership m join person p on p.id = m.person_id
        where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active' and p.removed_at is null)
     select distinct ro.person_id as ours, rt.person_id as theirs
       from relation r
       join person_record ro on ro.id in (r.from_record, r.to_record)
       join person_record rt on rt.id = case when ro.id = r.from_record then r.to_record else r.from_record end
       join person t on t.id = rt.person_id and t.removed_at is null
      where r.type = 'SPOUSE_OF' and r.status = 'confirmed' and not r.limited_family_link
        and ro.person_id in (select person_id from fam) and rt.person_id not in (select person_id from fam)
        and ro.person_id <> rt.person_id`, [group.id])).rows;
  const empty: InLaws = { family: group, daughters: [], sons: [] };
  if (!pairs.length) return empty;

  const ids = [...new Set(pairs.flatMap(p => [p.ours, p.theirs]))];
  // One row per person: name, typed family, the father's typed name, account, and the family he or she belongs to
  // (a single active lineage family, else the family the record is linked to), merged families resolved.
  const rows = new Map((await pool.query<PersonRow>(
    `select p.id, p.gender, pn.given, pn.family, pn.ancestor_names[1] as father, p.account_id,
            coalesce(lin.grp, lk.grp) as linked, g.name as grp_name
       from person p join person_name pn on pn.person_id = p.id
       left join lateral (
         select case when count(distinct coalesce(k.merged_into, k.id)) = 1 then (array_agg(distinct coalesce(k.merged_into, k.id)))[1] end as grp
           from membership m join kin_group k on k.id = m.group_id and k.kind = 'family'
          where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active') lin on true
       left join lateral (
         select coalesce(k.merged_into, k.id) as grp from person_family_link l join kin_group k on k.id = l.family_id
          where l.person_id = p.id) lk on true
       left join kin_group g on g.id = coalesce(lin.grp, lk.grp) and g.kind = 'family' and g.archived_at is null and g.merged_into is null
      where p.id = any($1::uuid[]) and p.removed_at is null`, [ids])).rows.map(r => [r.id, r]));

  const inScope = await inScopeIds(pool, kin, viewer, ids, { allowUnattachedFamilyNodes: true });
  const hidden = await hiddenFrom(pool, kin, viewer, ids);
  const blocked = new Set((await pool.query<{ a: string }>(
    `select case when blocker_account_id = $1 then blocked_account_id else blocker_account_id end as a
       from block where blocker_account_id = $1 or blocked_account_id = $1`, [viewerAccount])).rows.map(r => r.a));

  const ownName = normalizeName(group.name);
  // The father in the tree (a man, so never hidden), else the father's name typed with the record.
  const fatherOf = new Map(ids.map(id => [id, kin.has(id) ? kin.parents(id).find(x => kin.male(x)) : undefined]));
  const fatherIds = [...new Set([...fatherOf.values()].filter((x): x is string => !!x))];
  const fatherNames = new Map((await pool.query<{ person_id: string; given: string }>(
    'select person_id, given from person_name where person_id = any($1::uuid[])', [fatherIds])).rows.map(r => [r.person_id, r.given]));
  const father = (id: string, row: PersonRow) => {
    const inTree = fatherOf.get(id);
    return (inTree ? fatherNames.get(inTree) : undefined) ?? row.father ?? null;
  };
  const label = (id: string, row: PersonRow): InLawPerson => {
    if (hidden.has(id)) {
      const f = father(id, row);
      return { personId: null, name: f ? `${HIDDEN_NAME} بنت ${f}` : HIDDEN_NAME };
    }
    const f = father(id, row);
    return { personId: id, name: f ? `${row.given} ${row.gender === 'f' ? 'بنت' : 'بن'} ${f}` : row.given };
  };

  const lists = { daughters: new Map<string, InLawFamily>(), sons: new Map<string, InLawFamily>() };
  for (const { ours, theirs } of pairs) {
    const o = rows.get(ours), t = rows.get(theirs);
    if (!o || !t || o.gender === t.gender) continue;
    if (!kin.has(ours) || !kin.has(theirs) || !kin.connected(viewer, ours) || !kin.connected(viewer, theirs)) continue;
    if (!inScope.has(ours) || !inScope.has(theirs)) continue;
    if ((o.account_id && blocked.has(o.account_id)) || (t.account_id && blocked.has(t.account_id))) continue;
    // Our men's wives: a wife hidden from him goes with her family (her family is part of her name, D-154).
    if (o.gender === 'm' && hidden.has(theirs)) continue;
    // The other family: his or her family in Qorbaa, else the typed family name, else «not given».
    let key: string, name: string;
    if (t.linked && t.grp_name) {
      if (t.linked === group.id) continue; // a marriage inside the family
      key = `g:${t.linked}`; name = t.grp_name;
    } else if (t.family?.trim()) {
      const n = normalizeName(t.family);
      if (n === ownName) continue; // typed with this family's own name: inside the family
      key = `n:${n}`; name = t.family.trim();
    } else { key = 'none'; name = NO_FAMILY; }
    const list = o.gender === 'f' ? lists.daughters : lists.sons;
    const entry = list.get(key) ?? { key, name, couples: [] };
    entry.couples.push({ ours: label(ours, o), theirs: label(theirs, t) });
    list.set(key, entry);
  }
  // By name, never by count (D-026: no ranking of families); «not given» last.
  const sorted = (m: Map<string, InLawFamily>) => [...m.values()]
    .sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : a.name.localeCompare(b.name, 'ar')));
  return { family: group, daughters: sorted(lists.daughters), sons: sorted(lists.sons) };
}

import type { Db, Gender } from './persons';
import { lineageGroup } from './persons';
import { limitedRelatives } from './limited-relatives';
import { matchRelative } from './relative-match';

// Owner's report (2026-11-24): «لم يظهر لي ان زوجتي انضمت عندما سجلت في عائلتها». A person can be recorded in two
// trees: her family's (where she joins) and her husband's (a record he added). When a member joins, the relatives
// who recorded her elsewhere are told:
// - a record already linked to her (a restricted link, or a family reference of D-171) gets a notice;
// - an unlinked record that matches her uniquely (same name, same family or the same restricted relative, and every
//   ancestor name entered) gets one question, «هل هي …؟». Only the answer links them (D-042: never an automatic merge).
// Only the record's direct relatives are told (parents, children, spouse): they already see the record by name, and
// for a woman they are her mahrams or women (D-101).

const DIRECT = `select distinct o.account_id from relation r
    join person_record ra on ra.id = r.from_record join person_record rb on rb.id = r.to_record
    join person o on o.id = case when ra.person_id = $1 then rb.person_id else ra.person_id end
   where (ra.person_id = $1 or rb.person_id = $1) and r.status = 'confirmed' and r.type in ('PARENT_OF', 'SPOUSE_OF')
     and not r.limited_family_link and o.account_id is not null and o.removed_at is null
     and not (r.type = 'SPOUSE_OF' and exists (select from marriage_event e where e.relation_id = r.id and e.kind = 'end'))`;

async function directAccounts(c: Db, person: string): Promise<string[]> {
  return (await c.query<{ account_id: string }>(DIRECT, [person])).rows.map(row => row.account_id);
}

async function notify(c: Db, accounts: Iterable<string>, kind: string, ref: string, key: string) {
  for (const account of new Set(accounts)) {
    await c.query('insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, $2, $3, $4) on conflict do nothing', [account, kind, ref, key]);
  }
}

/** Call in the same transaction that attached the account (every way of joining). */
export async function announceJoin(c: Db, personId: string): Promise<void> {
  const { rows: [joined] } = await c.query<{ account_id: string | null; gender: Gender; given: string; component_id: string | null }>(
    `select p.account_id, p.gender, n.given, p.component_id from person p join person_name n on n.person_id = p.id
      where p.id = $1 and p.removed_at is null`, [personId]);
  if (!joined?.account_id) return;
  const self = joined.account_id;

  // 1. A restricted link made to her own record: the relative at the other end.
  const restricted = (await c.query<{ account_id: string }>(
    `select distinct o.account_id from relation r
       join person_record ra on ra.id = r.from_record join person_record rb on rb.id = r.to_record
       join person o on o.id = case when ra.person_id = $1 then rb.person_id else ra.person_id end
      where (ra.person_id = $1 or rb.person_id = $1) and r.limited_family_link and r.status = 'confirmed'
        and o.account_id is not null and o.removed_at is null`, [personId])).rows.map(row => row.account_id);
  await notify(c, restricted.filter(a => a !== self), 'linked_relative_joined', `person:${personId}`, `linked_joined:${personId}`);

  // 2. Records in other trees already referenced to her (D-171): their direct relatives.
  const references = (await c.query<{ person_id: string }>(
    `select l.person_id from person_family_link l join person s on s.id = l.person_id and s.removed_at is null
       join change_set cs on cs.id = l.change_set_id and cs.state = 'applied'
      where l.matched_person_id = $1`, [personId])).rows;
  for (const { person_id: record } of references) {
    await notify(c, (await directAccounts(c, record)).filter(a => a !== self), 'linked_relative_joined', `person:${record}`, `linked_joined:${record}`);
  }

  await suggestLinks(c, personId);
}

/** Unlinked records in other trees that may be this member: ask their direct relatives once. */
export async function suggestLinks(c: Db, personId: string): Promise<void> {
  const { rows: [joined] } = await c.query<{ account_id: string | null; gender: Gender; given: string }>(
    `select p.account_id, p.gender, n.given from person p join person_name n on n.person_id = p.id
      where p.id = $1 and p.removed_at is null`, [personId]);
  if (!joined?.account_id) return;
  const self = joined.account_id;
  const family = await lineageGroup(c, personId);
  if (!family) return;
  const { rows: [group] } = await c.query<{ name: string }>(
    'select name from kin_group where id = $1 and archived_at is null and merged_into is null', [family]);
  if (!group) return;
  const candidates = (await c.query<{ id: string; ancestors: string[] }>(
    `select s.id, sn.ancestor_names as ancestors
       from person s join person_name sn on sn.person_id = s.id
       join person me on me.id = $1 join person_name mn on mn.person_id = me.id
      where s.account_id is null and s.removed_at is null and s.gender = me.gender and sn.search_key = mn.search_key
        and s.component_id is distinct from me.component_id
        and not exists (select from person_family_link l where l.person_id = s.id)
        and not exists (
          select from membership m join kin_group g on g.id = m.group_id
           where m.person_id = s.id and m.status = 'active' and m.basis = 'lineage' and g.kind = 'family'
             and g.archived_at is null and g.merged_into is null)
        and (family_key(sn.family) = family_key($2)
          or exists (
            -- the same relative is linked to both: e.g. she linked her husband, who had recorded his wife himself
            select from relation r1
              join person_record a1 on a1.id = r1.from_record join person_record b1 on b1.id = r1.to_record
              join relation r2 on r2.type = r1.type and r2.status = 'confirmed' and not r2.limited_family_link
              join person_record a2 on a2.id = r2.from_record join person_record b2 on b2.id = r2.to_record
             where r1.limited_family_link and r1.status = 'confirmed'
               and ((b1.person_id = me.id and b2.person_id = s.id and a2.person_id = a1.person_id)
                 or (a1.person_id = me.id and a2.person_id = s.id and b2.person_id = b1.person_id)))
          -- D-293: the same, when her link to him is an accepted family reference (her record of him matched to his)
          or exists (
            select from person_family_link l
              join person_record xr on xr.person_id = l.person_id
              join relation r1 on (r1.from_record = xr.id or r1.to_record = xr.id) and r1.status = 'confirmed' and not r1.limited_family_link
              join person_record o1 on o1.id = case when r1.from_record = xr.id then r1.to_record else r1.from_record end
              join person_record hr on hr.person_id = l.matched_person_id
              join relation r2 on r2.type = r1.type and r2.status = 'confirmed' and not r2.limited_family_link
                and (r2.from_record = hr.id or r2.to_record = hr.id) and ((r2.to_record = hr.id) = (r1.to_record = xr.id))
              join person_record o2 on o2.id = case when r2.from_record = hr.id then r2.to_record else r2.from_record end
             where o1.person_id = me.id and o2.person_id = s.id))
      order by s.id limit 20`, [personId, group.name])).rows;
  for (const candidate of candidates) {
    const match = await matchRelative(c, candidate.id, family, joined.gender, joined.given, (candidate.ancestors ?? []).filter(Boolean));
    if (match.kind !== 'one' || match.person.id !== personId) continue;
    for (const account of await directAccounts(c, candidate.id)) {
      if (account === self) continue;
      if (joined.gender === 'f') {
        const viewer = (await c.query<{ id: string }>(
          'select id from person where account_id = $1 and removed_at is null', [account])).rows[0];
        const allowed = viewer && (await limitedRelatives(c, viewer.id, account, { id: personId, local: false })).focusedPerson;
        if (!allowed || allowed.veiled) continue;
      }
      const { rows: [created] } = await c.query<{ id: string }>(
        `insert into family_link_suggestion (person_id, candidate_id, family_id, account_id) values ($1, $2, $3, $4)
         on conflict do nothing returning id`, [candidate.id, personId, family, account]);
      if (created) await notify(c, [account], 'family_link_suggestion', `suggestion:${created.id}`, `suggest:${created.id}`);
    }
  }
}

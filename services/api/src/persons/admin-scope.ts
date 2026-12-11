import { NotFoundException } from '@nestjs/common';
import { ATTACHED_FAMILY_PERSONS_SQL } from '../access/access.service';
import { refreshComponents } from '../kinship/graph';
import type { Db } from './persons';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const notFound = () => new NotFoundException({ error: 'not_found' });

/**
 * «Attached to family F» (super admin only, owner's list of 2026-11-25): a living person with NO active lineage membership in
 * any family, who sits in the same kinship component as an active lineage member of F. Such a person (e.g. a daughter's
 * daughter whose father belongs to no registered family) is reached through F's tree but is in no family.
 * `alias` is the person table alias in the calling query.
 */
export const NO_FAMILY_SQL = (alias: string) => `not exists (
  select 1 from membership nm join kin_group ng on ng.id = nm.group_id and ng.kind = 'family' and ng.merged_into is null and ng.archived_at is null
   where nm.person_id = ${alias}.id and nm.basis = 'lineage' and nm.status = 'active')`;

/** Components of F's active lineage members, for `$1` = family id (empty when F is not an active family). */
export const FAMILY_COMPONENTS_SQL = `select mp.component_id from membership fm
    join kin_group fg on fg.id = fm.group_id and fg.kind = 'family' and fg.merged_into is null and fg.archived_at is null
    join person mp on mp.id = fm.person_id and mp.removed_at is null
   where fm.group_id = $1 and fm.basis = 'lineage' and fm.status = 'active' and mp.component_id is not null`;

export async function requireAdminFamily(c: Db, familyId: string, lock = false) {
  if (!uuid.test(familyId)) throw notFound();
  const family = await c.query(
    `select 1 from kin_group where id = $1 and kind = 'family' and merged_into is null and archived_at is null ${lock ? 'for share' : ''}`, [familyId]);
  if (!family.rowCount) throw notFound();
}

/**
 * The person must be a lineage member of family F, or attached to F (see NO_FAMILY_SQL). A member's row locks are
 * `for share` on the family and the membership; an attached person has no membership, so only the person row is locked.
 */
export async function requireAdminFamilyPerson(c: Db, familyId: string, personId: string, lock = false) {
  if (!uuid.test(familyId) || !uuid.test(personId)) throw notFound();
  const { rows: [member] } = await c.query<{ account_id: string | null }>(
    `select p.account_id from membership m
       join kin_group g on g.id = m.group_id and g.kind = 'family' and g.merged_into is null and g.archived_at is null
       join person p on p.id = m.person_id and p.removed_at is null
      where m.group_id = $1 and m.person_id = $2 and m.basis = 'lineage' and m.status = 'active'
      ${lock ? 'for update of p for share of g, m' : ''}`, [familyId, personId]);
  if (member) return member;
  const { rows: [attached] } = await c.query<{ account_id: string | null }>(
    `select p.account_id from person p
      where p.id = $2 and p.removed_at is null and ${NO_FAMILY_SQL('p')}
        and p.id in (${ATTACHED_FAMILY_PERSONS_SQL('$1')})
      ${lock ? 'for update of p' : ''}`, [familyId, personId]);
  if (!attached) throw notFound();
  return attached;
}

/** Archive exclusive family members and recalculate connected components cleanly inside persons graph maintenance. */
export async function archiveFamilyGraph(c: Db, id: string, people: string[], actor: string) {
  const neighbors = people.length ? (await c.query<{ id: string }>(
    `with removed as (select unnest($1::uuid[]) as id)
     select distinct case when a.id is null then l.a else l.b end as id from person_link l
      left join removed a on a.id = l.a left join removed b on b.id = l.b
     where (a.id is null) <> (b.id is null)`, [people])).rows : [];
  await c.query(`insert into archived_family_membership
                    (archive_group_id, group_id, person_id, basis, status, previous_account_id, previous_component_id)
                  select $1, m.group_id, m.person_id, m.basis, m.status,
                         case when p.id = any($2::uuid[]) then p.account_id end,
                         case when p.id = any($2::uuid[]) then p.component_id end
                    from membership m join person p on p.id = m.person_id
                   where m.group_id = $1 or m.person_id = any($2::uuid[])`, [id, people]);
  const removed = await c.query('delete from membership where group_id = $1 or person_id = any($2::uuid[])', [id, people]);
  await c.query(`update person set removed_at = now(), removed_by = $2, account_id = null, component_id = null
                  where id = any($1::uuid[])`, [people, actor]);
  await c.query(`update role_assignment set ends = now()
                  where scope_type = 'group' and scope_id = $1 and ends is null`, [id]);
  await c.query('update kin_group set archived_at = now() where id = $1', [id]);
  await refreshComponents(c, neighbors.map(p => p.id));
  return removed.rowCount ?? 0;
}

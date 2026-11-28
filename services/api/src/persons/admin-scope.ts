import { NotFoundException } from '@nestjs/common';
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
        and p.component_id in (${FAMILY_COMPONENTS_SQL})
      ${lock ? 'for update of p' : ''}`, [familyId, personId]);
  if (!attached) throw notFound();
  return attached;
}

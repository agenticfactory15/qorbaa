import { NotFoundException } from '@nestjs/common';
import type { Db } from './persons';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const notFound = () => new NotFoundException({ error: 'not_found' });

export async function requireAdminFamily(c: Db, familyId: string, lock = false) {
  if (!uuid.test(familyId)) throw notFound();
  const family = await c.query(
    `select 1 from kin_group where id = $1 and kind = 'family' and merged_into is null and archived_at is null ${lock ? 'for share' : ''}`, [familyId]);
  if (!family.rowCount) throw notFound();
}

export async function requireAdminFamilyPerson(c: Db, familyId: string, personId: string, lock = false) {
  if (!uuid.test(familyId) || !uuid.test(personId)) throw notFound();
  const { rows: [person] } = await c.query<{ account_id: string | null }>(
    `select p.account_id from membership m
       join kin_group g on g.id = m.group_id and g.kind = 'family' and g.merged_into is null and g.archived_at is null
       join person p on p.id = m.person_id and p.removed_at is null
      where m.group_id = $1 and m.person_id = $2 and m.basis = 'lineage' and m.status = 'active'
      ${lock ? 'for update of p for share of g, m' : ''}`, [familyId, personId]);
  if (!person) throw notFound();
  return person;
}

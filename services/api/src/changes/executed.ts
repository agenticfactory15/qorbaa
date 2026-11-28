import type { Pool, PoolClient } from 'pg';
import { assertChangeAllowed } from '../moderation/edit-restriction';

// «التعديلات» in «عائلتي»: a change is shown only when it was really executed, recorded explicitly in
// change_set.executed_at and change_set.family_id (migration 055). Status alone is never evidence.

type Db = Pool | PoolClient;

/** Kinds written by a tree-UI action that takes effect at once. Settings (privacy.*) and joining flows are not tree edits. */
export function appliesAtOnce(kind: string): boolean {
  return /^relative\.(add_|set_mother$|link_milk_mother$|family_reference$|family_leave$)/.test(kind)
    || kind === 'person.facts' || kind === 'person.remove' || kind === 'change.revert'
    || /^profile\.(add_|birth$|name_details$)/.test(kind);
}

/** The family a person belongs to now: his lineage family first, else any active family, else the family he was linked to. */
export async function familyOfPerson(c: Db, personId: string | null | undefined): Promise<string | null> {
  if (!personId || !/^[0-9a-f-]{36}$/.test(personId)) return null;
  const m = await c.query<{ id: string }>(
    `select g.id from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
      where m.person_id = $1 and m.status = 'active'
      order by (g.merged_into is null and g.archived_at is null) desc, (m.basis = 'lineage') desc, g.id limit 1`, [personId]);
  if (m.rows[0]) return m.rows[0].id;
  return (await c.query<{ family_id: string }>('select family_id from person_family_link where person_id = $1', [personId])).rows[0]?.family_id ?? null;
}

/** Marks a change as executed now, in this family (or the family of this person). Call it in the transaction that did the work. */
export async function markExecuted(c: Db, changeId: string, o: { family?: string | null; person?: string | null }): Promise<void> {
  const family = o.family ?? await familyOfPerson(c, o.person);
  await c.query('update change_set set executed_at = coalesce(executed_at, now()), family_id = coalesce($2, family_id) where id = $1', [changeId, family]);
}

/** The undo of an executed change: the original is marked reverted by the caller; the undo itself is an event of the same family. */
export async function recordRevert(c: Db, originalId: string, author: string | null): Promise<void> {
  // Ticket #147: undoing a change is an edit of the people and families it touched.
  const o = (await c.query<{ payload_json: Record<string, unknown> | null; target_person_id: string | null }>('select payload_json, target_person_id from change_set where id = $1', [originalId])).rows[0];
  if (o) await assertChangeAllowed(c, author, 'change.revert', { ...(o.payload_json ?? {}), node: o.payload_json?.node ?? o.payload_json?.person ?? o.target_person_id });
  await c.query(
    `insert into change_set (author_account_id, kind, payload_json, reason, state, reverts_change_set_id, target_person_id, executed_at, family_id)
     select $2, 'change.revert', jsonb_build_object('of', kind, 'person', coalesce(payload_json->>'person', payload_json->>'node', target_person_id::text)),
            'تراجع عن تعديل', 'applied', id, target_person_id, now(), family_id
       from change_set where id = $1`, [originalId, author]);
}

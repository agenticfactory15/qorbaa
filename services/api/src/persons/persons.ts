import { BadRequestException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { refreshComponents, relationPersons } from '../kinship/graph';
import { appliesAtOnce, markExecuted } from '../changes/executed';
import { assertChangeAllowed } from '../moderation/edit-restriction';

// Creating persons and relations, shared by profile completion, adding relatives and imports.
// Names are stored in separate fields (D-061); every relation points at records, never at persons (D-042).

export type Db = Pool | PoolClient;
export type Gender = 'm' | 'f';
export type LifeStatus = 'alive' | 'deceased' | 'unknown';
export type RelationType = 'PARENT_OF' | 'SPOUSE_OF' | 'NURSED_BY';
export type RelationStatus = 'confirmed' | 'unconfirmed' | 'disputed';

export interface NameInput { given: string; father?: string; grandfather?: string; family?: string }

export const NAME_MAX = 40;

/**
 * D-092: an account has SAVED its sign-in when it has a working email-and-password or Google credential. Until then the
 * person counts as not joined for invitations: any relative may invite him again, and the new invitation reopens the
 * same account on the new device.
 */
export const signInSaved = (accountColumn: string) =>
  `(${accountColumn} is not null and exists (select 1 from credential cr where cr.account_id = ${accountColumn} and cr.revoked_at is null))`;

/** Trims each name part; returns null if the given name is empty or any part is too long or contains digits or symbols. */
export function cleanName(n: Partial<Record<keyof NameInput, unknown>> | undefined): NameInput | null {
  const part = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  const ok = (s: string) => s.length <= NAME_MAX && !/[0-9٠-٩<>{}@#$%^*=+\\|/]/.test(s);
  const out = { given: part(n?.given), father: part(n?.father), grandfather: part(n?.grandfather), family: part(n?.family) };
  if (!out.given || !Object.values(out).every(ok)) return null;
  return out;
}

/** An optional short name part (kunya, nickname): letters only, at most 40 characters. */
export function optionalNamePart(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') throw new BadRequestException({ error: 'name_invalid' });
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > 40 || /[0-9٠-٩<>{}@#$%^*=+\\|/]/.test(t)) throw new BadRequestException({ error: 'name_invalid' });
  return t;
}

export async function changeSet(c: Db, author: string | null, kind: string, payload: unknown, sensitivity: 'normal' | 'sensitive' = 'normal', state: 'applied' | 'pending' = 'applied', executedIn?: string | null): Promise<string> {
  // Ticket #147: the central edit-restriction check, in the transaction of the write and before anything is recorded.
  if (author && state === 'applied' && appliesAtOnce(kind)) await assertChangeAllowed(c, author, kind, (payload ?? {}) as Record<string, unknown>);
  const r = await c.query<{ id: string }>(
    'insert into change_set (author_account_id, kind, payload_json, sensitivity, state) values ($1, $2, $3, $4, $5) returning id',
    [author, kind, JSON.stringify(payload ?? {}), sensitivity, state],
  );
  const id = r.rows[0]!.id;
  // «التعديلات»: a change written as applied from the tree UI is executed in this transaction; record when and where.
  if (state === 'applied' && appliesAtOnce(kind)) {
    const p = (payload ?? {}) as Record<string, unknown>;
    await markExecuted(c, id, { family: executedIn, person: String(p.node ?? p.person ?? '') });
  }
  return id;
}

/** A new person with one user-entered record. Returns both ids. */
export async function createPerson(c: Db, p: { name: NameInput; gender: Gender; life: LifeStatus; createdBy: string | null; groupId?: string | null; source?: 'user' | 'import' | 'gedcom'; importBatchId?: string | null; legacyId?: string | null }): Promise<{ personId: string; recordId: string }> {
  const r = await c.query<{ id: string }>('insert into person (gender, life_status) values ($1, $2) returning id', [p.gender, p.life]);
  const personId = r.rows[0]!.id;
  const ancestors = [p.name.father, p.name.grandfather].filter((x): x is string => !!x);
  await c.query(
    'insert into person_name (person_id, given, family, ancestor_names, search_key) values ($1, $2, $3, $4, $5)',
    [personId, p.name.given, p.name.family || null, ancestors, normalizeName(p.name.given)],
  );
  const rec = await c.query<{ id: string }>(
    'insert into person_record (person_id, source, import_batch_id, legacy_id, created_by) values ($1, $2, $3, $4, $5) returning id',
    [personId, p.source ?? 'user', p.importBatchId ?? null, p.legacyId ?? null, p.createdBy],
  );
  await refreshComponents(c, [personId]);
  if (p.groupId) await c.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing`, [personId, p.groupId]);
  return { personId, recordId: rec.rows[0]!.id };
}

async function insertRelation(c: Db, type: RelationType, fromRecord: string, toRecord: string, status: RelationStatus, createdBy: string | null, changeSetId: string | null): Promise<string> {
  const r = await c.query<{ id: string }>(
    'insert into relation (type, from_record, to_record, status, created_by, change_set_id) values ($1, $2, $3, $4, $5, $6) returning id',
    [type, fromRecord, toRecord, status, createdBy, changeSetId],
  );
  return r.rows[0]!.id;
}

export async function addRelation(c: Db, type: RelationType, fromRecord: string, toRecord: string, status: RelationStatus, createdBy: string | null, changeSetId: string | null, limited = false): Promise<string> {
  const id = await insertRelation(c, type, fromRecord, toRecord, status, createdBy, changeSetId);
  if (limited) await c.query('update relation set limited_family_link = true where id = $1', [id]);
  else await refreshComponents(c, await relationPersons(c, id)); // same transaction: no stale kinship (D-045)
  return id;
}

/** D-158: record the member's entry and refresh the graph only once the link is complete. */
export async function addNursingRelation(c: Db, child: string, mother: string, accountId: string, changeSetId: string, limited = false) {
  const id = await insertRelation(c, 'NURSED_BY', child, mother, 'confirmed', accountId, changeSetId);
  await c.query("insert into nursing (relation_id, conditions_state) values ($1, 'recorded')", [id]);
  if (limited) await c.query('update relation set limited_family_link = true where id = $1', [id]);
  else await refreshComponents(c, await relationPersons(c, id));
}

/** The person (and his first record) attached to a signed-in account. */
export async function personOfAccount(c: Db, accountId: string): Promise<{ personId: string; recordId: string; gender: Gender } | null> {
  const r = await c.query<{ id: string; gender: Gender; record_id: string }>(
    `select p.id, p.gender, (select pr.id from person_record pr where pr.person_id = p.id order by pr.created_at limit 1) as record_id
       from person p where p.account_id = $1`,
    [accountId],
  );
  const row = r.rows[0];
  return row ? { personId: row.id, recordId: row.record_id, gender: row.gender } : null;
}

/** The family group a person belongs to by lineage, if any. */
export async function lineageGroup(c: Db, personId: string): Promise<string | null> {
  const r = await c.query<{ group_id: string }>(
    `select m.group_id from membership m join kin_group g on g.id = m.group_id where m.person_id = $1 and m.basis = 'lineage' and g.kind = 'family' limit 1`,
    [personId],
  );
  return r.rows[0]?.group_id ?? null;
}

/**
 * D-307: one of this account's own entries: only it entered the person, who has not joined and is not removed. Such an
 * entry outside the account's tree is listed in «جودة البيانات» and its facts can be corrected there.
 */
export async function ownApartEntry(c: Db, accountId: string, personId: string): Promise<boolean> {
  return !!(await c.query(
    `select 1 from person p where p.id = $2 and p.removed_at is null and p.account_id is null
        and exists (select from person_record pr where pr.person_id = p.id and pr.created_by = $1)
        and not exists (select from person_record o where o.person_id = p.id and o.created_by is distinct from $1)`,
    [accountId, personId])).rowCount;
}

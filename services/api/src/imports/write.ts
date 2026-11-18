import type { Pool, PoolClient } from 'pg';
import { familyKey, normalizeName } from '@qurba/arabic';
import type { Analysis, GDate, Individual } from '@qurba/gedcom';
import { assignNewComponents, refreshComponents } from '../kinship/graph';

// The parts of an import shared by a member's branch import and the operator's founding import: writing the file's
// people and links in the caller's transaction, and undoing a whole batch.

export const PURGE_DAYS = 30;

/** Persons the batch created: the person each imported record was created with (before any identity link moved it). */
const CREATED_BY_BATCH = `select coalesce((select l.from_person_id from identity_link l where l.record_id = pr.id order by l.at limit 1), pr.person_id)
                            from person_record pr where pr.import_batch_id = $1`;

/** Living unless the file says deceased; unknown when no death is recorded and the birth is more than 100 years ago or missing. */
export function lifeOf(i: Individual, now: Date): 'alive' | 'deceased' | 'unknown' {
  if (i.deceased) return 'deceased';
  if (i.birth && i.birth.calendar === 'greg' && now.getUTCFullYear() - i.birth.year <= 100) return 'alive';
  if (i.birth && i.birth.calendar === 'hijri_umq' && (now.getUTCFullYear() - 622) * 33 / 32 - i.birth.year <= 103) return 'alive';
  return 'unknown';
}

export interface Written {
  pid: Map<string, string>;
  rid: Map<string, string>;
  /** Xrefs written (people with a name and sex). */
  ok: Set<string>;
  persons: number;
  parentRows: number;
  spouseRows: number;
  skipped: number;
  /** Separate families (components) among the written people. */
  trees: number;
}

/**
 * Persons and records (source gedcom, provenance = batch + xref), both parents' PARENT_OF links (paternal and maternal),
 * SPOUSE_OF with divorce events, then the family (component) ids. Family groups by surname: a group of the same name is
 * reused only inside `component` (security review #3); with no component (founding import) every group is new.
 */
export async function writeTree(c: PoolClient, s: Analysis, o: { batchId: string; accountId: string; changeSet: string; component: string | null; now: Date }): Promise<Written> {
  // The family of each person: his own surname, or else the nearest father up his line who has one (owner's review:
  // people without a surname were left out of the family page).
  const byX = new Map(s.individuals.map(i => [i.xref, i]));
  const fatherOf = new Map<string, string>();
  for (const l of s.parentLinks) if (byX.get(l.parent)?.sex === 'm') fatherOf.set(l.child, l.parent);
  const familyOf = new Map<string, string>();
  for (const i of s.individuals) {
    let sur: string | null = null;
    for (let cur: string | undefined = i.xref, n = 0; cur && n < 60 && !sur; cur = fatherOf.get(cur), n++) sur = byX.get(cur)?.surname ?? null;
    if (sur) familyOf.set(i.xref, sur);
  }
  // A family group of the same name, compared normalised («الدخيّل» = «الدخيل»), is reused only inside `component`.
  const existing = o.component ? (await c.query<{ id: string; name: string }>(
    `select g.id, g.name from kin_group g where g.kind = 'family' and g.merged_into is null
        and exists (select 1 from membership m join person p on p.id = m.person_id where m.group_id = g.id and p.component_id = $1)
      order by g.id`, [o.component])).rows : [];
  const groups = new Map<string, string>();
  for (const sur of new Set(familyOf.values())) {
    const g = existing.find(e => familyKey(e.name) === familyKey(sur)); // owner's note 21: «آل دخيل» = «الدخيل»
    groups.set(sur, g?.id ?? (await c.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', $1) returning id`, [sur])).rows[0]!.id);
  }
  const pid = new Map<string, string>(), rid = new Map<string, string>();
  // Only the valid part is written (§6 G6): people without a name or without sex are reported and skipped, never guessed.
  const list = s.individuals.filter(x => x.sex && x.given);
  const d = (x: GDate | null) => [x?.calendar ?? null, x?.year ?? null, x?.precision ?? null];
  for (let i = 0; i < list.length; i += 1000) {
    const ch = list.slice(i, i + 1000);
    const ps = (await c.query<{ id: string }>(
      `insert into person (gender, life_status, birth_calendar, birth_year, birth_precision, death_calendar, death_year, death_precision)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[], $6::text[], $7::int[], $8::text[]) returning id`,
      [ch.map(x => x.sex), ch.map(x => lifeOf(x, o.now)), ...[0, 1, 2].map(k => ch.map(x => d(x.birth)[k])), ...[0, 1, 2].map(k => ch.map(x => d(x.death)[k]))],
    )).rows;
    ch.forEach((x, j) => pid.set(x.xref, ps[j]!.id));
    await c.query(`insert into person_name (person_id, given, family, nickname, search_key) select * from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[])`,
      [ch.map(x => pid.get(x.xref)), ch.map(x => x.given), ch.map(x => x.surname), ch.map(x => x.nickname), ch.map(x => normalizeName(x.given))]);
    const recs = (await c.query<{ id: string; legacy_id: string }>(
      `insert into person_record (person_id, source, import_batch_id, legacy_id, created_by)
       select unnest($1::uuid[]), 'gedcom', $2, unnest($3::text[]), $4 returning id, legacy_id`,
      [ch.map(x => pid.get(x.xref)), o.batchId, ch.map(x => x.xref), o.accountId])).rows;
    for (const r of recs) rid.set(r.legacy_id, r.id);
    const withGroup = ch.filter(x => familyOf.has(x.xref));
    if (withGroup.length) await c.query(`insert into membership (person_id, group_id, basis) select unnest($1::uuid[]), unnest($2::uuid[]), 'lineage' on conflict do nothing`,
      [withGroup.map(x => pid.get(x.xref)), withGroup.map(x => groups.get(familyOf.get(x.xref)!))]);
  }
  const parentRows = s.parentLinks.filter(l => rid.has(l.parent) && rid.has(l.child));
  for (let i = 0; i < parentRows.length; i += 2000) {
    const ch = parentRows.slice(i, i + 2000);
    await c.query(`insert into relation (type, from_record, to_record, status, created_by, change_set_id) select 'PARENT_OF', unnest($1::uuid[]), unnest($2::uuid[]), 'confirmed', $3, $4`,
      [ch.map(l => rid.get(l.parent)), ch.map(l => rid.get(l.child)), o.accountId, o.changeSet]);
  }
  const spouseRows = s.spouseLinks.filter(sp => rid.has(sp.husb) && rid.has(sp.wife));
  const joined: [string, string][] = parentRows.map(l => [pid.get(l.parent)!, pid.get(l.child)!]);
  for (let i = 0; i < spouseRows.length; i += 2000) {
    const ch = spouseRows.slice(i, i + 2000);
    const rel = (await c.query<{ id: string; f: string; t: string }>(
      `insert into relation (type, from_record, to_record, status, created_by, change_set_id)
       select 'SPOUSE_OF', unnest($1::uuid[]), unnest($2::uuid[]), 'confirmed', $3, $4 returning id, from_record as f, to_record as t`,
      [ch.map(sp => rid.get(sp.husb)), ch.map(sp => rid.get(sp.wife)), o.accountId, o.changeSet])).rows;
    // A divorce ends the marriage it belongs to (matched by the pair of records, not by row order).
    const divorced = new Set(ch.filter(sp => sp.divorced).map(sp => `${rid.get(sp.husb)}|${rid.get(sp.wife)}`));
    const div = rel.filter(r => divorced.delete(`${r.f}|${r.t}`)).map(r => r.id);
    if (div.length) await c.query(`insert into marriage_event (relation_id, kind, end_reason) select unnest($1::uuid[]), 'end', 'divorce'`, [div]);
  }
  // The new people link only to each other (an anchor or «هو نفسه» stays pending), so their families are computed in
  // memory: same rule as person_link (confirmed links; a marriage joins two families only while it lasts).
  for (const sp of spouseRows) if (!sp.divorced) joined.push([pid.get(sp.husb)!, pid.get(sp.wife)!]);
  const trees = await assignNewComponents(c, [...pid.values()], joined);
  return { trees, pid, rid, ok: new Set(list.map(x => x.xref)), persons: list.length, parentRows: parentRows.length, spouseRows: spouseRows.length, skipped: s.individuals.length - list.length };
}

/** Edits by anyone after the import that touch imported records (they must be confirmed before a rollback). */
/**
 * #81 (owner, 2026-11-18): what was done to the batch's people after the import, by anyone: links added or changed
 * (not written by the import), changes and proposals about them (facts, mother, removal, merges), and the app's own
 * data about them (posts, memories, events, biographies, requests, games, notes). Any of these makes a whole-batch undo
 * unsafe: it would delete or change them. The undo is then refused, even when confirmed; each change is undone on its
 * own instead.
 */
export async function laterEdits(c: Pool | PoolClient, id: string, cs: string): Promise<{ links: number; changes: number; data: number; total: number }> {
  // The people the undo would delete: those whose every record came from this batch (a person merged into someone
  // already in the tree keeps that person, so what was done to him is not lost).
  const persons = `select distinct pr.person_id from person_record pr where pr.import_batch_id = $1
                     and not exists (select 1 from person_record o where o.person_id = pr.person_id and o.import_batch_id is distinct from $1)`;
  const links = (await c.query<{ n: number }>(
    `select count(*)::int as n from relation r
      where (r.from_record in (select id from person_record where import_batch_id = $1) or r.to_record in (select id from person_record where import_batch_id = $1))
        and r.change_set_id is distinct from $2`, [id, cs])).rows[0]!.n;
  const changes = (await c.query<{ n: number }>(
    `select count(*)::int as n from change_set x
      where x.id is distinct from $2 and x.kind not in ('gedcom_import', 'founding_import', 'gedcom_rollback') and (x.payload_json->>'batch') is distinct from ($1::uuid)::text
        and (x.target_person_id in (${persons}) or (x.payload_json->>'node') in (select person_id::text from (${persons}) p)
             or (x.payload_json->>'person') in (select person_id::text from (${persons}) p))`, [id, cs])).rows[0]!.n;
  const refs: [string, string][] = [['post', 'about_person_id'], ['memory_entry', 'person_id'], ['family_event', 'person_id'], ['help_request', 'subject_person_id'],
    ['fund_nomination', 'nominee_person_id'], ['private_note', 'person_id'], ['relative_declaration', 'person_id'], ['knowledge_page', 'person_id'], ['person_photo', 'person_id']];
  let data = 0;
  for (const [t, col] of refs) data += (await c.query<{ n: number }>(`select count(*)::int as n from ${t} where ${col} in (${persons})`, [id])).rows[0]!.n;
  return { links, changes, data, total: links + changes + data };
}
/** Links added by others to the batch's people (kept for callers that count only these). */
export async function dependents(c: Pool | PoolClient, id: string, cs: string): Promise<number> {
  return (await laterEdits(c, id, cs)).links;
}

/**
 * Undo a whole committed batch (§3.7) inside the caller's transaction (the batch row locked by the caller). Refused when a
 * member has claimed a person the batch created, and (#81) whenever anything was done to its people afterwards: the
 * undo would delete or change it, and confirming does not change that (the last argument is kept for callers).
 */
export async function undoBatch(c: PoolClient, b: { id: string; changeSet: string }, accountId: string, _confirm = false): Promise<void> {
  const { id, changeSet: cs } = b;
  const later = await laterEdits(c, id, cs);
  const dep = later.links;
  const claimed = await c.query(`select 1 from person where account_id is not null and id in (${CREATED_BY_BATCH})`, [id]);
  if (claimed.rowCount) throw Object.assign(new Error('claimed_by_member'), { code409: 'claimed_by_member' });
  if (later.total > 0) throw Object.assign(new Error('dependent_edits'), { code409: 'dependent_edits', count: later.total, detail: later });
  const recs = (await c.query<{ id: string; person_id: string }>('select id, person_id from person_record where import_batch_id = $1', [id])).rows;
  const recIds = recs.map(r => r.id);
  // Undo identity links first: each record goes back to the person it was created with.
  const links = await c.query<{ id: string; record_id: string; from_person_id: string; to_person_id: string; state: string }>(
    `select id, record_id, from_person_id, to_person_id, state from identity_link where record_id = any($1::uuid[]) and state in ('pending', 'applied')`, [recIds]);
  const touched = new Set<string>();
  for (const l of links.rows) {
    if (l.state === 'applied') { await c.query('update person_record set person_id = $2 where id = $1', [l.record_id, l.from_person_id]); touched.add(l.to_person_id); }
    await c.query(`update identity_link set state = 'reverted', reverted_at = now(), reverted_by = $2 where id = $1`, [l.id, accountId]);
  }
  await c.query(`update change_set set state = 'reverted' where id in (select change_set_id from identity_link where record_id = any($1::uuid[])) and state = 'pending'`, [recIds]);
  const relIds = (await c.query<{ id: string }>('select id from relation where from_record = any($1::uuid[]) or to_record = any($1::uuid[])', [recIds])).rows.map(r => r.id);
  // Persons that only existed through this batch's records.
  const persons = (await c.query<{ id: string }>(
    `select distinct pr.person_id as id from person_record pr where pr.import_batch_id = $1
       and not exists (select 1 from person_record o where o.person_id = pr.person_id and (o.import_batch_id is distinct from $1))`, [id])).rows.map(r => r.id);
  for (const p of (await c.query<{ a: string; b: string }>(
    `select fp.person_id as a, tp.person_id as b from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record where r.id = any($1::uuid[])`, [relIds])).rows) { touched.add(p.a); touched.add(p.b); }
  const comps = (await c.query<{ id: string }>('select distinct component_id as id from person where id = any($1::uuid[]) and component_id is not null', [persons])).rows.map(r => r.id);
  await c.query('delete from marriage_event where relation_id = any($1::uuid[])', [relIds]);
  await c.query('delete from nursing where relation_id = any($1::uuid[])', [relIds]);
  await c.query('delete from relation where id = any($1::uuid[])', [relIds]);
  await c.query('delete from identity_link where record_id = any($1::uuid[])', [recIds]);
  await c.query('delete from import_candidate where batch_id = $1', [id]);
  // Unused invitations to imported people (a used one means the person was claimed, refused above).
  await c.query('delete from invite where person_record_id = any($1::uuid[]) and used_at is null', [recIds]);
  await c.query('delete from person_record where import_batch_id = $1', [id]);
  await c.query('delete from membership where person_id = any($1::uuid[])', [persons]);
  await c.query('delete from person_name where person_id = any($1::uuid[])', [persons]);
  await c.query('delete from privacy_setting where person_id = any($1::uuid[])', [persons]);
  await c.query('update change_set set target_person_id = null where target_person_id = any($1::uuid[])', [persons]);
  await c.query('update import_batch set anchor_person_id = null where anchor_person_id = any($1::uuid[])', [persons]);
  await c.query('delete from person where id = any($1::uuid[])', [persons]);
  // Family graphs that no longer have anyone in them.
  await c.query('delete from kin_graph k where k.component_id = any($1::uuid[]) and not exists (select 1 from person p where p.component_id = k.component_id)', [comps]);
  await c.query(`update change_set set state = 'reverted' where id = $1`, [cs]);
  await c.query(`insert into change_set (author_account_id, kind, payload_json, reason, reverts_change_set_id) values ($1, 'gedcom_rollback', $2, 'تراجع عن استيراد', $3)`,
    [accountId, JSON.stringify({ batch: id, dependentEditsRemoved: dep }), cs]);
  await c.query(`update import_batch set state = 'rolled_back', rolled_back_at = now(), purge_after = now() + make_interval(days => $2) where id = $1`, [id, PURGE_DAYS]);
  const left = [...touched].filter(p => !persons.includes(p));
  if (left.length) await refreshComponents(c, left);
}

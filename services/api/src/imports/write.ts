import { markExecuted } from '../changes/executed';
import type { Pool, PoolClient } from 'pg';
import { familyKey, normalizeName } from '@qurba/arabic';
import type { Analysis, GDate, Individual } from '@qurba/gedcom';
import { assignNewComponents, refreshComponents } from '../kinship/graph';
import { familiesOf, type FamilyOf } from './choices';

// The parts of an import shared by a member's branch import and the operator's founding import: writing the file's
// people and links in the caller's transaction, and undoing a whole batch.

export const PURGE_DAYS = 30;
/** GAP-R6: an uncommitted draft is kept this many days from its last activity. */
export const DRAFT_DAYS = 14;

/**
 * Persons the batch created: the person each imported record was created with (before any identity link moved it).
 * A record linked at the commit to someone already in the tree created nobody (its copy is dropped, {@link dropLinkedCopies}).
 */
const CREATED_BY_BATCH = `select coalesce((select l.from_person_id from identity_link l where l.record_id = pr.id order by l.at limit 1), pr.person_id)
                            from person_record pr where pr.import_batch_id = $1
                             and not exists (select 1 from identity_link s where s.record_id = pr.id and s.from_person_id = s.to_person_id)`;

/**
 * F1-08: a record of the file linked at the commit to someone already in the tree is that person, not a new one. The
 * copy it was written with (now without any record) is removed, and the link keeps the person himself as its origin,
 * so the result counts it as linked and an undo has nothing of it to delete but the record.
 */
export async function dropLinkedCopies(c: PoolClient, batchId: string): Promise<number> {
  const g = (await c.query<{ id: string; ghost: string }>(
    `select l.id, l.from_person_id as ghost from identity_link l join person_record pr on pr.id = l.record_id
      where pr.import_batch_id = $1 and l.state = 'applied' and l.from_person_id <> l.to_person_id
        and not exists (select 1 from person_record o where o.person_id = l.from_person_id)`, [batchId])).rows;
  if (!g.length) return 0;
  const ghosts = [...new Set(g.map(x => x.ghost))];
  const comps = (await c.query<{ id: string }>('select distinct component_id as id from person where id = any($1::uuid[]) and component_id is not null', [ghosts])).rows.map(r => r.id);
  await c.query('update identity_link set from_person_id = to_person_id where id = any($1::uuid[])', [g.map(x => x.id)]);
  for (const t of ['membership', 'person_name', 'privacy_setting']) await c.query(`delete from ${t} where person_id = any($1::uuid[])`, [ghosts]);
  await c.query('delete from person where id = any($1::uuid[])', [ghosts]);
  await c.query('delete from kin_graph k where k.component_id = any($1::uuid[]) and not exists (select 1 from person p where p.component_id = k.component_id)', [comps]);
  return ghosts.length;
}

/**
 * GAP-R6: uncommitted drafts whose 14 days from the last activity have passed lose their parsed file and review
 * (state 'expired'). Only drafts: committed imports, their deferred items and their audit and rollback records stay.
 */
export async function expireDrafts(c: Pool | PoolClient): Promise<number> {
  const r = await c.query<{ id: string }>(
    `update import_batch set state = 'expired', staging = null
      where state = 'preview' and coalesce(draft_expires_at, created_at + make_interval(days => $1)) < now() returning id`, [DRAFT_DAYS]);
  if (r.rowCount) await c.query('delete from import_candidate where batch_id = any($1::uuid[])', [r.rows.map(x => x.id)]);
  return r.rowCount ?? 0;
}

/** Why a person the file brought stays after its undo (D-152), for the report. */
export type KeptReason = 'member' | 'father_of_member' | 'money_help_record' | 'father_of_named' | 'later_relation' | 'later_contribution';
export interface Undone { kept: number; editsRemoved: number; removed: number; keptPeople: { personId: string; reason: KeptReason }[] }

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
export async function writeTree(c: PoolClient, s: Analysis, o: { batchId: string; accountId: string; changeSet: string; component: string | null; familyGroupId?: string; familyGroupName?: string; families?: Map<string, FamilyOf>; now: Date }): Promise<Written> {
  // The family of each person (choices.ts): his own surname, or else the nearest father up his line who has one (owner's
  // review: people without a surname were left out of the family page). Owner's note of 2026-11-24: someone who married
  // into the family joins it only when the file gives the family's own name; a wife of another family is linked to it
  // later from her editor (D-171). With a family group (the admin's import of a new family, D-159), the file joins it.
  const famOf = o.families ?? familiesOf(s, o.familyGroupId ? { mode: 'family', group: { id: o.familyGroupId, name: o.familyGroupName ?? '' } } : {});
  // A family group of the same name, compared normalised («الدخيّل» = «الدخيل»), is reused only inside `component`.
  const existing = o.component ? (await c.query<{ id: string; name: string }>(
    `select g.id, g.name from kin_group g where g.kind = 'family' and g.merged_into is null and g.archived_at is null
        and exists (select 1 from membership m join person p on p.id = m.person_id where m.group_id = g.id and p.component_id = $1)
      order by g.id`, [o.component])).rows : [];
  const groups = new Map<string, string>();
  for (const f of famOf.values()) {
    if (!f || !('name' in f) || groups.has(f.name)) continue;
    const g = existing.find(e => familyKey(e.name) === familyKey(f.name)); // owner's note 21: «آل دخيل» = «الدخيل»
    groups.set(f.name, g?.id ?? (await c.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', $1) returning id`, [f.name])).rows[0]!.id);
  }
  const groupOf = (x: string) => { const f = famOf.get(x); return !f ? null : 'id' in f ? f.id : groups.get(f.name)!; };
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
    const withGroup = ch.filter(x => groupOf(x.xref));
    if (withGroup.length) await c.query(`insert into membership (person_id, group_id, basis) select unnest($1::uuid[]), unnest($2::uuid[]), 'lineage' on conflict do nothing`,
      [withGroup.map(x => pid.get(x.xref)), withGroup.map(x => groupOf(x.xref))]);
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

export interface RollbackAmbiguous {
  linkId: string;
  recordId: string;
  xref: string | null;
  toPersonId: string;
  name: string | null;
}

export interface RollbackPlan {
  removed: number;
  kept: number;
  keptPeople: { personId: string; reason: KeptReason }[];
  transfers: number;
  redundantRemoved: number;
  ambiguous: RollbackAmbiguous[];
  laterEdits: { links: number; changes: number; data: number; total: number };
  ownSet: Set<string>;
  protectedRecords: string[];
  protectionEvidence: object;
  why: Map<string, KeptReason>;
  ends: { rel: string; side: 'from' | 'to'; person: string; own0Id: string; isTwin: boolean }[];
}

/** Shared read-only planner for U-1 selective rollback preview and execution. */
export async function planUndoBatch(c: PoolClient, b: { id: string; changeSet: string }): Promise<RollbackPlan> {
  const { id, changeSet: cs } = b;
  if ((await c.query(`select 1 from person_record pr join archived_family_membership a on a.person_id = pr.person_id
                       where pr.import_batch_id = $1 limit 1`, [id])).rowCount) {
    throw Object.assign(new Error('family_archived'), { code409: 'family_archived' });
  }
  const later = await laterEdits(c, id, cs);
  const own = (await c.query<{ id: string; member: boolean }>(
    `select distinct p.id, p.account_id is not null as member from person p where p.id in (${CREATED_BY_BATCH})`, [id])).rows;
  const ownSet = new Set(own.map(r => r.id));
  const related = (await c.query<{ record: string; person: string; relation: string }>(
    `select pr.id as record, pr.person_id as person, r.id as relation
       from person_record pr join relation r on pr.id in (r.from_record, r.to_record)
      where pr.import_batch_id = $1 and r.change_set_id is distinct from $2
      order by pr.id, r.id`, [id, cs])).rows;
  const contributions = (await c.query<{ person: string; source: string; id: string }>(
    `select person, source, id::text from (
       select about_person_id as person, 'post' as source, id from post
       union all select author_person_id, 'post_author', id from post
       union all select person_id, 'memory', id from memory_entry
       union all select person_id, 'event', id from family_event
       union all select person_id, 'knowledge', id from knowledge_page
       union all select target_person_id, 'verification', id from verification_case
       union all select target_person_id, 'governance', id from gov_request
       union all select person_id, 'note', person_id from private_note
       union all select person_id, 'declaration', person_id from relative_declaration
       union all select person_id, 'photo', person_id from person_photo
       union all select target_person_id, 'change', id from change_set
         where id <> $2 and kind not in ('gedcom_import', 'founding_import', 'gedcom_rollback')
           and (payload_json->>'batch') is distinct from ($3::uuid)::text and state = 'applied'
     ) refs where person = any($1::uuid[]) order by source, id`, [[...ownSet], cs, id])).rows;
  const fathers = new Map<string, string[]>();
  for (const r of (await c.query<{ child: string; father: string }>(
    `select tp.person_id as child, fp.person_id as father from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
       join person f on f.id = fp.person_id where r.type = 'PARENT_OF' and r.status = 'confirmed' and not r.limited_family_link and f.gender = 'm' and tp.person_id = any($1::uuid[])`, [[...ownSet]])).rows) {
    (fathers.get(r.child) ?? fathers.set(r.child, []).get(r.child)!).push(r.father);
  }
  const held = (await c.query<{ person: string; source: string; id: string }>(
    `select person, source, id::text from (
       select subject_person_id as person, 'help' as source, id from help_request
       union all select nominee_person_id, 'nomination', id from fund_nomination
       union all select requester_person_id, 'need', id from need_request
       union all select requester_person_id, 'direct_help', id from direct_help
       union all select organizer_person_id, 'gathering', id from gathering
     ) refs where person = any($1::uuid[]) order by source, id`, [[...ownSet]])).rows;
  const why = new Map<string, KeptReason>();
  const members = own.filter(r => r.member).map(r => r.id), named = held.map(row => row.person);
  for (const p of members) why.set(p, 'member');
  for (const p of named) if (!why.has(p)) why.set(p, 'money_help_record');
  const up = (starts: string[], reason: KeptReason) => {
    const seen = new Set<string>(); const q = [...starts];
    while (q.length) { const p = q.pop()!; if (seen.has(p)) continue; seen.add(p); for (const f of fathers.get(p) ?? []) if (ownSet.has(f)) { if (!why.has(f)) why.set(f, reason); q.push(f); } }
  };
  up(members, 'father_of_member'); up(named, 'father_of_named');
  for (const row of related) if (ownSet.has(row.person) && !why.has(row.person)) why.set(row.person, 'later_relation');
  for (const row of contributions) if (!why.has(row.person)) why.set(row.person, 'later_contribution');
  const keep = new Set(why.keys());
  const protectedRecords = new Set(related.map(row => row.record));
  const reviewTransfers: RollbackAmbiguous[] = [];

  const ends: RollbackPlan['ends'] = [];
  if (keep.size) {
    const rawEnds = (await c.query<{ rel: string; side: 'from' | 'to'; person: string; record: string; xref: string | null }>(
      `select r.id as rel, br.id as record, br.legacy_id as xref, case when br.id = r.from_record then 'from' else 'to' end as side, br.person_id as person
         from relation r
         join person_record kr on kr.id in (r.from_record, r.to_record)
         join person_record br on br.id in (r.from_record, r.to_record) and br.id <> kr.id
        where kr.import_batch_id = $1 and kr.person_id = any($2::uuid[])
          and br.import_batch_id = $1 and not (br.person_id = any($3::uuid[]))
          and not (br.id = any($4::uuid[])) and r.change_set_id = $5
          and r.status = 'confirmed' and not r.limited_family_link
          and r.type = 'PARENT_OF'
          and exists (select from identity_link l where l.record_id = br.id and l.to_person_id = br.person_id and l.state = 'applied')
          and exists (select from membership m join change_set cs on cs.family_id = m.group_id
                        where cs.id = $5 and m.person_id = br.person_id and m.basis = 'lineage' and m.status = 'active')
        order by r.id, side`,
      [id, [...keep], [...ownSet], [...protectedRecords], cs],
    )).rows;
    for (const e of rawEnds) {
      const originals = (await c.query<{ id: string }>(
        `select id from person_record where person_id = $1 and import_batch_id is distinct from $2
          order by id limit 2`,
        [e.person, id],
      )).rows;

      // Do not transfer onto an endpoint still flagged with a pending ambiguous identity link.
      const pendingEndpoint = await c.query(
        `select 1 from identity_link l join person_record pr on pr.id = l.record_id
          where pr.import_batch_id = $1 and pr.person_id = $2 and l.state = 'pending' limit 1`,
        [id, e.person],
      );
      if (originals.length !== 1 || pendingEndpoint.rowCount) {
        protectedRecords.add(e.record);
        reviewTransfers.push({ linkId: e.rel, recordId: e.record, xref: e.xref, toPersonId: e.person, name: null });
        continue;
      }
      const own0 = originals[0]!;
      const [mine, other] = e.side === 'from' ? ['from_record', 'to_record'] : ['to_record', 'from_record'];
      const twin = await c.query(
        `select 1 from relation r join relation x on x.type = r.type and x.id <> r.id and x.${other} = r.${other}
             and x.status = r.status and x.limited_family_link = r.limited_family_link
           join person_record xr on xr.id = x.${mine}
          where r.id = $1 and xr.person_id = $2 and (xr.import_batch_id is distinct from $3) limit 1`,
        [e.rel, e.person, id],
      );
      ends.push({ ...e, own0Id: own0.id, isTwin: !!twin.rowCount });
    }
  }

  const pendingLinks = (await c.query<{ link_id: string; record_id: string; xref: string | null; to_person_id: string; name: string | null }>(
    `select l.id as link_id, l.record_id, pr.legacy_id as xref, l.to_person_id, null::text as name
       from identity_link l
       join person_record pr on pr.id = l.record_id
      where pr.import_batch_id = $1 and l.state = 'pending'
      order by l.at, l.id`,
    [id],
  )).rows;

  const removableCount = (await c.query<{ n: number }>(
    `select count(distinct pr.person_id)::int as n from person_record pr
      where pr.import_batch_id = $1
        and not (pr.person_id = any($2::uuid[]))
        and not exists (select 1 from person_record o where o.person_id = pr.person_id and o.import_batch_id is distinct from $1)`,
    [id, [...keep]],
  )).rows[0]!.n;

  const transfers = ends.filter(e => !e.isTwin).length;
  const redundantRemoved = ends.filter(e => e.isTwin).length;
  return {
    removed: removableCount,
    kept: keep.size,
    keptPeople: [...why].map(([personId, reason]) => ({ personId, reason })),
    transfers,
    redundantRemoved,
    ambiguous: [...reviewTransfers, ...pendingLinks.map(l => ({
      linkId: l.link_id, recordId: l.record_id, xref: l.xref, toPersonId: l.to_person_id, name: l.name,
    }))],
    laterEdits: later,
    ownSet,
    protectedRecords: [...protectedRecords].sort(),
    protectionEvidence: { held, contributions, related },
    why,
    ends,
  };
}

/**
 * Undo a whole committed batch (§3.7) inside the caller's transaction (the batch row locked by the caller).
 * D-152 / U-1: safe selective rollback guided by planUndoBatch.
 */
export async function undoBatch(c: PoolClient, b: { id: string; changeSet: string }, accountId: string, confirm = false, prepared?: RollbackPlan): Promise<Undone> {
  const { id, changeSet: cs } = b;
  const plan = prepared ?? await planUndoBatch(c, b);
  const later = plan.laterEdits;
  const dep = later.total;
  const why = plan.why;
  const keep = new Set(why.keys());
  if ((keep.size || dep) && !confirm) throw Object.assign(new Error('confirm_needed'), { code409: 'confirm_needed', count: dep, detail: { ...later, kept: keep.size } });
  if (keep.size || plan.protectedRecords.length) {
    await c.query(`update person_record set import_batch_id = null where import_batch_id = $1
      and (person_id = any($2::uuid[]) or id = any($3::uuid[]))`, [id, [...keep], plan.protectedRecords]);
  }
  if (plan.ends.length) {
    for (const e of plan.ends) {
      if (e.isTwin) continue;
      const mine = e.side === 'from' ? 'from_record' : 'to_record';
      await c.query(`update relation set ${mine} = $2 where id = $1`, [e.rel, e.own0Id]);
    }
  }
  const importFamily = (await c.query<{ family_id: string | null }>('select family_id from change_set where id = $1', [cs])).rows[0]?.family_id ?? null;
  if (plan.ambiguous.length > 0) {
    await c.query(
      `insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, $2, $3, $4)`,
      [accountId, 'import.rollback_ambiguous_referred', `import_batch:${id}`, JSON.stringify({ batchId: id, ambiguous: plan.ambiguous })],
    );
  }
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
  // D-152: what was written about the people who go, after the import (confirmed above): memories, events, biography,
  // notes, declarations, verification cases, group links; posts about them stay, without the link to them.
  await c.query('update post set about_person_id = null where about_person_id = any($1::uuid[])', [persons]);
  await c.query('delete from memory_entry where person_id = any($1::uuid[])', [persons]);
  await c.query('delete from family_event_version where event_id in (select id from family_event where person_id = any($1::uuid[]))', [persons]);
  await c.query('delete from family_event where person_id = any($1::uuid[])', [persons]);
  const pages = `select id from knowledge_page where person_id = any($1::uuid[])`;
  await c.query(`update knowledge_page set current_revision_id = null where id in (${pages})`, [persons]);
  await c.query(`update revision set reverts_revision_id = null where page_id in (${pages})`, [persons]);
  await c.query(`delete from revision where page_id in (${pages})`, [persons]);
  await c.query('delete from knowledge_page where person_id = any($1::uuid[])', [persons]);
  for (const [t, col] of [['private_note', 'person_id'], ['relative_declaration', 'person_id'], ['verification_case', 'target_person_id'], ['chat_link', 'head_person_id']] as const) {
    await c.query(`delete from ${t} where ${col} = any($1::uuid[])`, [persons]);
  }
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
  const rb = await c.query<{ id: string }>(`insert into change_set (author_account_id, kind, payload_json, reason, reverts_change_set_id) values ($1, 'gedcom_rollback', $2, 'تراجع عن استيراد', $3) returning id`,
    [accountId, JSON.stringify({ batch: id, dependentEditsRemoved: dep, keptMembersAndFathers: keep.size }), cs]);
  // The rollback is one event too, in the family the import was recorded in (null when that was not known).
  await markExecuted(c, rb.rows[0]!.id, { family: importFamily });
  await c.query(`update import_batch set state = 'rolled_back', rolled_back_at = now(), purge_after = now() + make_interval(days => $2) where id = $1`, [id, PURGE_DAYS]);
  const removed = new Set(persons);
  const left = [...new Set([...touched, ...keep])].filter(p => !removed.has(p));
  if (left.length) await refreshComponents(c, left);
  return { kept: keep.size, editsRemoved: dep, removed: plan.removed, keptPeople: [...why].map(([personId, reason]) => ({ personId, reason })) };
}

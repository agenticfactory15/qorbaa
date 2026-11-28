import { markExecuted } from '../changes/executed';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ISSUE_TEXT, type Analysis } from '@qurba/gedcom';
import { InvitesService } from '../invites/invites.service';
import { appOrigin } from '../identity/mail';
import { inviteText } from '../persons/invite-send.service';
import { createFamilyGroup, defaultFamilySlug, familyInviteUrl, findOrCreateTribe, reserveFamilySlug } from '../join/family';
import { saveFamilyPrivacy, type FamilyPrivacy } from '../policy/family-privacy';
import { readTreeFile } from './table';
import { undoBatch, writeTree } from './write';
import { familiesOf, familyChoices, familyLabel, mainTree, marriedIn, mergeSame, nasabOf, searchFile, type FamilyChoice, type FilePerson } from './choices';
import { editsOf, withEdits, withoutSkipped } from './imports.service';

// Founding import (FR-016, GEDCOM-IMPORT.md §1, SOLUTION-ARCHITECTURE.md §5.10, D-090): the operator imports a family's
// whole tree as a NEW tree with no anchor. Run by a server operator or a stepped-up super admin, with the owner's
// approval. The same file is checked, then trial-imported (written and rolled back) with a reconciliation report, and
// committed only when the report matches the file 100 %. Rollback deletes by batch while nobody has claimed a person.

const OPERATOR = 'founding.operator_account';

export interface FoundingReport {
  file: { name: string | null; sha256: string; version: string | null; encoding: string; needsConfirmation: boolean; sample: string[] };
  counts: Analysis['counts'];
  issues: { code: string; text: string; count: number; examples: string[] }[];
  blocking: boolean;
  inFileDuplicates: number;
  notImported: Record<string, number>;
  /** Present after a trial or a commit. */
  reconciliation: Reconciliation | null;
  batchId: string | null;
  invitation?: { link: string; slug: string };
  state: 'checked' | 'trial' | 'committed' | 'refused';
  refused: string | null;
  ms: number;
  /** Seconds per step (read, write and family ids, reconcile). */
  phases: Record<string, number>;
}

export interface Reconciliation {
  expected: { persons: number; names: number; parentLinks: number; spouseLinks: number; divorces: number; skipped: number; linksToSkipped: number };
  written: { persons: number; names: number; parentLinks: number; spouseLinks: number; divorces: number };
  mismatches: string[];
  /** Separate family trees (components) in the file: usually 1; more means unconnected people or branches. */
  trees: number;
  ok: boolean;
}

function summarise(a: ReturnType<typeof readTreeFile>, sha: string, fileName: string | null): FoundingReport {
  const by = new Map<string, { count: number; examples: string[] }>();
  for (const i of a.issues) {
    const e = by.get(i.code) ?? { count: 0, examples: [] };
    e.count++;
    if (e.examples.length < 5 && i.xref) e.examples.push(i.xref);
    by.set(i.code, e);
  }
  return {
    file: { name: fileName, sha256: sha, version: a.version, encoding: a.encoding, needsConfirmation: a.needsConfirmation, sample: a.sample },
    counts: a.counts,
    issues: [...by].map(([code, e]) => ({ code, text: ISSUE_TEXT[code] ?? code, ...e })),
    blocking: a.blocking,
    inFileDuplicates: a.duplicates.length,
    notImported: a.notImported,
    reconciliation: null, batchId: null, state: 'checked', refused: null, ms: 0, phases: {},
  };
}

/** Step 1: read and analyse the file. Nothing touches the database. */
export function foundingCheck(bytes: Uint8Array, fileName: string | null): FoundingReport {
  const t0 = Date.now();
  const a = readTreeFile(bytes, fileName);
  const r = summarise(a, createHash('sha256').update(bytes).digest('hex'), fileName);
  r.ms = Date.now() - t0;
  return r;
}

/** The account that owns founding batches and issues founding invitations: one per server, with no person. */
async function operatorAccount(c: PoolClient): Promise<string> {
  const r = await c.query<{ ref: string }>(`select object_ref as ref from audit_log where action = $1 order by id limit 1`, [OPERATOR]);
  const id = r.rows[0]?.ref.replace('account:', '');
  if (id && (await c.query('select 1 from account where id = $1', [id])).rowCount) return id;
  const acc = (await c.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
  await c.query('insert into audit_log (actor_account_id, action, object_ref) values (null, $1, $2)', [OPERATOR, `account:${acc}`]);
  return acc;
}

/** Compares what was written for the batch with the file, link by link and name by name. */
async function reconcile(c: PoolClient, batchId: string, a: Analysis, ok: Set<string>): Promise<Reconciliation> {
  const byX = new Map(a.individuals.map(i => [i.xref, i]));
  const expParents = new Set(a.parentLinks.filter(l => ok.has(l.parent) && ok.has(l.child)).map(l => `${l.parent}>${l.child}`));
  const expSpouses = new Map<string, boolean>();
  for (const s of a.spouseLinks) if (ok.has(s.husb) && ok.has(s.wife)) expSpouses.set(`${s.husb}=${s.wife}`, (expSpouses.get(`${s.husb}=${s.wife}`) ?? false) || s.divorced);
  const linksToSkipped = a.parentLinks.filter(l => !ok.has(l.parent) || !ok.has(l.child)).length + a.spouseLinks.filter(s => !ok.has(s.husb) || !ok.has(s.wife)).length;

  const people = (await c.query<{ x: string; given: string; family: string | null; gender: string }>(
    `select pr.legacy_id as x, pn.given, pn.family, p.gender from person_record pr join person p on p.id = pr.person_id
       left join person_name pn on pn.person_id = p.id where pr.import_batch_id = $1`, [batchId])).rows;
  const rels = (await c.query<{ type: string; f: string; t: string; div: boolean }>(
    `select r.type, fr.legacy_id as f, tr.legacy_id as t,
            exists (select 1 from marriage_event m where m.relation_id = r.id and m.end_reason = 'divorce') as div
       from relation r join person_record fr on fr.id = r.from_record join person_record tr on tr.id = r.to_record
      where fr.import_batch_id = $1 and tr.import_batch_id = $1`, [batchId])).rows;
  const trees = (await c.query<{ n: number }>(
    `select count(distinct p.component_id)::int as n from person_record pr join person p on p.id = pr.person_id where pr.import_batch_id = $1`, [batchId])).rows[0]!.n;

  const mismatches: string[] = [];
  const seen = new Set<string>();
  let names = 0;
  for (const p of people) {
    seen.add(p.x);
    const i = byX.get(p.x);
    if (!i || !ok.has(p.x)) { mismatches.push(`${p.x}: written but not expected`); continue; }
    if (p.given !== null) names++;
    if (p.given !== i.given || (p.family ?? null) !== (i.surname ?? null)) mismatches.push(`${p.x}: name differs`);
    if (p.gender !== i.sex) mismatches.push(`${p.x}: sex differs`);
  }
  for (const x of ok) if (!seen.has(x)) mismatches.push(`${x}: not written`);
  const gotParents = new Set<string>(), gotSpouses = new Map<string, boolean>();
  for (const r of rels) {
    if (r.type === 'PARENT_OF') gotParents.add(`${r.f}>${r.t}`);
    else if (r.type === 'SPOUSE_OF') gotSpouses.set(`${r.f}=${r.t}`, (gotSpouses.get(`${r.f}=${r.t}`) ?? false) || r.div);
  }
  for (const k of expParents) if (!gotParents.has(k)) mismatches.push(`parent link ${k}: not written`);
  for (const k of gotParents) if (!expParents.has(k)) mismatches.push(`parent link ${k}: not expected`);
  for (const [k, d] of expSpouses) if (!gotSpouses.has(k)) mismatches.push(`marriage ${k}: not written`); else if (gotSpouses.get(k) !== d) mismatches.push(`marriage ${k}: divorce differs`);
  for (const k of gotSpouses.keys()) if (!expSpouses.has(k)) mismatches.push(`marriage ${k}: not expected`);
  const parentRows = rels.filter(r => r.type === 'PARENT_OF').length;
  const spouseRows = rels.filter(r => r.type === 'SPOUSE_OF').length;
  // Duplicate links in the file (the same pair twice) are written once each; count rows as well as pairs.
  const expParentRows = a.parentLinks.filter(l => ok.has(l.parent) && ok.has(l.child)).length;
  const expSpouseRows = a.spouseLinks.filter(s => ok.has(s.husb) && ok.has(s.wife)).length;
  if (parentRows !== expParentRows) mismatches.push(`parent links: ${parentRows} written, ${expParentRows} in the file`);
  if (spouseRows !== expSpouseRows) mismatches.push(`marriages: ${spouseRows} written, ${expSpouseRows} in the file`);
  return {
    expected: { persons: ok.size, names: ok.size, parentLinks: expParentRows, spouseLinks: expSpouseRows, divorces: [...expSpouses.values()].filter(Boolean).length, skipped: a.individuals.length - ok.size, linksToSkipped },
    written: { persons: people.length, names, parentLinks: parentRows, spouseLinks: spouseRows, divorces: [...gotSpouses.values()].filter(Boolean).length },
    mismatches: mismatches.slice(0, 200), trees, ok: mismatches.length === 0,
  };
}

/**
 * Step 2 (`trial`) and step 3 (`commit`): writes the whole file in ONE transaction as ONE change set, reconciles it with the
 * file, then rolls back (trial, or any mismatch) or commits. A trial leaves nothing behind.
 */
export async function foundingImport(pool: Pool, bytes: Uint8Array | null, o: { fileName: string | null; mode: 'trial' | 'commit'; encodingConfirmed: boolean; now?: Date; tribe?: string | null; family?: { name: string; adminId: string; privacy?: FamilyPrivacy; inviteSlug?: string }; expectedHash?: string;
  /** The admin's staged file with his choices applied (owner's note of 2026-11-24): written instead of `bytes`. */
  staged?: { id: string; analysis: Staged; sha256: string; families?: Map<string, FamilyChoice>; spousesOwn?: boolean; audit?: { sameInFile: [string, string][]; left: string[] } }; }): Promise<FoundingReport> {
  const t0 = Date.now();
  const a = o.staged?.analysis ?? readTreeFile(bytes!, o.fileName, o.now);
  const sha = o.staged?.sha256 ?? createHash('sha256').update(bytes!).digest('hex');
  const report = summarise(a, sha, o.fileName);
  const refuse = (why: string) => { report.state = 'refused'; report.refused = why; report.ms = Date.now() - t0; return report; };
  if (o.expectedHash && sha !== o.expectedHash) return refuse('file_changed');
  if (o.family && !a.individuals.some(i => i.sex && i.given)) return refuse('empty_import');
  if (a.blocking) return refuse('blocking_issues');
  if (a.needsConfirmation && !o.encodingConfirmed) return refuse('encoding_unconfirmed');
  const c = await pool.connect();
  try {
    await c.query('begin');
    // One founding import at a time on the server; the same file is never committed twice.
    await c.query(`select pg_advisory_xact_lock(hashtext('founding_import'))`);
    const twice = await c.query<{ id: string }>(`select id from import_batch where kind = 'founding' and file_sha256 = $1 and state = 'committed'`, [sha]);
    if (twice.rowCount) { await c.query('rollback'); report.batchId = twice.rows[0]!.id; return refuse('already_imported'); }
    const operator = o.family?.adminId ?? await operatorAccount(c);
    const familyGroupId = o.family ? await createFamilyGroup(c, o.family.name, o.tribe ?? null, true) : undefined;
    const inviteSlug = familyGroupId && o.family && (o.family.inviteSlug || o.mode === 'commit')
      ? await reserveFamilySlug(c, familyGroupId, operator, o.family.inviteSlug ?? defaultFamilySlug(o.family.name, familyGroupId)) : undefined;
    // A staged file becomes the batch itself (its row is kept; a trial's changes to it roll back with the rest).
    const batchId = o.staged ? (await c.query<{ id: string }>(
      `update import_batch set encoding_confirmed = $2, counts_json = $3 where id = $1 and kind = 'founding' and state = 'preview' returning id`,
      [o.staged.id, a.needsConfirmation && o.encodingConfirmed, JSON.stringify(a.counts)])).rows[0]?.id : (await c.query<{ id: string }>(
      `insert into import_batch (kind, uploaded_by, component_id, file_sha256, file_name, gedcom_version, encoding, encoding_confirmed, counts_json)
       values ('founding', $1, null, $2, $3, $4, $5, $6, $7) returning id`,
      [operator, sha, o.fileName?.slice(0, 120) ?? null, a.version, a.encoding, a.needsConfirmation && o.encodingConfirmed, JSON.stringify(a.counts)])).rows[0]!.id;
    if (!batchId) { await c.query('rollback'); return refuse('not_in_preview'); }
    const cs = (await c.query<{ id: string }>(
      `insert into change_set (author_account_id, kind, payload_json, reason) values ($1, 'founding_import', $2, 'الاستيراد التأسيسي لشجرة العائلة') returning id`,
      [operator, JSON.stringify({ batch: batchId, file: o.fileName, ...(familyGroupId ? { familyGroupId } : {}), ...(o.staged?.audit ? { choices: o.staged.audit } : {}) })])).rows[0]!.id;
    report.phases.read = (Date.now() - t0) / 1000;
    let t = Date.now();
    // Owner's note of 2026-11-24: those who married in keep their own family, and the admin's answers per person win.
    const families = familyGroupId && o.family ? familiesOf(a, { mode: 'family', group: { id: familyGroupId, name: o.family.name }, spousesOwn: o.staged?.spousesOwn, choices: o.staged?.families }) : undefined;
    const w = await writeTree(c, a, { batchId, accountId: operator, changeSet: cs, component: null, familyGroupId, familyGroupName: o.family?.name, families, now: o.now ?? new Date() });
    report.phases.write = (Date.now() - t) / 1000;
    // D-102: the founded families belong to the tribe given on the command line (reused when saved, compared normalised).
    if (!familyGroupId && o.tribe?.trim()) {
      const name = o.tribe.replace(/\s+/g, ' ').trim().slice(0, 40);
      const tid = await findOrCreateTribe(c, name);
      await c.query(`update kin_group set parent_group_id = $2 where kind = 'family' and parent_group_id is null
                       and id in (select m.group_id from membership m join person_record pr on pr.person_id = m.person_id where pr.import_batch_id = $1)`, [batchId, tid]);
    }
    t = Date.now();
    // Fresh statistics for the rows this transaction wrote, so the reconciliation queries are planned for their real size.
    await c.query('analyze person, person_record, person_name, relation, marriage_event');
    const rec = await reconcile(c, batchId, a, w.ok);
    report.phases.reconcile = (Date.now() - t) / 1000;
    report.reconciliation = rec;
    report.batchId = batchId;
    if (o.mode === 'trial' || !rec.ok) {
      await c.query('rollback');
      report.state = rec.ok ? 'trial' : 'refused';
      report.refused = rec.ok ? null : 'reconciliation_failed';
      if (o.mode === 'trial') report.batchId = null;
    } else {
      await c.query(
        `update import_batch set state = 'committed', committed_at = now(), change_set_id = $2, counts_json = $3, staging = null where id = $1`,
        [batchId, cs, JSON.stringify({ ...a.counts, writtenPersons: w.persons, writtenRelations: w.parentRows + w.spouseRows, skipped: w.skipped, trees: rec.trees })]);
      // One summarised event, only when the batch founded exactly one family (otherwise the scope is not reliable).
      await markExecuted(c, cs, { family: familyGroupId ?? null });
      await c.query('insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, $2, $3, $4)',
        [operator, 'founding.import', `import_batch:${batchId}`, JSON.stringify({ sha256: sha, persons: w.persons, relations: w.parentRows + w.spouseRows })]);
      if (familyGroupId) {
        if (o.family?.privacy) await saveFamilyPrivacy(c, familyGroupId, o.family.privacy, operator);
        if (inviteSlug) report.invitation = { slug: inviteSlug, link: familyInviteUrl(inviteSlug) };
      }
      await c.query('commit');
      report.state = 'committed';
    }
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
  report.ms = Date.now() - t0;
  return report;
}

async function foundingBatch(c: Pool | PoolClient, batchId: string, lock = false) {
  if (!/^[0-9a-f-]{36}$/.test(batchId)) throw new Error('not_found');
  const b = (await c.query<{ id: string; uploaded_by: string; state: string; change_set_id: string | null }>(
    `select id, uploaded_by, state, change_set_id from import_batch where id = $1 and kind = 'founding' ${lock ? 'for update' : ''}`, [batchId])).rows[0];
  if (!b) throw new Error('not_found');
  return b;
}

/** Undo a founding import as a whole. Refused once anyone has claimed a person in it (then fix it inside the app). */
export async function foundingRollback(pool: Pool, batchId: string, confirm: boolean): Promise<{ state: string }> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const b = await foundingBatch(c, batchId, true);
    if (b.state !== 'committed') throw new Error('not_committed');
    await undoBatch(c, { id: b.id, changeSet: b.change_set_id! }, b.uploaded_by, confirm);
    const group = (await c.query<{ id: string | null }>("select payload_json->>'familyGroupId' as id from change_set where id = $1", [b.change_set_id])).rows[0]?.id;
    if (group) await c.query("delete from invite where group_id = $1 and kind = 'public' and component_id is null", [group]);
    await c.query('insert into audit_log (actor_account_id, action, object_ref) values ($1, $2, $3)', [b.uploaded_by, 'founding.rollback', `import_batch:${b.id}`]);
    await c.query('commit');
    return { state: 'rolled_back' };
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/**
 * The first personal invitation into a founded tree, for the person (by the file's xref) who will sign in first, usually
 * the family's founder or the owner. It is an ordinary personal invitation (father's name to open, single use, expires);
 * later members are invited by relatives inside the app.
 */
export async function foundingInvite(pool: Pool, batchId: string, xref: string): Promise<{ personId: string; name: string; link: string; text: string }> {
  const b = await foundingBatch(pool, batchId);
  if (b.state !== 'committed') throw new Error('not_committed');
  const p = (await pool.query<{ person_id: string; given: string; account_id: string | null; life_status: string }>(
    `select p.id as person_id, pn.given, p.account_id, p.life_status from person_record pr join person p on p.id = pr.person_id
       join person_name pn on pn.person_id = p.id where pr.import_batch_id = $1 and pr.legacy_id = $2`, [batchId, xref])).rows[0];
  if (!p) throw new Error('person_not_found');
  if (p.account_id) throw new Error('already_member');
  if (p.life_status === 'deceased') throw new Error('deceased');
  const father = await pool.query(
    `select 1 from relation r join person_record c on c.id = r.to_record join person_record f on f.id = r.from_record join person fp on fp.id = f.person_id
      where r.type = 'PARENT_OF' and c.person_id = $1 and fp.gender = 'm' and r.status = 'confirmed'`, [p.person_id]);
  if (!father.rowCount) throw new Error('no_father'); // the invitation is opened with the father's name
  const token = await new InvitesService(pool).createPersonal(b.uploaded_by, p.person_id, p.given);
  await pool.query('insert into audit_log (actor_account_id, action, object_ref) values ($1, $2, $3)', [b.uploaded_by, 'founding.invite', `person:${p.person_id}`]);
  const link = `${appOrigin()}/i/${token}`;
  return { personId: p.person_id, name: p.given, link, text: inviteText(p.given, 'إدارة قُربى', link) };
}

export async function foundingList(pool: Pool) {
  const r = await pool.query<{ id: string; state: string; file_name: string | null; created_at: Date; counts_json: Record<string, unknown>; members: number }>(
    `select b.id, b.state, b.file_name, b.created_at, b.counts_json,
            (select count(*)::int from person_record pr join person p on p.id = pr.person_id where pr.import_batch_id = b.id and p.account_id is not null) as members
       from import_batch b where b.kind = 'founding' and b.state not in ('preview', 'discarded') order by b.created_at`);
  return r.rows.map(x => ({ id: x.id, state: x.state, file: x.file_name, at: x.created_at.toISOString(), persons: Number(x.counts_json.writtenPersons ?? 0), relations: Number(x.counts_json.writtenRelations ?? 0), trees: Number(x.counts_json.trees ?? 0), members: x.members }));
}

// ---- The admin's import, step by step (owner's note of 2026-11-24) ---------------------------------------------------
// «اتاحة نفس الآليات كما تتيحها لاستيراد العضو»: the file is kept while the admin decides, as in a member's import
// (D-106, D-149): what will happen before the commit (the main tree, other trees, left out), «هو نفسه» for people the
// file lists twice, leaving people out or correcting them, each person's family, and a search in the file. Nothing is
// written before the trial and the commit, which keep their 100 % reconciliation.

type Staged = ReturnType<typeof readTreeFile>;
export interface FoundingChoice { skip?: unknown; sameInFile?: unknown; edits?: unknown; families?: unknown; spousesOwn?: unknown }
export interface FoundingStageView {
  id: string; fileName: string | null; sha256: string; version: string | null; encoding: string; needsConfirmation: boolean; sample: string[];
  counts: Analysis['counts']; issues: FoundingReport['issues']; blocking: boolean; notImported: Record<string, number>;
  inFileDuplicates: { a: { xref: string; name: string }; b: { xref: string; name: string } }[];
}
export interface FoundingPlan {
  /** The file's main tree: added to the new family. */
  newPeople: { xref: string; nasab: string; family: string | null; marriedIn: boolean }[];
  /** Smaller trees in the file, not connected to the main one: added apart in the same family (D-159) unless left out. */
  unconnected: { xref: string; nasab: string; family: string | null; marriedIn: boolean }[];
  /** No name or no sex in the file. */
  skipped: { xref: string; nasab: string }[];
  /** Left out by the admin. */
  left: { xref: string; nasab: string }[];
  /** «هو نفسه» answers applied, and the pairs still to decide. */
  sameInFile: [string, string][];
  ask: FoundingStageView['inFileDuplicates'];
  family: string;
}

class StageError extends Error { constructor(readonly code: 'not_found' | 'not_in_preview') { super(code); } }
export { StageError as FoundingStageError };

async function stagedRow(pool: Pool | PoolClient, adminId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new StageError('not_found');
  const b = (await pool.query<{ id: string; state: string; staging: Staged | null; file_sha256: string; file_name: string | null }>(
    `select id, state, staging, file_sha256, file_name from import_batch where id = $1 and kind = 'founding' and uploaded_by = $2`, [id, adminId])).rows[0];
  if (!b) throw new StageError('not_found');
  if (b.state !== 'preview' || !b.staging) throw new StageError('not_in_preview');
  return { ...b, staging: b.staging };
}

function stageView(id: string, a: Staged, sha: string, fileName: string | null): FoundingStageView {
  const r = summarise(a, sha, fileName);
  const nasab = nasabOf(a);
  return {
    id, fileName, sha256: sha, version: a.version, encoding: a.encoding, needsConfirmation: a.needsConfirmation, sample: a.sample,
    counts: a.counts, issues: r.issues, blocking: a.blocking, notImported: a.notImported,
    inFileDuplicates: a.duplicates.slice(0, 500).map(d => ({ a: { xref: d.a, name: nasab(d.a) }, b: { xref: d.b, name: nasab(d.b) } })),
  };
}

/** Keeps the file (one at a time per admin: an earlier one still open is cancelled). Nothing is written to the tree. */
export async function foundingStage(pool: Pool, adminId: string, bytes: Uint8Array, fileName: string | null): Promise<FoundingStageView> {
  const a = readTreeFile(bytes, fileName);
  const sha = createHash('sha256').update(bytes).digest('hex');
  await pool.query(`update import_batch set state = 'discarded', staging = null where kind = 'founding' and uploaded_by = $1 and state = 'preview'`, [adminId]);
  const id = (await pool.query<{ id: string }>(
    `insert into import_batch (kind, uploaded_by, component_id, file_sha256, file_name, gedcom_version, encoding, counts_json, staging, purge_after)
     values ('founding', $1, null, $2, $3, $4, $5, $6, $7, now() + interval '30 days') returning id`,
    [adminId, sha, fileName?.slice(0, 120) ?? null, a.version, a.encoding, JSON.stringify(a.counts), JSON.stringify(a)])).rows[0]!.id;
  return stageView(id, a, sha, fileName);
}

export async function foundingStaged(pool: Pool, adminId: string, id: string): Promise<FoundingStageView> {
  const b = await stagedRow(pool, adminId, id);
  return stageView(b.id, b.staging, b.file_sha256, b.file_name);
}

export async function foundingStageDiscard(pool: Pool, adminId: string, id: string): Promise<{ state: string }> {
  await stagedRow(pool, adminId, id);
  await pool.query(`update import_batch set state = 'discarded', staging = null where id = $1`, [id]);
  return { state: 'discarded' };
}

/** «ابحث عن شخص في الملف», the same search as a member's import. */
export async function foundingStagePeople(pool: Pool, adminId: string, id: string, q: unknown): Promise<FilePerson[]> {
  return searchFile((await stagedRow(pool, adminId, id)).staging, q);
}

/** The file with the admin's answers: «هو نفسه» in the file, people left out, and corrections to names and years. */
function applied(s0: Staged, body: FoundingChoice) {
  const { s: s1, merged } = mergeSame(s0, body.sameInFile);
  const byX = new Map(s1.individuals.map(i => [i.xref, i]));
  const skip = new Set((Array.isArray(body.skip) ? body.skip : []).filter((x): x is string => typeof x === 'string' && byX.has(x)));
  const kept = withoutSkipped(s1, skip);
  const s = withEdits(kept, editsOf(body.edits, new Map(kept.individuals.map(i => [i.xref, i]))));
  return { s, merged, skip, before: s1 };
}

/** D-106 for the admin: what the import will do, with each person's family. Pure: nothing is written. */
export async function foundingPlan(pool: Pool, adminId: string, id: string, body: FoundingChoice & { family?: unknown }): Promise<FoundingPlan> {
  const b = await stagedRow(pool, adminId, id);
  const family = typeof body.family === 'string' ? body.family.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
  const { s, merged, skip, before } = applied(b.staging, body);
  const nasab = nasabOf(before);
  const group = { id: 'new-family', name: family };
  const fams = familiesOf(s, { mode: 'family', group, spousesOwn: body.spousesOwn !== false, choices: familyChoices(body.families, new Set(s.individuals.map(i => i.xref))) });
  const married = marriedIn(s);
  const main = mainTree(s);
  const written = s.individuals.filter(i => i.sex && i.given);
  const row = (x: string) => ({ xref: x, nasab: nasab(x), family: familyLabel(fams.get(x), group), marriedIn: married.has(x) });
  const gone = new Set(merged.map(m => m[1]));
  return {
    newPeople: written.filter(i => main.has(i.xref)).slice(0, 5000).map(i => row(i.xref)),
    unconnected: written.filter(i => !main.has(i.xref)).slice(0, 5000).map(i => row(i.xref)),
    skipped: s.individuals.filter(i => !i.sex || !i.given).map(i => ({ xref: i.xref, nasab: nasab(i.xref) })),
    left: [...skip].map(x => ({ xref: x, nasab: nasab(x) })),
    sameInFile: merged,
    ask: before.duplicates.filter(d => !gone.has(d.a) && !gone.has(d.b) && !skip.has(d.a) && !skip.has(d.b)).slice(0, 500)
      .map(d => ({ a: { xref: d.a, name: nasab(d.a) }, b: { xref: d.b, name: nasab(d.b) } })),
    family,
  };
}

/** The trial and the commit of a staged file, with the admin's answers. */
export async function foundingStageImport(pool: Pool, adminId: string, id: string, body: FoundingChoice, o: Omit<Parameters<typeof foundingImport>[2], 'staged' | 'fileName'>): Promise<FoundingReport> {
  const b = await stagedRow(pool, adminId, id);
  const { s, merged, skip } = applied(b.staging, body);
  const known = new Set(s.individuals.map(i => i.xref));
  return foundingImport(pool, null, { ...o, fileName: b.file_name, expectedHash: undefined,
    staged: { id: b.id, analysis: s, sha256: b.file_sha256, families: familyChoices(body.families, known), spousesOwn: body.spousesOwn !== false, audit: { sameInFile: merged, left: [...skip] } } });
}

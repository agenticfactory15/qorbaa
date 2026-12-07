import { markExecuted } from '../changes/executed';
import { assertEditAllowed, importRole } from '../moderation/edit-restriction';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { normalizeName, sameName } from '@qurba/arabic';
import { GedcomRefused, ISSUE_TEXT, type Analysis, type Individual } from '@qurba/gedcom';
import { readTreeFile, TableRefused } from './table';
import { PG, tx } from '../db/db';
import { ChangesService } from '../changes/changes.service';
import { refreshComponents } from '../kinship/graph';
import { undoBatch, writeTree } from './write';
import { KinshipService } from '../kinship/kinship.service';
import { cleanName, lineageGroup, personOfAccount } from '../persons/persons';
import { connectedTo, familiesOf, familyChoices, familyLabel, marriedIn, mergeSame, nasabOf, searchFile, type FamilyOf, type FilePerson } from './choices';
import { RateLimiter } from '../identity/rate-limit';

// GEDCOM branch import by a verified member (FR-093, D-079, GEDCOM-IMPORT.md §1 and §3).
// Preview (nothing written to the tree) → choose the anchor and decide possible duplicates → commit in ONE transaction as
// ONE change set → undo as a whole. The anchor mapping and every «هو نفسه» are pending identity links (FR-026): the
// imported branch stays its own island, visible to nobody in the family, until they are confirmed.

export { PURGE_DAYS } from './write';
import { PURGE_DAYS } from './write';
export const IMPORTS_PER_DAY = { bucket: 'import:account', max: 10, windowMinutes: 24 * 60 }; // owner's review: 10 a day
type Staging = Analysis & { encoding: string; needsConfirmation: boolean; sample: string[] };
export type { FilePerson } from './choices';
/** D-106: what an import will do, from the anchor and the «هو نفسه» answers. */
export interface PlanView {
  /** People of the file already in the tree (the anchor, the «هو نفسه» answers and the people matched with them). */
  matched: number;
  newPeople: { xref: string; nasab: string; family?: string | null; marriedIn?: boolean }[];
  /** In the file but not connected to the anchor: they would be added apart, where nobody in the family sees them. */
  unconnected: { xref: string; nasab: string }[];
  /** Left out: no name or no sex in the file. */
  skipped: { xref: string; nasab: string }[];
  ask: Candidate[];
  /** Owner, 2026-11-17: linked without a question (four or more agreeing names, the only match on both sides). */
  auto: number;
  /** «لا تضفه»: left out of the import by his choice. */
  left: { xref: string; nasab: string }[];
  /** An earlier import of his still waits for its link to be confirmed: its people do not count as in the tree yet. */
  earlierPending: boolean;
  /** #154 §3: his «هو نفسه» answers that wait for another member's own confirmation after the import (D-214). */
  awaiting?: number;
  /** D-149: the file's top ancestor (on his own father line) and the tree's, offered as one person. */
  /** D-152: the file's root, and who it may be in the tree (the chosen person's father line); chosen by the member, optional. */
  root: { xref: string; fileNasab: string; personId: string | null; name: string | null; on: boolean; choices: { personId: string; name: string; agree: boolean }[] } | null;
  /** D-149: everyone found in the tree, with what the file would complete in the tree (only what the tree lacks). */
  matchedPeople: { xref: string; nasab: string; personId: string; name: string; fills: string[]; fill: boolean }[];
  /** Owner's note of 2026-11-24: the family each new person joins (null: none for now, linked later from his editor). */
  family: string | null;
  /** Possible duplicates inside the file the member said are one person («هو نفسه» in the file). */
  sameInFile: [string, string][];
}
/** D-149: what a member may correct in a new person of the file before he is added. */
export interface PersonEdit { given?: string; surname?: string; birthYear?: number | null; deceased?: boolean }
export interface Candidate { xref: string; personId: string; name: string; nasab: string; fileNasab: string; title: string | null; agree?: number }
/** Owner, 2026-11-17: four agreeing names (the person and three fathers, as far as both lines go) need no question. */
export const AUTO_AGREE = 4;
export interface PreviewView {
  id: string;
  state: string;
  fileName: string | null;
  version: string | null;
  encoding: string;
  needsConfirmation: boolean;
  encodingConfirmed: boolean;
  sample: string[];
  counts: Analysis['counts'];
  notImported: Record<string, number>;
  issues: { code: string; text: string; xref: string | null; detail?: string; name: string | null }[];
  blocking: boolean;
  inFileDuplicates: { a: { xref: string; name: string }; b: { xref: string; name: string } }[];
  candidates: Candidate[];
  people: { xref: string; name: string; family: string | null; father: string | null; sex: 'm' | 'f' | null; birthYear: number | null }[];
  anchorXref: string | null;
  anchorPersonId: string | null;
  /** The parsed file is still kept (it is deleted when the import is cancelled, and 30 days after it ends). */
  staged: boolean;
  result: { persons: number; relations: number; pendingLinks: number; skipped: number; matched: number; excluded?: number } | null;
}

const bad = (error: string) => new BadRequestException({ error });
/** The member's choices for one import: who he is in the file, «هو نفسه», «لا تضفه», and D-149's root, fill and edits. */
export interface ImportChoice { anchorXref?: unknown; anchorPersonId?: unknown; same?: unknown; skip?: unknown; rootPersonId?: unknown; fill?: unknown; edits?: unknown; families?: unknown; spousesOwn?: unknown; sameInFile?: unknown }

/** D-149: a new person's name and years as the member corrected them, before he is written. Checked like any name. */
export function withEdits<T extends Analysis>(s: T, edits: Map<string, PersonEdit>): T {
  if (!edits.size) return s;
  return { ...s, individuals: s.individuals.map(i => {
    const e = edits.get(i.xref);
    if (!e) return i;
    const out = { ...i };
    if (e.given !== undefined) out.given = e.given;
    if (e.surname !== undefined) out.surname = e.surname || null;
    if (e.birthYear !== undefined) out.birth = e.birthYear ? { calendar: e.birthYear < 1600 ? 'hijri_umq' : 'greg', year: e.birthYear, precision: 'year' } : null;
    if (e.deceased !== undefined) { out.deceased = e.deceased; if (!e.deceased) out.death = null; }
    return out;
  }) };
}
export function editsOf(v: unknown, byX: Map<string, Individual>): Map<string, PersonEdit> {
  const out = new Map<string, PersonEdit>();
  if (!v || typeof v !== 'object') return out;
  for (const [x, e0] of Object.entries(v as Record<string, unknown>).slice(0, 5000)) {
    if (!byX.has(x) || !e0 || typeof e0 !== 'object') continue;
    const e = e0 as Record<string, unknown>;
    const r: PersonEdit = {};
    if (e.given !== undefined || e.surname !== undefined) {
      const n = cleanName({ given: e.given ?? byX.get(x)!.given, family: e.surname ?? byX.get(x)!.surname ?? '' });
      if (!n) throw bad('name_invalid');
      r.given = n.given; r.surname = n.family;
    }
    if (e.birthYear !== undefined) {
      const y = e.birthYear === null || e.birthYear === '' ? null : Number(e.birthYear);
      if (y !== null && !(Number.isInteger(y) && y >= 1000 && y <= 2100)) throw bad('year_invalid');
      r.birthYear = y;
    }
    if (typeof e.deceased === 'boolean') r.deceased = e.deceased;
    out.set(x, r);
  }
  return out;
}

type Engine = NonNullable<Awaited<ReturnType<KinshipService['engineFor']>>>;

/**
 * Links implied by the anchor (owner's rules D-095 and «update what exists»): starting from the anchor pair, the file and
 * the tree are walked together — father, mother, children and spouses — and each file person is linked to the tree
 * person in the same place when the sex agrees, the given names agree, and only one tree person fits. Whoever is
 * linked this way is not added again, so re-importing an updated file adds only what is new. Where names differ, or
 * two tree people fit, the walk stops there and the file person stays new (and may be offered as «هو نفسه»).
 */
export function impliedLinks(s: Analysis, seeds: [string, string][], kin: Engine, names: Map<string, string>): { xref: string; personId: string; reason: string; seed: string }[] {
  const byX = new Map(s.individuals.map(i => [i.xref, i]));
  const fileParent = (x: string, sex: 'm' | 'f') => s.parentLinks.find(l => l.child === x && byX.get(l.parent)?.sex === sex)?.parent;
  const fileChildren = (x: string) => [...new Set(s.parentLinks.filter(l => l.parent === x).map(l => l.child))];
  const fileSpouses = (x: string) => [...new Set(s.spouseLinks.flatMap(l => (l.husb === x ? [l.wife] : l.wife === x ? [l.husb] : [])))];
  const same = (x: string, p: string) => !!byX.get(x)?.given && !!names.get(p) && sameName(byX.get(x)!.given!, names.get(p)!);
  const sexOk = (x: string, p: string) => (byX.get(x)?.sex === 'm') === kin.male(p);
  // D-106: the walk starts from the anchor and from each «هو نفسه», and a link found from one belongs to it (its seed).
  const linkedX = new Map<string, string>(seeds);
  const linkedP = new Set<string>(seeds.map(x => x[1]));
  const out: { xref: string; personId: string; reason: string; seed: string }[] = [];
  const queue: [string, string, string][] = seeds.map(([x, p]) => [x, p, x]);
  let seed = '';
  const add = (x: string, p: string, reason: string) => {
    if (linkedX.has(x) || linkedP.has(p)) return;
    linkedX.set(x, p); linkedP.add(p); out.push({ xref: x, personId: p, reason, seed }); queue.push([x, p, seed]);
  };
  /** The one tree person among `cands` matching file person x, or none when zero or several fit. */
  const one = (x: string, cands: string[]) => { const fit = cands.filter(p => !linkedP.has(p) && sexOk(x, p) && same(x, p)); return fit.length === 1 ? fit[0] : undefined; };
  while (queue.length && out.length < 100_000) {
    const [x, p, from] = queue.shift()!;
    seed = from;
    const who = names.get(p) ?? '';
    for (const sex of ['m', 'f'] as const) {
      const fx = fileParent(x, sex);
      const tp = kin.parents(p).find(q => kin.male(q) === (sex === 'm'));
      if (fx && tp && sexOk(fx, tp) && same(fx, tp)) add(fx, tp, `${sex === 'm' ? 'أبو' : 'أم'} ${who}`);
    }
    for (const c of fileChildren(x)) { const t = one(c, kin.children(p)); if (t) add(c, t, `${kin.male(t) ? 'ابن' : 'بنت'} ${who}`); }
    for (const w of fileSpouses(x)) { const t = one(w, kin.marriages(p).map(m => m.spouse)); if (t) add(w, t, `${kin.male(t) ? 'زوج' : 'زوجة'} ${who}`); }
  }
  return out;
}

/**
 * The walk of D-095 and D-106: from the anchor first; a «هو نفسه» the anchor's walk already settles is dropped (one
 * confirmation, never asked twice); the walk then goes on from the remaining «هو نفسه» answers.
 */
/** «لا تضفه»: the file without the people he chose to leave out, and without their links. */
export function withoutSkipped<T extends Analysis>(s: T, skip: Set<string>): T {
  if (!skip.size) return s;
  return { ...s, individuals: s.individuals.filter(i => !skip.has(i.xref)), parentLinks: s.parentLinks.filter(l => !skip.has(l.parent) && !skip.has(l.child)), spouseLinks: s.spouseLinks.filter(l => !skip.has(l.husb) && !skip.has(l.wife)) };
}

export function walk(s: Analysis, anchor: [string, string], same: { xref: string; personId: string }[], kin: Engine, names: Map<string, string>) {
  const first = impliedLinks(s, [anchor], kin, names);
  const x = new Set(first.map(l => l.xref)), p = new Set(first.map(l => l.personId));
  const keep = same.filter(y => !x.has(y.xref) && !p.has(y.personId));
  const seeds: [string, string][] = [anchor, ...keep.map(y => [y.xref, y.personId] as [string, string])];
  return { same: keep, seeds, implied: keep.length ? impliedLinks(s, seeds, kin, names) : first };
}

@Injectable()
export class ImportsService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(ChangesService) private readonly changes: ChangesService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const comp = await this.kinship.componentOf(p.personId);
    return { ...p, component: comp.component };
  }

  /** His own family (lineage group), which «من عائلتي» means in the preview. */
  private async ownFamily(c: Pool | PoolClient, personId: string): Promise<{ id: string; name: string } | null> {
    const id = await lineageGroup(c, personId);
    if (!id) return null;
    return (await c.query<{ id: string; name: string }>('select id, name from kin_group where id = $1', [id])).rows[0] ?? null;
  }

  /** The family each person joins: owner's note of 2026-11-24, with his answers. */
  private static families(s: Analysis, own: { id: string; name: string } | null, body: ImportChoice, anchor: string | null = null): Map<string, FamilyOf> {
    return familiesOf(s, { mode: 'member', group: own, anchor, spousesOwn: body.spousesOwn !== false, choices: familyChoices(body.families, new Set(s.individuals.map(i => i.xref))) });
  }

  private async batch(accountId: string, id: string, c: Pool | PoolClient = this.pool, lock = false) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    const r = await c.query<{ id: string; uploaded_by: string; state: string; staging: Staging | null; file_sha256: string; component_id: string | null; encoding: string; encoding_confirmed: boolean; anchor_xref: string | null; anchor_person_id: string | null; file_name: string | null; gedcom_version: string | null; counts_json: Record<string, unknown>; change_set_id: string | null }>(
      `select * from import_batch where id = $1 and kind = 'gedcom' ${lock ? 'for update' : ''}`, [id]);
    const b = r.rows[0];
    if (!b || b.uploaded_by !== accountId) throw new NotFoundException({ error: 'not_found' }); // only the uploader sees his batch
    return b;
  }

  /** Given names of everyone in the anchor's family (for the implied links). */
  private async givenNames(c: PoolClient, personId: string): Promise<Map<string, string>> {
    const r = await c.query<{ person_id: string; given: string }>(
      `select pn.person_id, pn.given from person_name pn join person p on p.id = pn.person_id where p.component_id = (select component_id from person where id = $1)`, [personId]);
    return new Map(r.rows.map(x => [x.person_id, x.given]));
  }

  /** Purges staging 30 days after commit or rollback (GEDCOM-IMPORT.md §4). Called on each upload; a worker can call it too. */
  async purgeExpired(): Promise<number> {
    const r = await this.pool.query(`update import_batch set staging = null where staging is not null and purge_after is not null and purge_after < now()`);
    return r.rowCount ?? 0;
  }

  /** Cheap checks before the upload is read. */
  async canUpload(accountId: string): Promise<void> {
    await this.me(accountId);
    const running = await this.pool.query(`select id from import_batch where uploaded_by = $1 and state = 'preview'`, [accountId]);
    if (running.rowCount) throw new ConflictException({ error: 'import_running', id: running.rows[0].id });
    await this.limits.check(IMPORTS_PER_DAY, accountId);
  }

  /** Upload → dry run. Nothing is written to the tree. */
  async preview(accountId: string, bytes: Uint8Array, fileName: string | null, androidSessionId?: string): Promise<PreviewView> {
    const me = await this.me(accountId);
    const running = await this.pool.query(`select id from import_batch where uploaded_by = $1 and state = 'preview'`, [accountId]);
    if (running.rowCount) throw new ConflictException({ error: 'import_running', id: running.rows[0].id });
    await this.limits.consume(IMPORTS_PER_DAY, accountId);
    if (!androidSessionId) await this.purgeExpired();
    let a: Staging;
    try {
      // #82 (D-144): a table from Excel is checked, then read as the same GEDCOM model; everything after is the same.
      a = readTreeFile(bytes, fileName);
    } catch (e) {
      await this.limits.refund(IMPORTS_PER_DAY, accountId); // a refused file does not use up the day's imports
      if (e instanceof GedcomRefused) throw new BadRequestException({ error: `gedcom_${e.code}`, message: e.message });
      if (e instanceof TableRefused) throw new BadRequestException({ error: e.code, message: e.message, problems: e.problems });
      throw e;
    }
    const sha = createHash('sha256').update(bytes).digest('hex');
    const insert = (c: Pool | PoolClient) => c.query<{ id: string }>(
      `insert into import_batch (kind, uploaded_by, component_id, file_sha256, file_name, gedcom_version, encoding, counts_json, staging)
       values ('gedcom', $1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [accountId, me.component, sha, fileName?.slice(0, 120) ?? null, a.version, a.encoding, JSON.stringify(a.counts), JSON.stringify(a)],
    );

    // Hold no locks during ingress/hash/parse. At the publication boundary, account → session
    // locking serializes the native preview insert with account deactivation and session revocation.
    const r = androidSessionId ? await tx(this.pool, async c => {
      const account = await c.query("select 1 from account where id = $1 and status = 'active' for update", [accountId]);
      if (!account.rowCount) throw new UnauthorizedException({ error: 'signed_out' });
      const session = await c.query(
        `select 1 from session where id = $1 and account_id = $2 and revoked_at is null
          and last_seen > clock_timestamp() - interval '90 days' for share`, [androidSessionId, accountId]);
      if (!session.rowCount) throw new UnauthorizedException({ error: 'signed_out' });
      const person = await c.query(
        'select 1 from person where id = $1 and account_id = $2 and component_id is not distinct from $3::uuid for share',
        [me.personId, accountId, me.component]);
      if (!person.rowCount) throw new ForbiddenException({ error: 'no_person' });
      const pending = await c.query("select id from import_batch where uploaded_by = $1 and state = 'preview'", [accountId]);
      if (pending.rowCount) throw new ConflictException({ error: 'import_running', id: pending.rows[0].id });
      return insert(c);
    }) : await insert(this.pool);
    await this.findCandidates(r.rows[0]!.id, me.personId, a);
    return this.view(accountId, r.rows[0]!.id);
  }

  /**
   * Possible duplicates against people already in the family: same normalised name and father's name. Only people the
   * uploader may see (his verified relatives, same component) are searched, so nothing hidden is revealed (G13, NFR-020).
   */
  private async findCandidates(batchId: string, mePerson: string, a: Analysis) {
    const kin = await this.kinship.engineFor(mePerson);
    if (!kin) return;
    const fileFather = new Map<string, string>();
    const byX = new Map(a.individuals.map(i => [i.xref, i]));
    for (const l of a.parentLinks) if (byX.get(l.parent)?.sex === 'm') fileFather.set(l.child, l.parent);
    const r = await this.pool.query<{ id: string; key: string }>(
      `select p.id, pn.search_key as key from person p join person_name pn on pn.person_id = p.id
        where p.component_id = (select component_id from person where id = $1)`, [mePerson]);
    const ids = new Map<string, string[]>();
    for (const x of r.rows) ids.set(x.key, [...(ids.get(x.key) ?? []), x.id]);
    const names = new Map(r.rows.map(x => [x.id, x.key]));
    const rows: [string, string, number][] = [];
    for (const i of a.individuals) {
      const f = fileFather.get(i.xref);
      if (!f || !i.given) continue;
      for (const pid of ids.get(normalizeName(i.given)) ?? []) {
        // D-097: the father's name must agree, and so must every name above it where both lines have one.
        let ok = true, depth = 0;
        for (let fx: string | undefined = f, tp = kin.parents(pid).find(x => kin.male(x)); fx && byX.get(fx); fx = fileFather.get(fx), tp = tp ? kin.parents(tp).find(x => kin.male(x)) : undefined, depth++) {
          if (!tp) { ok = depth > 0; break; } // the tree's line ends: compare no further (but the father is required)
          if (names.get(tp) !== normalizeName(byX.get(fx)!.given)) { ok = false; break; }
        }
        if (ok) rows.push([i.xref, pid, 1 + depth]);
      }
      if (rows.length > 500) break;
    }
    for (const [x, p, n] of rows) await this.pool.query('insert into import_candidate (batch_id, xref, person_id, agree) values ($1, $2, $3, $4) on conflict do nothing', [batchId, x, p, n]);
  }

  async view(accountId: string, id: string): Promise<PreviewView> {
    const b = await this.batch(accountId, id);
    const s = b.staging;
    const byX = new Map((s?.individuals ?? []).map(i => [i.xref, i]));
    const nameOf = (x: string | null) => (x && byX.get(x) ? [byX.get(x)!.given, byX.get(x)!.surname].filter(Boolean).join(' ') : null);
    const givenOf = (x: string | null | undefined) => (x && byX.get(x) ? byX.get(x)!.given : null);
    const fatherOf = new Map<string, string>();
    for (const l of s?.parentLinks ?? []) if (byX.get(l.parent)?.sex === 'm') fatherOf.set(l.child, l.parent);
    const fileNasab = s ? nasabOf(s) : (x: string) => x;
    const me = await personOfAccount(this.pool, accountId);
    const kin = me ? await this.kinship.engineFor(me.personId) : null;
    const cands = await this.pool.query<{ xref: string; person_id: string; given: string; decision: string; agree: number }>(
      `select c.xref, c.person_id, pn.given, c.decision, c.agree from import_candidate c join person_name pn on pn.person_id = c.person_id where c.batch_id = $1`, [id]);
    const candidates: Candidate[] = [];
    for (const c of cands.rows) {
      if (!kin || !me || !kin.connected(me.personId, c.person_id)) continue; // re-checked: never show someone he may not see
      // Both sides with their lineage up to six names, so «هو نفسه» can be decided (owner's report, D-097).
      const line: string[] = [];
      for (let f = kin.parents(c.person_id).find(x => kin.male(x)); f && line.length < 5; f = kin.parents(f).find(x => kin.male(x))) line.push(f);
      const gn = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [line])).rows.map(r => [r.person_id, r.given]));
      const bin = kin.male(c.person_id) ? ' بن ' : ' بنت ';
      const treeNasab = c.given + (line.length ? bin + line.map(x => gn.get(x) ?? '؟').join(' بن ') : '');
      candidates.push({ xref: c.xref, personId: c.person_id, name: c.given, nasab: treeNasab, fileNasab: fileNasab(c.xref), title: c.person_id === me.personId ? 'أنت' : kin.title(me.personId, c.person_id), agree: c.agree });
    }
    const result = b.state === 'committed' || b.state === 'rolled_back'
      ? { persons: Number(b.counts_json.writtenPersons ?? 0), relations: Number(b.counts_json.writtenRelations ?? 0), pendingLinks: Number(b.counts_json.pendingLinks ?? 0), skipped: Number(b.counts_json.skipped ?? 0), matched: Number(b.counts_json.impliedLinks ?? 0), excluded: Number(b.counts_json.excluded ?? 0) } : null;
    return {
      id: b.id, state: b.state, fileName: b.file_name, version: b.gedcom_version, encoding: b.encoding,
      needsConfirmation: !!s?.needsConfirmation, encodingConfirmed: b.encoding_confirmed, sample: s?.sample ?? [],
      counts: (s?.counts ?? b.counts_json) as Analysis['counts'], notImported: s?.notImported ?? {},
      issues: (s?.issues ?? []).slice(0, 500).map(i => ({ ...i, text: ISSUE_TEXT[i.code] ?? i.code, name: nameOf(i.xref) })),
      blocking: !!s?.blocking,
      // With the full lineage, so the uploader can see why they look alike (owner's report, D-097).
      inFileDuplicates: (s?.duplicates ?? []).map(d => ({ a: { xref: d.a, name: fileNasab(d.a) }, b: { xref: d.b, name: fileNasab(d.b) } })),
      candidates,
      people: (s?.individuals ?? []).slice(0, 2000).map(i => ({ xref: i.xref, name: i.given, family: i.surname, father: givenOf(fatherOf.get(i.xref)), sex: i.sex, birthYear: i.birth?.year ?? null })),
      anchorXref: b.anchor_xref, anchorPersonId: b.anchor_person_id, staged: !!s, result,
    };
  }

  /**
   * «من أنت في هذا الملف؟»: searches the WHOLE file (not only the first people) by his names in order (D-094). Each person
   * comes with his lineage up to the fifth father and how many others in the file share his three-part name, so two
   * people with the same name, father and grandfather are told apart before one is chosen as the anchor.
   */
  async people(accountId: string, id: string, q: unknown): Promise<FilePerson[]> {
    const b = await this.batch(accountId, id);
    const s = b.staging;
    if (!s) return [];
    const out = searchFile(s, q);
    if (b.state === 'committed' && out.length) {
      // Where each one ended up (owner's report: he could not tell whether someone was missing from the file or the import).
      const r = await this.pool.query<{ legacy_id: string; link: string | null; branch: boolean; anchor_link: string | null }>(
        `select pr.legacy_id,
                (select l.state from identity_link l where l.record_id = pr.id and l.state <> 'reverted' order by l.at desc limit 1) as link,
                p.component_id = (select ap.component_id from person_record ar join person ap on ap.id = ar.person_id where ar.import_batch_id = $1 and ar.legacy_id = $3) as branch,
                (select l.state from identity_link l join person_record ar on ar.id = l.record_id where ar.import_batch_id = $1 and ar.legacy_id = $3 order by l.at desc limit 1) as anchor_link
           from person_record pr join person p on p.id = pr.person_id
          where pr.import_batch_id = $1 and pr.legacy_id = any($2::text[])`, [id, out.map(x => x.xref), b.anchor_xref]);
      const at = new Map(r.rows.map(x => [x.legacy_id, x]));
      for (const x of out) {
        const w = at.get(x.xref);
        // D-152: a named person with a sex who was not written had no tie to the family in the file.
        const ind = b.staging?.individuals.find(i => i.xref === x.xref);
        x.status = !w ? (ind?.sex && ind.given ? 'excluded' : 'skipped') : w.link === 'applied' ? 'linked' : w.link === 'pending' ? 'pending'
          : w.branch || x.xref === b.anchor_xref ? (w.anchor_link === 'applied' ? 'added' : w.anchor_link === 'pending' ? 'pending' : 'apart') : 'apart';
      }
    }
    return out;
  }

  async confirmEncoding(accountId: string, id: string, ok: unknown): Promise<PreviewView> {
    const b = await this.batch(accountId, id);
    if (b.state !== 'preview') throw new ConflictException({ error: 'not_in_preview' });
    if (ok !== true) { await this.discard(accountId, id); throw new BadRequestException({ error: 'encoding_rejected' }); }
    await this.pool.query('update import_batch set encoding_confirmed = true where id = $1', [id]);
    return this.view(accountId, id);
  }

  async discard(accountId: string, id: string): Promise<{ state: string }> {
    const b = await this.batch(accountId, id);
    if (b.state !== 'preview') throw new ConflictException({ error: 'not_in_preview' });
    await this.pool.query(`update import_batch set state = 'discarded', staging = null where id = $1`, [id]);
    return { state: 'discarded' };
  }

  /**
   * Commit: one transaction, one change set. Persons and records (source gedcom, provenance = batch + xref), both parents'
   * PARENT_OF links (paternal and maternal), SPOUSE_OF with divorce events. Then pending identity links for the anchor and
   * for each «هو نفسه». Any error rolls everything back (G10).
   */
  /**
   * The anchor and the «هو نفسه» answers, checked: the anchor is in the file and a relative he may see; each «هو نفسه»
   * is one of the suggestions made for this batch, once per person in the file and once per person in the tree.
   */
  private resolve(s: Staging, kin: Engine | null, mePerson: string, allowed: Set<string>, body: ImportChoice, auto: { xref: string; personId: string }[] = [], forced: { xref: string; personId: string }[] = []) {
    const byX = new Map(s.individuals.map(i => [i.xref, i]));
    const anchorXref = typeof body.anchorXref === 'string' ? body.anchorXref : '';
    const anchorPerson = typeof body.anchorPersonId === 'string' ? body.anchorPersonId : '';
    if (!byX.has(anchorXref)) throw bad('anchor_required');
    if (!kin || !/^[0-9a-f-]{36}$/.test(anchorPerson) || !kin.connected(mePerson, anchorPerson)) throw bad('anchor_invalid');
    const takenX = new Set([anchorXref]), takenP = new Set([anchorPerson]);
    const same: { xref: string; personId: string; auto?: boolean }[] = [];
    const skip = new Set((Array.isArray(body.skip) ? body.skip : []).filter((x): x is string => typeof x === 'string' && x !== anchorXref && byX.has(x)));
    const isForced = (x: { xref: string; personId: string }) => forced.some(f => f.xref === x.xref && f.personId === x.personId);
    for (const x of [...forced.map(a => ({ ...a, auto: true })), ...(Array.isArray(body.same) ? body.same : []), ...auto.map(a => ({ ...a, auto: true }))]) {
      if (!x || typeof x.xref !== 'string' || typeof x.personId !== 'string' || (!allowed.has(`${x.xref}|${x.personId}`) && !isForced(x))) continue;
      if (skip.has(x.xref) || takenX.has(x.xref) || takenP.has(x.personId) || !byX.get(x.xref)?.sex || !byX.get(x.xref)?.given) continue;
      takenX.add(x.xref); takenP.add(x.personId); same.push({ xref: x.xref, personId: x.personId, ...(x.auto ? { auto: true } : {}) });
    }
    return { anchorXref, anchorPerson, same, kin, skip };
  }

  /**
   * D-152: the file's root (the fatherless man with the most descendants) and, if the member chooses one, the person he
   * is in the tree: one of the chosen person's fathers up the line. Optional; nothing is assumed when he does not choose.
   */
  private async rootPair(s: Analysis, kin: Engine, anchorXref: string, anchorPerson: string, chosen: unknown, nasab: (x: string) => string): Promise<PlanView['root']> {
    const byX = new Map(s.individuals.map(i => [i.xref, i]));
    const kids = new Map<string, string[]>();
    for (const l of s.parentLinks) kids.set(l.parent, [...(kids.get(l.parent) ?? []), l.child]);
    const hasFather = new Set(s.parentLinks.filter(l => byX.get(l.parent)?.sex === 'm').map(l => l.child));
    const size = (x: string) => { const seen = new Set<string>(); const st = [x]; while (st.length) for (const c of kids.get(st.pop()!) ?? []) if (!seen.has(c)) { seen.add(c); st.push(c); } return seen.size; };
    let fx = anchorXref, best = -1;
    for (const i of s.individuals) if (i.sex === 'm' && i.given && !hasFather.has(i.xref)) { const n = size(i.xref); if (n > best) { best = n; fx = i.xref; } }
    if (fx === anchorXref || !byX.get(fx)?.given) return null;
    const line: string[] = []; const seenP = new Set([anchorPerson]);
    for (let f = kin.parents(anchorPerson).find(q => kin.male(q)); f && !seenP.has(f); f = kin.parents(f).find(q => kin.male(q))) { seenP.add(f); line.push(f); }
    if (!line.length) return null;
    const names = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [line])).rows.map(r => [r.person_id, r.given]));
    const choices = line.reverse().map(p => ({ personId: p, name: names.get(p) ?? '', agree: sameName(byX.get(fx)!.given, names.get(p) ?? '') }));
    const pick = typeof chosen === 'string' ? choices.find(x => x.personId === chosen) : undefined;
    return { xref: fx, fileNasab: nasab(fx), personId: pick?.personId ?? null, name: pick?.name ?? null, on: !!pick, choices };
  }

  /** D-149: for each person found in the tree, what the file would complete there (never a member's own facts). */
  private async fillsOf(s: Analysis, matched: Map<string, string>): Promise<Map<string, { name: string; fills: string[] }>> {
    const byX = new Map(s.individuals.map(i => [i.xref, i]));
    const ids = [...new Set(matched.values())];
    const r = await this.pool.query<{ id: string; given: string; registered: boolean; birth_year: number | null; life_status: string; death_year: number | null }>(
      `select p.id, pn.given, p.account_id is not null as registered, p.birth_year, p.life_status, p.death_year from person p join person_name pn on pn.person_id = p.id where p.id = any($1::uuid[])`, [ids]);
    const t = new Map(r.rows.map(x => [x.id, x]));
    const out = new Map<string, { name: string; fills: string[] }>();
    for (const [x, pid] of matched) {
      const f = byX.get(x), p = t.get(pid);
      if (!f || !p) continue;
      const fills: string[] = [];
      if (!p.registered) {
        if (!p.birth_year && f.birth) fills.push('سنة الميلاد');
        const dies = p.life_status === 'unknown' && f.deceased;
        if (dies) fills.push('الوفاة');
        if ((p.life_status === 'deceased' || dies) && !p.death_year && f.death) fills.push('سنة الوفاة');
      }
      out.set(x, { name: p.given, fills });
    }
    return out;
  }
  private static fillChoice(v: unknown): (x: string) => boolean {
    if (v === 'all') return () => true;
    if (Array.isArray(v)) { const set = new Set(v.filter((x): x is string => typeof x === 'string')); return x => set.has(x); }
    return () => false;
  }

  /** Suggestions settled without asking: four or more agreeing names, and the only match on both sides. */
  private async autoSame(c: Pool | PoolClient, id: string): Promise<{ xref: string; personId: string }[]> {
    const r = await c.query<{ xref: string; person_id: string; agree: number }>('select xref, person_id, agree from import_candidate where batch_id = $1', [id]);
    const nx = new Map<string, number>(), np = new Map<string, number>();
    for (const x of r.rows) { nx.set(x.xref, (nx.get(x.xref) ?? 0) + 1); np.set(x.person_id, (np.get(x.person_id) ?? 0) + 1); }
    return r.rows.filter(x => x.agree >= AUTO_AGREE && nx.get(x.xref) === 1 && np.get(x.person_id) === 1).map(x => ({ xref: x.xref, personId: x.person_id }));
  }

  private async allowedSame(c: Pool | PoolClient, id: string) {
    return new Set((await c.query<{ xref: string; person_id: string }>('select xref, person_id from import_candidate where batch_id = $1', [id])).rows.map(r => `${r.xref}|${r.person_id}`));
  }

  /**
   * D-106: what the import will do, before it is done. From the anchor and the «هو نفسه» answers the file is walked
   * with the tree: who is already there (linked, not added again), who is new, who is in the file but not connected to
   * the anchor (added apart, invisible to the family), and who is left out (no name or no sex). Only the suggestions the
   * walk could not settle are asked.
   */
  async plan(accountId: string, id: string, body: ImportChoice): Promise<PlanView> {
    const me = await this.me(accountId);
    const b = await this.batch(accountId, id);
    if (b.state !== 'preview' || !b.staging) throw new ConflictException({ error: 'not_in_preview' });
    const { s, merged } = mergeSame(b.staging, body.sameInFile);
    const kin = await this.kinship.engineFor(me.personId);
    const auto = await this.autoSame(this.pool, id);
    const allowed = await this.allowedSame(this.pool, id);
    const first = this.resolve(s, kin, me.personId, allowed, body, auto);
    const root = await this.rootPair(s, first.kin!, first.anchorXref, first.anchorPerson, body.rootPersonId, nasabOf(s));
    // D-152: with the root chosen, only the full lineage up to it matches: no «same name» suggestions or answers.
    const r0 = root?.on ? this.resolve(s, kin, me.personId, allowed, { ...body, same: [] }, [], [{ xref: root.xref, personId: root.personId! }]) : first;
    const r = { ...r0, s: withoutSkipped(s, r0.skip) };
    const c = await this.pool.connect();
    let names: Map<string, string>;
    try { names = await this.givenNames(c, r.anchorPerson); } finally { c.release(); }
    const { seeds, implied, same: kept } = walk(r.s, [r.anchorXref, r.anchorPerson], r.same, r.kin!, names);
    const matched = new Map<string, string>([...seeds, ...implied.map(l => [l.xref, l.personId] as [string, string])]);
    const nasab = nasabOf(s);
    const written = s.individuals.filter(i => i.sex && i.given);
    const near = connectedTo(r.s, matched.keys());
    const takenP = new Set(matched.values());
    const view = await this.view(accountId, id);
    const earlier = await this.pool.query(
      `select 1 from import_batch b join change_set cs on cs.payload_json->>'batch' = b.id::text and cs.kind = 'identity_link' and cs.state = 'pending'
        where b.uploaded_by = $1 and b.state = 'committed' and b.id <> $2 limit 1`, [accountId, id]);
    const list = (xs: string[]) => xs.slice(0, 3000).map(x => ({ xref: x, nasab: nasab(x) }));
    const own = await this.ownFamily(this.pool, me.personId);
    const fams = ImportsService.families(r.s, own, body, r.anchorXref);
    const married = marriedIn(r.s);
    const fills = await this.fillsOf(s, matched);
    const fillOn = ImportsService.fillChoice(body.fill);
    return {
      root,
      matchedPeople: [...matched].slice(0, 3000).map(([x, pid]) => ({ xref: x, nasab: nasab(x), personId: pid, name: fills.get(x)?.name ?? '', fills: fills.get(x)?.fills ?? [], fill: fillOn(x) && !!fills.get(x)?.fills.length })),
      matched: matched.size,
      newPeople: list(written.filter(i => near.has(i.xref) && !matched.has(i.xref) && !r.skip.has(i.xref)).map(i => i.xref))
        .map(x => ({ ...x, family: familyLabel(fams.get(x.xref), own), marriedIn: married.has(x.xref) })),
      family: own?.name ?? null,
      sameInFile: merged,
      unconnected: list(written.filter(i => !near.has(i.xref) && !r.skip.has(i.xref)).map(i => i.xref)),
      skipped: list(s.individuals.filter(i => (!i.sex || !i.given) && !r.skip.has(i.xref)).map(i => i.xref)),
      // #154 §3: an unsettled record stays listed when deferred («أجّل»), so the choice can be changed.
      ask: root?.on ? [] : view.candidates.filter(x => !matched.has(x.xref) && !takenP.has(x.personId)),
      auto: kept.filter(x => (x as { auto?: boolean }).auto).length + implied.filter(l => auto.some(a => a.xref === l.seed)).length,
      left: [...r.skip].map(x => ({ xref: x, nasab: nasab(x) })),
      earlierPending: !!earlier.rowCount,
      awaiting: r.same.length ? (await this.pool.query<{ n: number }>(
        `select count(*)::int as n from person where id = any($1::uuid[]) and account_id is not null and account_id <> $2`,
        [r.same.map(x => x.personId), accountId])).rows[0]!.n : 0,
    };
  }

  /**
   * Commit: one transaction, one change set. Persons and records (source gedcom, provenance = batch + xref), both parents'
   * PARENT_OF links (paternal and maternal), SPOUSE_OF with divorce events. Then pending identity links for the anchor and
   * for each «هو نفسه», each carrying the links its walk found (D-095, D-106). Any error rolls everything back (G10).
   */
  async commit(accountId: string, id: string, body: ImportChoice): Promise<PreviewView> {
    const me = await this.me(accountId);
    const kin = await this.kinship.engineFor(me.personId);
    const now = new Date();
    await tx(this.pool, async c => {
      await assertEditAllowed(c, accountId, [{ personId: me.personId }], { bulk: true }); // ticket #147: no import into an affected family
      if (!(await importRole(c, accountId))) throw new ForbiddenException({ error: 'import_moderator_only' }); // #152: the moderator imports
      const b = await this.batch(accountId, id, c, true);
      if (b.state !== 'preview') throw new ConflictException({ error: 'not_in_preview' });
      const s0 = mergeSame(b.staging!, body.sameInFile).s;
      if (s0.blocking) throw new ConflictException({ error: 'blocking_issues' });
      if (s0.needsConfirmation && !b.encoding_confirmed) throw new ConflictException({ error: 'encoding_unconfirmed' });
      const twice = await c.query(`select 1 from import_batch where file_sha256 = $1 and component_id is not distinct from $2 and state = 'committed'`, [b.file_sha256, me.component]);
      if (twice.rowCount) throw new ConflictException({ error: 'already_imported' }); // G12
      const allowed = await this.allowedSame(c, id), autoL = await this.autoSame(c, id);
      const first = this.resolve(s0, kin, me.personId, allowed, body, autoL);
      const root = await this.rootPair(s0, first.kin!, first.anchorXref, first.anchorPerson, body.rootPersonId, nasabOf(s0));
      const { anchorXref, anchorPerson, same: asked, skip } = root?.on ? this.resolve(s0, kin, me.personId, allowed, { ...body, same: [] }, [], [{ xref: root.xref, personId: root.personId! }]) : first;
      const s1 = withoutSkipped(s0, skip);
      // Owner's rule (D-095): once a person is matched, his father, grandfathers, mother, children and wives are matched
      // with him where the names agree. These links ride on that person's change: confirmed or rejected with it, never asked.
      const { same, implied } = walk(s1, [anchorXref, anchorPerson], asked, kin!, await this.givenNames(c, anchorPerson));
      // D-149: corrections the member made to new people (never to someone found in the tree).
      const matchedX = new Set([anchorXref, ...same.map(x => x.xref), ...implied.map(l => l.xref)]);
      const edits = editsOf(body.edits, new Map(s1.individuals.map(i => [i.xref, i])));
      for (const x of matchedX) edits.delete(x);
      // D-152: nobody without a tie to the family in the file is imported.
      const near = connectedTo(s1, matchedX);
      const far = new Set(s1.individuals.filter(i => i.sex && i.given && !near.has(i.xref)).map(i => i.xref));
      const s = withEdits(far.size ? withoutSkipped(s1, far) : s1, edits);

      const cs = (await c.query<{ id: string }>(
        `insert into change_set (author_account_id, kind, payload_json, reason) values ($1, 'gedcom_import', $2, $3) returning id`,
        [accountId, JSON.stringify({ batch: id, file: b.file_name }), 'استيراد ملف GEDCOM'])).rows[0]!.id;

      const own = await this.ownFamily(c, me.personId);
      const w = await writeTree(c, s, { batchId: id, accountId, changeSet: cs, component: me.component, families: ImportsService.families(s, own, body, anchorXref), now });
      const { pid, rid } = w;
      if (!w.ok.has(anchorXref)) throw bad('anchor_invalid');
      // The branch is its own island until the anchor is confirmed (writeTree gave it its own family ids).
      const changeOf = new Map<string, string>();
      changeOf.set(anchorXref, await this.changes.proposeIdentityLink(c, { recordId: rid.get(anchorXref)!, fromPerson: pid.get(anchorXref)!, toPerson: anchorPerson, author: accountId, reason: 'ربط فرع مستورد بشخص في الشجرة', batchId: id }));
      for (const x of same) {
        // Owner, 2026-11-17: an automatic match rides on the anchor's change: confirmed with it, never asked apart.
        if ((x as { auto?: boolean }).auto) {
          await c.query('insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)',
            [rid.get(x.xref), pid.get(x.xref), x.personId, changeOf.get(anchorXref), accountId, 'تطابق الاسم وثلاثة آباء']);
          changeOf.set(x.xref, changeOf.get(anchorXref)!);
          await c.query(`update import_candidate set decision = 'same' where batch_id = $1 and xref = $2 and person_id = $3`, [id, x.xref, x.personId]);
          continue;
        }
        changeOf.set(x.xref, await this.changes.proposeIdentityLink(c, { recordId: rid.get(x.xref)!, fromPerson: pid.get(x.xref)!, toPerson: x.personId, author: accountId, reason: 'هو نفسه (استيراد)', batchId: id }));
        await c.query(`update import_candidate set decision = 'same' where batch_id = $1 and xref = $2 and person_id = $3`, [id, x.xref, x.personId]);
      }
      for (const l of implied) {
        if (!rid.has(l.xref)) continue;
        await c.query('insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)',
          [rid.get(l.xref), pid.get(l.xref), l.personId, changeOf.get(l.seed), accountId, l.reason]);
      }
      // D-149: complete the tree from the file where he chose it, applied with each link.
      const fillOn = ImportsService.fillChoice(body.fill);
      const fillR = [...matchedX].filter(fillOn).map(x => rid.get(x)).filter((x): x is string => !!x);
      if (fillR.length) await c.query('update identity_link set fill_facts = true where record_id = any($1::uuid[])', [fillR]);
      // Owner, 2026-11-26: the anchor is himself and he chose it, so the links that need only his confirmation apply now.
      let pending = 0;
      for (const ch of new Set(changeOf.values())) if (!(await this.changes.applyImportOwnLinks(c, ch, accountId))) pending++;
      const counts = { ...s.counts, writtenPersons: w.persons, writtenRelations: w.parentRows + w.spouseRows, pendingLinks: pending, impliedLinks: implied.length + same.length, skipped: w.skipped, excluded: far.size };
      await c.query(
        `update import_batch set state = 'committed', committed_at = now(), change_set_id = $2, anchor_xref = $3, anchor_person_id = $4,
                counts_json = $5, purge_after = now() + make_interval(days => $6) where id = $1`,
        [id, cs, anchorXref, anchorPerson, JSON.stringify(counts), PURGE_DAYS]);
      await markExecuted(c, cs, { person: anchorPerson }); // one summarised event for the batch, in the family it was attached to
      track(accountId, 'import_committed', { persons: w.persons, matched: implied.length + same.length });
    });
    return this.view(accountId, id);
  }

  /** Undo the whole batch (§3.7). #81: refused when anything was done to its people afterwards, even if confirmed. */
  async rollback(accountId: string, id: string, confirm: unknown): Promise<PreviewView> {
    await tx(this.pool, async c => {
      const b = await this.batch(accountId, id, c, true);
      if (b.state !== 'committed') throw new ConflictException({ error: 'not_committed' });
      const fam = (await c.query<{ family_id: string | null }>('select family_id from change_set where id = $1', [b.change_set_id])).rows[0]?.family_id;
      await assertEditAllowed(c, accountId, [{ personId: (await personOfAccount(c, accountId))?.personId, familyIds: fam ? [fam] : [] }], { bulk: true });
      try { await undoBatch(c, { id, changeSet: b.change_set_id! }, accountId, confirm === true); } catch (e) {
        const x = e as { code409?: string; count?: number; detail?: unknown };
        if (x.code409) throw new ConflictException({ error: x.code409, ...(x.count !== undefined ? { count: x.count } : {}), ...(x.detail ? { detail: x.detail } : {}) });
        throw e;
      }
    });
    return this.view(accountId, id);
  }

  async list(accountId: string) {
    const r = await this.pool.query<{ id: string; state: string; file_name: string | null; created_at: Date; counts_json: Record<string, unknown> }>(
      `select id, state, file_name, created_at, counts_json from import_batch where uploaded_by = $1 and kind = 'gedcom' and state <> 'discarded' order by created_at desc limit 20`, [accountId]);
    return r.rows.map(x => ({ id: x.id, state: x.state, fileName: x.file_name, createdAt: x.created_at, individuals: Number(x.counts_json.individuals ?? 0) }));
  }
}


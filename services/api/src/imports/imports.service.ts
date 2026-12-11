import { markExecuted } from '../changes/executed';
import { assertEditAllowed, importRole } from '../moderation/edit-restriction';
import { BadRequestException, ConflictException, ForbiddenException, GoneException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { normalizeName, sameName } from '@qurba/arabic';
import { GedcomRefused, ISSUE_TEXT, type Analysis, type Individual } from '@qurba/gedcom';
import { readTreeFile, TableRefused } from './table';
import { PG, readOnlyTx, tx } from '../db/db';
import { ChangesService } from '../changes/changes.service';
import { refreshComponents } from '../kinship/graph';
import { DRAFT_DAYS, dropLinkedCopies, expireDrafts, planUndoBatch, undoBatch, writeTree, type KeptReason, type RollbackPlan } from './write';
import { KinshipService } from '../kinship/kinship.service';
import { cleanName, lineageGroup, personOfAccount } from '../persons/persons';
import { connectedTo, familiesOf, familyChoices, familyLabel, fileMatcher, marriedIn, mergeSame, nasabOf, rowFieldsOf, searchFile, type FamilyOf, type FilePerson, type RowFields } from './choices';
import { RateLimiter } from '../identity/rate-limit';
import { allowed, PolicyService } from '../policy/policy.service';
import { hiddenFrom } from '../policy/presence';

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
  /** WP1 UI (F1-05): each with his names and years (name, father, grandfather, birth and death years); `family` is the
   *  family he joins (owner's note of 2026-11-24), as before. */
  newPeople: ({ xref: string; nasab: string; family?: string | null; marriedIn?: boolean } & Omit<RowFields, 'family'>)[];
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
  /** WP1: rows set aside by a «أجّل» decision (kept out of the commit, listed after it as the import's deferred items). */
  deferred: { xref: string; nasab: string }[];
  /** WP1 (D07): the true number of rows in each list (the lists above are complete, so `paged` is false for each). */
  totals: Record<PlanList, number>;
  paged: Record<PlanList, boolean>;
  /** D08: what the commit must send back. It covers the tree around the anchor, the batch's candidates, the stored
   *  decisions and the plan they give, so a change to any of them after the review refuses the commit. */
  planHash: string;
}
/**
 * WP1 (#234 D07, D08, F1-01…F1-04): every row of a draft is in exactly one list. The plan returns every list in full
 * (bounded only by the file's own limit, MAX_INDIVIDUALS, which refuses the file with an error); `totals` counts the
 * rows of each list and `paged` says when a list in a response is a page of it (then GET /imports/:id/rows pages it).
 */
export const PLAN_LISTS = ['newPeople', 'matchedPeople', 'unconnected', 'skipped', 'left', 'ask', 'deferred'] as const;
export type PlanList = (typeof PLAN_LISTS)[number];
/** The member's decisions on rows: add as new, skip («تخطَّ»), leave out («لا تضفه»), «هو نفسه» (one row only), defer. */
export const DECISION_ACTIONS = ['add', 'skip', 'leave_out', 'same', 'defer'] as const;
export type DecisionAction = (typeof DECISION_ACTIONS)[number];
export interface Decision { id: string; action: DecisionAction; xrefs: string[]; personId: string | null; count: number; dependents: number; createdAt: string;
  /** «أجّل»: the member's own reason (at most DEFER_REASON_MAX characters), shown with the deferred item. */
  reason: string | null }
/** The longest reason a member may give for deferring rows. */
export const DEFER_REASON_MAX = 200;
/** A row of a list, by names first; the file's xref is a separate, secondary field (F1-05). */
export interface ImportRow {
  xref: string; list: PlanList | null; decision: DecisionAction | null; reason: string | null;
  name: string; nasab: string; father: string | null; grandfather: string | null; family: string | null; sex: 'm' | 'f' | null; birthYear: number | null; deathYear: number | null;
  personId?: string; treeName?: string; candidates?: { personId: string; name: string; nasab: string; title: string | null }[];
}
/** Pages of the review rows (D07): explicit, with the true total. A page is at most ROWS_MAX rows. */
export const ROWS_MAX = 1000;
/** The view's own lists are pages of this size; their totals are in view.totals and the rest in GET /imports/:id/rows. */
export const VIEW_PEOPLE_PAGE = 2000, VIEW_ISSUES_PAGE = 500;
/** D-149: what a member may correct in a new person of the file before he is added. */
export interface PersonEdit { given?: string; surname?: string; birthYear?: number | null; deceased?: boolean }
/** The two sides of a «هو نفسه» question (WP1 UI, D-097): the person in the file and the person in the tree. */
export interface Side { name: string; father: string | null; birthYear: number | null; deathYear: number | null }
export interface Candidate { xref: string; personId: string; name: string; nasab: string; fileNasab: string; title: string | null; agree?: number;
  /** The tree person's name, father and years, only when the member may see them: null for a woman whose name is hidden
   *  from him (D-101, D-154) or a member blocked either way; a registered member's years follow his profile audience. */
  tree?: Side | null;
  /** In the plan: the file person's row (name, father, grandfather, family and years). */
  file?: Side & { grandfather: string | null; family: string | null } }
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
  result: { persons: number; relations: number; pendingLinks: number; skipped: number; matched: number; excluded?: number; created?: number; linked?: number; deferred?: number } | null;
  /** D07: true sizes of `people` and `issues`; `paged` says when the list here is only the first page of it. */
  totals: { people: number; issues: number };
  paged: { people: boolean; issues: boolean };
  /** WP1: the active decisions of a draft, oldest first. */
  decisions: Decision[];
  /** GAP-R6: when an uncommitted draft expires (14 days from its last activity); null once committed or ended. */
  draftExpiresAt: string | null;
  /** The rows left for later: decided «أجّل» in a draft; after the commit, the import's deferred items (kept after the purge). */
  deferred: { xref: string; name: string; nasab: string; reason: string; reasonCode: string }[];
  /** D-152/#224: after an undo, what went and what stayed, and why each person stayed. */
  rollback: { removed: number; kept: number; keptPeople: { personId: string; reason: KeptReason }[] } | null;
}

const bad = (error: string) => new BadRequestException({ error });
/** D-154: the name shown for a woman whose name is hidden from the viewer. */
const VEILED = 'كريمة';
/** Why a row was left for later (shown with the import's deferred items). */
const DEFER_TEXT = { deferred_by_choice: 'أجّلته لتقرر فيه لاحقًا', deferred_ambiguous: 'يحتمل أكثر من شخص في الشجرة، فأُجّل ليُراجع وحده' } as const;
/** The member's choices for one import: who he is in the file, «هو نفسه», «لا تضفه», and D-149's root, fill and edits. */
export interface ImportChoice { anchorXref?: unknown; anchorPersonId?: unknown; same?: unknown; skip?: unknown; rootPersonId?: unknown; fill?: unknown; edits?: unknown; families?: unknown; spousesOwn?: unknown; sameInFile?: unknown; planHash?: unknown; leaveNew?: unknown }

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
  for (const [x, e0] of Object.entries(v as Record<string, unknown>)) {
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
    @Inject(PolicyService) private readonly policy: PolicyService,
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
    const r = await c.query<{ id: string; uploaded_by: string; state: string; staging: Staging | null; file_sha256: string; component_id: string | null; encoding: string; encoding_confirmed: boolean; anchor_xref: string | null; anchor_person_id: string | null; file_name: string | null; gedcom_version: string | null; counts_json: Record<string, unknown>; change_set_id: string | null; draft_expires_at: Date | null }>(
      `select * from import_batch where id = $1 and kind = 'gedcom' ${lock ? 'for update' : ''}`, [id]);
    const b = r.rows[0];
    if (!b || b.uploaded_by !== accountId) throw new NotFoundException({ error: 'not_found' }); // only the uploader sees his batch
    return b;
  }

  /** Given names of everyone in the anchor's family (for the implied links). */
  private async givenNames(c: Pool | PoolClient, personId: string): Promise<Map<string, string>> {
    const r = await c.query<{ person_id: string; given: string }>(
      `select pn.person_id, pn.given from person_name pn join person p on p.id = pn.person_id where p.component_id = (select component_id from person where id = $1)`, [personId]);
    return new Map(r.rows.map(x => [x.person_id, x.given]));
  }

  /**
   * Purges staging 30 days after commit or rollback (GEDCOM-IMPORT.md §4), and (GAP-R6) drafts whose 14 days from the
   * last activity have passed. Deferred items, decisions and change sets are never touched. Called on each upload, by
   * POST /imports/purge-expired and by the maintenance job.
   */
  async purgeExpired(): Promise<number> {
    const r = await this.pool.query(`update import_batch set staging = null where staging is not null and purge_after is not null and purge_after < now()`);
    return (r.rowCount ?? 0) + await expireDrafts(this.pool);
  }

  /** POST /imports/purge-expired: only a member with a person in the tree (no_person otherwise); the purge itself is
   *  time-based and touches nobody's live draft. */
  async purgeExpiredFor(accountId: string): Promise<number> {
    await this.me(accountId);
    return this.purgeExpired();
  }

  /** Cheap checks before the upload is read. */
  async canUpload(accountId: string): Promise<void> {
    await this.me(accountId);
    await expireDrafts(this.pool); // an expired draft no longer counts as a running import
    const running = await this.pool.query(`select id from import_batch where uploaded_by = $1 and state = 'preview'`, [accountId]);
    if (running.rowCount) throw new ConflictException({ error: 'import_running', id: running.rows[0].id });
    await this.limits.check(IMPORTS_PER_DAY, accountId);
  }

  /** Upload → dry run. Nothing is written to the tree. */
  async preview(accountId: string, bytes: Uint8Array, fileName: string | null): Promise<PreviewView> {
    const me = await this.me(accountId);
    await expireDrafts(this.pool);
    const running = await this.pool.query(`select id from import_batch where uploaded_by = $1 and state = 'preview'`, [accountId]);
    if (running.rowCount) throw new ConflictException({ error: 'import_running', id: running.rows[0].id });
    await this.limits.consume(IMPORTS_PER_DAY, accountId);
    await this.purgeExpired();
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
    const r = await this.pool.query<{ id: string }>(
      `insert into import_batch (kind, uploaded_by, component_id, file_sha256, file_name, gedcom_version, encoding, counts_json, staging, draft_expires_at)
       values ('gedcom', $1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(days => $9)) returning id`,
      [accountId, me.component, sha, fileName?.slice(0, 120) ?? null, a.version, a.encoding, JSON.stringify(a.counts), JSON.stringify(a), DRAFT_DAYS],
    );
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
    }
    // One statement for all of them (a large file may suggest many).
    if (rows.length) await this.pool.query(`insert into import_candidate (batch_id, xref, person_id, agree) select $1, * from unnest($2::text[], $3::uuid[], $4::int[]) on conflict do nothing`,
      [batchId, rows.map(r => r[0]), rows.map(r => r[1]), rows.map(r => r[2])]);
  }

  /** The batch's candidates he may see, each with both lineages (D-097). Shared by the view and the plan. */
  private async candidatesOf(id: string, mePerson: string, kin: Engine, fileNasab: (x: string) => string): Promise<Candidate[]> {
    const cands = await this.pool.query<{ xref: string; person_id: string; given: string; decision: string; agree: number }>(
      `select c.xref, c.person_id, pn.given, c.decision, c.agree from import_candidate c join person_name pn on pn.person_id = c.person_id where c.batch_id = $1`, [id]);
    const candidates: Candidate[] = [];
    const { sides: tree, masked } = await this.treeSides(mePerson, kin, cands.rows.map(c => c.person_id).filter(p => kin.connected(mePerson, p)));
    for (const c of cands.rows) {
      if (!kin.connected(mePerson, c.person_id)) continue; // re-checked: never show someone he may not see
      // Both sides with their lineage up to six names, so «هو نفسه» can be decided (owner's report, D-097).
      const line: string[] = [];
      for (let f = kin.parents(c.person_id).find(x => kin.male(x)); f && line.length < 5; f = kin.parents(f).find(x => kin.male(x))) line.push(f);
      const gn = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [line])).rows.map(r => [r.person_id, r.given]));
      const bin = kin.male(c.person_id) ? ' بن ' : ' بنت ';
      // D-101/D-154: a woman whose name is hidden from him is «كريمة» here as in the tree (her fathers' names are lineage).
      const given = masked.has(c.person_id) ? VEILED : c.given;
      const treeNasab = given + (line.length ? bin + line.map(x => gn.get(x) ?? '؟').join(' بن ') : '');
      const t = tree.get(c.person_id);
      candidates.push({ xref: c.xref, personId: c.person_id, name: given, nasab: treeNasab, fileNasab: fileNasab(c.xref), title: c.person_id === mePerson ? 'أنت' : kin.title(mePerson, c.person_id), agree: c.agree,
        tree: t ? { ...t, father: line[0] ? gn.get(line[0]) ?? null : null } : null });
    }
    return candidates;
  }

  /**
   * WP1 UI (D-097): the tree side of a «هو نفسه» comparison, with the tree's own rules (NFR-020). A woman whose name is
   * hidden from him (D-101, D-154) gives nothing (and is «كريمة» in the candidate itself: `masked`). Everyone else shows
   * his name and father (lineage, D-046); the birth and death years follow the profile field of the policy (D-045,
   * D-050, D-147, D-160 family defaults), exactly as the privacy card shows them: an unregistered person, a private
   * profile and a block either way all give no years, and look the same (a block is never revealed, D-046).
   */
  private async treeSides(mePerson: string, kin: Engine, ids: string[]): Promise<{ sides: Map<string, Omit<Side, 'father'>>; masked: Set<string> }> {
    const sides = new Map<string, Omit<Side, 'father'>>();
    if (!ids.length) return { sides, masked: new Set() };
    const masked = await hiddenFrom(this.pool, kin, mePerson, ids);
    const r = await this.pool.query<{ id: string; given: string; birth_year: number | null; death_year: number | null }>(
      'select p.id, pn.given, p.birth_year, p.death_year from person p join person_name pn on pn.person_id = p.id where p.id = any($1::uuid[]) and p.removed_at is null', [[...new Set(ids)]]);
    const me = (await this.pool.query<{ account_id: string | null; gender: 'm' | 'f' }>('select account_id, gender from person where id = $1', [mePerson])).rows[0];
    for (const p of r.rows) {
      if (masked.has(p.id)) continue;
      // The policy's own rule with the engine already loaded for this request (no engine per candidate).
      const owner = await this.policy.subject(p.id);
      const years = !!owner && !!me && allowed(kin, mePerson, me.gender, owner, 'profile', await this.policy.blockedEither(me.account_id, owner.accountId));
      sides.set(p.id, { name: p.given, birthYear: years ? p.birth_year : null, deathYear: years ? p.death_year : null });
    }
    return { sides, masked };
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
    const candidates = me && kin ? await this.candidatesOf(id, me.personId, kin, fileNasab) : [];
    const cj = b.counts_json;
    const result = b.state === 'committed' || b.state === 'rolled_back'
      ? { persons: Number(cj.writtenPersons ?? 0), relations: Number(cj.writtenRelations ?? 0), pendingLinks: Number(cj.pendingLinks ?? 0), skipped: Number(cj.skipped ?? 0), matched: Number(cj.impliedLinks ?? 0), excluded: Number(cj.excluded ?? 0),
          // F1-08: linked (matched with someone in the tree, confirmed or waiting) is never counted as new.
          ...(cj.created !== undefined ? { created: Number(cj.created), linked: Number(cj.linked ?? 0), deferred: Number(cj.deferred ?? 0) } : {}) } : null;
    const decisions = b.state === 'preview' ? await this.decisionsOf(this.pool, id) : [];
    let deferred: PreviewView['deferred'] = [];
    if (b.state === 'preview' && s) {
      const latest = new Map<string, Decision>();
      for (const d of decisions) for (const x of d.xrefs) latest.set(x, d);
      const counts = await this.candidateCounts(id);
      deferred = [...latest].filter(([x, d]) => d.action === 'defer' && byX.has(x)).map(([x, d]) => ({ xref: x, name: byX.get(x)!.given, nasab: fileNasab(x),
        reasonCode: (counts.get(x) ?? 0) > 1 ? 'deferred_ambiguous' : 'deferred_by_choice', reason: d.reason ?? ((counts.get(x) ?? 0) > 1 ? DEFER_TEXT.deferred_ambiguous : DEFER_TEXT.deferred_by_choice) }));
    } else if (b.state === 'committed' || b.state === 'rolled_back') deferred = await this.deferredItems(id);
    const allIssues = s?.issues ?? [], allPeople = s?.individuals ?? [];
    return {
      id: b.id, state: b.state, fileName: b.file_name, version: b.gedcom_version, encoding: b.encoding,
      needsConfirmation: !!s?.needsConfirmation, encodingConfirmed: b.encoding_confirmed, sample: s?.sample ?? [],
      counts: (s?.counts ?? b.counts_json) as Analysis['counts'], notImported: s?.notImported ?? {},
      issues: allIssues.slice(0, VIEW_ISSUES_PAGE).map(i => ({ ...i, text: ISSUE_TEXT[i.code] ?? i.code, name: nameOf(i.xref) })),
      blocking: !!s?.blocking,
      // With the full lineage, so the uploader can see why they look alike (owner's report, D-097).
      inFileDuplicates: (s?.duplicates ?? []).map(d => ({ a: { xref: d.a, name: fileNasab(d.a) }, b: { xref: d.b, name: fileNasab(d.b) } })),
      candidates,
      people: allPeople.slice(0, VIEW_PEOPLE_PAGE).map(i => ({ xref: i.xref, name: i.given, family: i.surname, father: givenOf(fatherOf.get(i.xref)), sex: i.sex, birthYear: i.birth?.year ?? null })),
      anchorXref: b.anchor_xref, anchorPersonId: b.anchor_person_id, staged: !!s, result,
      totals: { people: allPeople.length, issues: allIssues.length },
      paged: { people: allPeople.length > VIEW_PEOPLE_PAGE, issues: allIssues.length > VIEW_ISSUES_PAGE },
      decisions,
      draftExpiresAt: b.state === 'preview' && b.draft_expires_at ? new Date(b.draft_expires_at).toISOString() : null,
      deferred,
      rollback: (cj.rollback as PreviewView['rollback']) ?? null,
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
    await this.touch(id);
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
  private async rootPair(db: Pool | PoolClient, s: Analysis, kin: Engine, anchorXref: string, anchorPerson: string, chosen: unknown, nasab: (x: string) => string): Promise<PlanView['root']> {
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
    const names = new Map((await db.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [line])).rows.map(r => [r.person_id, r.given]));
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
    await this.assertDraft(accountId, id);
    await this.touch(id);
    const k = await this.compute(accountId, id, body);
    // D08: the hash covers the tree around the anchor, the candidates, the stored decisions and every choice of the
    // body; the commit computes it from its own body the same way, so any change after the review refuses the commit.
    return { ...k.plan, planHash: await this.hashOf(this.pool, id, k.b.file_sha256, k.anchorXref, k.anchorPerson, k.me.personId, k.decisions, body) };
  }

  /**
   * D08: the body's choices in one canonical form. `leaveNew` (the new people he chose not to add, which the plan keeps
   * listing so the choice can be changed) is part of «لا تضفه» at the commit, so it is hashed with `skip`.
   */
  private static normalChoices(b: ImportChoice) {
    const strs = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string');
    const pairs = (v: unknown, a: string, z: string) => [...new Set((Array.isArray(v) ? v : []).map(x => x && typeof x === 'object' ? `${String((x as Record<string, unknown>)[a])}|${String((x as Record<string, unknown>)[z])}` : '').filter(Boolean))].sort();
    const sortObj = (v: unknown): unknown => Array.isArray(v) ? v.map(sortObj) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortObj((v as Record<string, unknown>)[k])])) : v ?? null;
    return {
      same: pairs(b.same, 'xref', 'personId'), skip: [...new Set([...strs(b.skip), ...strs(b.leaveNew)])].sort(), sameInFile: pairs(b.sameInFile, 'a', 'b'),
      rootPersonId: typeof b.rootPersonId === 'string' && b.rootPersonId ? b.rootPersonId : null,
      fill: b.fill === 'all' ? 'all' : Array.isArray(b.fill) ? [...new Set(strs(b.fill))].sort() : null,
      edits: sortObj(b.edits && typeof b.edits === 'object' ? b.edits : {}), families: sortObj(b.families && typeof b.families === 'object' ? b.families : {}),
      spousesOwn: b.spousesOwn !== false,
    };
  }

  /** The active decisions of a batch, oldest first (the state of every row is their replay, so an undo is exact). */
  private async decisionsOf(c: Pool | PoolClient, id: string): Promise<Decision[]> {
    const r = await c.query<{ id: string; action: DecisionAction; xrefs: string[]; person_id: string | null; count: number; dependents: number; created_at: Date; reason: string | null }>(
      'select id, action, xrefs, person_id, count, dependents, created_at, reason from import_decision where batch_id = $1 and undone_at is null order by created_at, id', [id]);
    return r.rows.map(x => ({ id: x.id, action: x.action, xrefs: x.xrefs, personId: x.person_id, count: x.count, dependents: x.dependents, createdAt: x.created_at.toISOString(), reason: x.reason }));
  }

  /**
   * Stored decisions with the body's choices. Precedence: a row a stored decision covers follows the latest active
   * decision on it, and the body's «هو نفسه» or «لا تضفه» for that row is ignored; rows no decision covers follow the
   * body as before (the current screen sends its choices with the plan and the commit). The anchor is never decided.
   */
  private static effective(body: ImportChoice, decisions: Decision[], atCommit = false) {
    const anchor = typeof body.anchorXref === 'string' ? body.anchorXref : '';
    const of = new Map<string, { action: DecisionAction; personId: string | null }>();
    for (const d of decisions) for (const x of d.xrefs) of.set(x, { action: d.action, personId: d.personId });
    of.delete(anchor);
    const same = [...of].filter(([, d]) => d.action === 'same' && d.personId).map(([xref, d]) => ({ xref, personId: d.personId! }));
    for (const y of Array.isArray(body.same) ? body.same : []) if (y && typeof (y as { xref?: unknown }).xref === 'string' && !of.has((y as { xref: string }).xref)) same.push(y as { xref: string; personId: string });
    const out = new Set([...of].filter(([, d]) => d.action === 'skip' || d.action === 'leave_out' || d.action === 'defer').map(([x]) => x));
    // `leaveNew` (new people he chose not to add) is applied at the commit; the plan keeps listing them (see normalChoices).
    for (const x of [...(Array.isArray(body.skip) ? body.skip : []), ...(atCommit && Array.isArray(body.leaveNew) ? body.leaveNew : [])]) if (typeof x === 'string' && !of.has(x)) out.add(x);
    const defer = new Set([...of].filter(([, d]) => d.action === 'defer').map(([x]) => x));
    const added = new Set([...of].filter(([, d]) => d.action === 'add').map(([x]) => x));
    return { of, body: { ...body, same, skip: [...out] } as ImportChoice, defer, added };
  }

  /**
   * D-106: what the import will do, before it is done. From the anchor, the stored decisions and the body's «هو نفسه»
   * answers the file is walked with the tree: who is already there (linked, not added again), who is new, who is in the
   * file but not connected to the anchor, who is left out, and who is deferred. Only the suggestions the walk could not
   * settle are asked. Every row is put in exactly one list (`listOf`).
   */
  private async compute(accountId: string, id: string, body0: ImportChoice, extra?: Decision, loaded?: Awaited<ReturnType<ImportsService['batch']>>) {
    const me = await this.me(accountId);
    const b = loaded ?? await this.batch(accountId, id);
    if (b.state === 'expired') throw new GoneException({ error: 'draft_expired' });
    if (b.state !== 'preview' || !b.staging) throw new ConflictException({ error: 'not_in_preview' });
    const decisions = [...await this.decisionsOf(this.pool, id), ...(extra ? [extra] : [])];
    const eff = ImportsService.effective(body0, decisions);
    const body = eff.body;
    const { s, merged } = mergeSame(b.staging, body.sameInFile);
    const kin = await this.kinship.engineFor(me.personId);
    const auto = (await this.autoSame(this.pool, id)).filter(a => !eff.added.has(a.xref) && !eff.of.has(a.xref));
    const autoX = new Set(auto.map(a => a.xref));
    const allowed = await this.allowedSame(this.pool, id);
    const first = this.resolve(s, kin, me.personId, allowed, body, auto);
    const root = await this.rootPair(this.pool, s, first.kin!, first.anchorXref, first.anchorPerson, body.rootPersonId, nasabOf(s));
    // D-152: with the root chosen, only the full lineage up to it matches: no «same name» suggestions or answers.
    const r0 = root?.on ? this.resolve(s, kin, me.personId, allowed, { ...body, same: [] }, [], [{ xref: root.xref, personId: root.personId! }]) : first;
    const r = { ...r0, s: withoutSkipped(s, r0.skip) };
    const names = await this.givenNames(this.pool, r.anchorPerson);
    const { seeds, implied, same: kept } = walk(r.s, [r.anchorXref, r.anchorPerson], r.same, r.kin!, names);
    const matched = new Map<string, string>([...seeds, ...implied.map(l => [l.xref, l.personId] as [string, string])]);
    const nasab = nasabOf(s);
    const near = connectedTo(r.s, matched.keys());
    const takenP = new Set(matched.values());
    const candidates = kin ? await this.candidatesOf(id, me.personId, kin, nasabOf(b.staging)) : [];
    const earlier = await this.pool.query(
      `select 1 from import_batch b join change_set cs on cs.payload_json->>'batch' = b.id::text and cs.kind = 'identity_link' and cs.state = 'pending'
        where b.uploaded_by = $1 and b.state = 'committed' and b.id <> $2 limit 1`, [accountId, id]);
    const own = await this.ownFamily(this.pool, me.personId);
    const fams = ImportsService.families(r.s, own, body, r.anchorXref);
    const married = marriedIn(r.s);
    const fills = await this.fillsOf(s, matched);
    const fillOn = ImportsService.fillChoice(body.fill);
    // #154 §3: the suggestions the walk could not settle and no decision answered.
    const fields = rowFieldsOf(s);
    const ask: Candidate[] = (root?.on ? [] : candidates.filter(x => !matched.has(x.xref) && !takenP.has(x.personId) && !eff.of.has(x.xref)))
      .map(x => { const f = fields(x.xref); return f ? { ...x, file: { name: f.name, father: f.father, grandfather: f.grandfather, family: f.family, birthYear: f.birthYear, deathYear: f.deathYear } } : x; });
    const askX = new Set(ask.filter(x => !r.skip.has(x.xref)).map(x => x.xref));
    const listOf = new Map<string, PlanList>();
    for (const i of s.individuals) {
      const d = eff.of.get(i.xref)?.action;
      listOf.set(i.xref, !i.sex || !i.given || (d === 'skip' && r.skip.has(i.xref)) ? 'skipped'
        : eff.defer.has(i.xref) && r.skip.has(i.xref) ? 'deferred'
          : r.skip.has(i.xref) ? 'left'
            : matched.has(i.xref) ? 'matchedPeople'
              // A suggestion for someone with no tie to the anchor stays «unconnected» (excluded unless answered, D-152);
              // it is still offered in plan.ask.
              : !near.has(i.xref) ? 'unconnected'
                : askX.has(i.xref) ? 'ask' : 'newPeople');
    }
    const inList = (l: PlanList) => s.individuals.filter(i => listOf.get(i.xref) === l).map(i => ({ xref: i.xref, nasab: nasab(i.xref) }));
    const totals = Object.fromEntries(PLAN_LISTS.map(l => [l, 0])) as Record<PlanList, number>;
    for (const l of listOf.values()) totals[l]++;
    const plan: Omit<PlanView, 'planHash'> = {
      root,
      matchedPeople: [...matched].map(([x, pid]) => ({ xref: x, nasab: nasab(x), personId: pid, name: fills.get(x)?.name ?? '', fills: fills.get(x)?.fills ?? [], fill: fillOn(x) && !!fills.get(x)?.fills.length })),
      matched: matched.size,
      newPeople: inList('newPeople').map(x => { const f = fields(x.xref)!; return { ...x, name: f.name, father: f.father, grandfather: f.grandfather, birthYear: f.birthYear, deathYear: f.deathYear, family: familyLabel(fams.get(x.xref), own), marriedIn: married.has(x.xref) }; }),
      family: own?.name ?? null,
      sameInFile: merged,
      unconnected: inList('unconnected'),
      skipped: inList('skipped'),
      // The offered pairs (an ambiguous row has several); a row set aside by the screen's «أجّل» stays offered so the
      // choice can be changed. totals.ask counts rows.
      ask,
      auto: kept.filter(x => (x as { auto?: boolean }).auto).length + implied.filter(l => autoX.has(l.seed)).length,
      left: inList('left'),
      deferred: inList('deferred'),
      earlierPending: !!earlier.rowCount,
      awaiting: r.same.length ? (await this.pool.query<{ n: number }>(
        `select count(*)::int as n from person where id = any($1::uuid[]) and account_id is not null and account_id <> $2`,
        [r.same.map(x => x.personId), accountId])).rows[0]!.n : 0,
      totals,
      paged: Object.fromEntries(PLAN_LISTS.map(l => [l, false])) as Record<PlanList, boolean>,
    };
    return { b, s, staging: b.staging, plan, listOf, decisionOf: eff.of, decisions, matched, ask, anchorXref: r.anchorXref, anchorPerson: r.anchorPerson, me };
  }

  /**
   * D08: a digest of everything the plan is made from: the batch and its file, the anchor, the anchor's family as it is
   * now (graph version, names, people's facts and accounts), the member's own family group, the batch's candidates, the
   * active decisions and the body's choices (normalised). The plan is a function of these, so equal digests mean the
   * same plan. Runs on the caller's client (`db`): inside the commit, on its own transaction.
   */
  private async hashOf(db: Pool | PoolClient, id: string, file: string, anchorXref: string, anchorPerson: string, mePerson: string, decisions: Decision[], body: ImportChoice): Promise<string> {
    const comp = (await db.query<{ component_id: string | null; version: string | null }>(
      'select p.component_id, g.version from person p left join kin_graph g on g.component_id = p.component_id where p.id = $1', [anchorPerson])).rows[0];
    const tree = (await db.query<{ names: string; people: string }>(
      `select (select md5(coalesce(string_agg(pn.person_id::text || ':' || pn.given || ':' || coalesce(pn.family, ''), ',' order by pn.person_id, pn.given), ''))
                 from person_name pn join person p on p.id = pn.person_id where p.component_id = $1) as names,
              (select md5(coalesce(string_agg(concat_ws(':', p.id, p.gender, p.life_status, p.birth_year, p.death_year, p.account_id, p.removed_at), ',' order by p.id), ''))
                 from person p where p.component_id = $1) as people`, [comp?.component_id ?? null])).rows[0]!;
    const own = await this.ownFamily(db, mePerson);
    const cands = (await db.query<{ xref: string; person_id: string; agree: number }>('select xref, person_id, agree from import_candidate where batch_id = $1 order by xref, person_id', [id])).rows.map(r => `${r.xref}|${r.person_id}|${r.agree}`);
    const payload = { batch: id, file, anchor: [anchorXref, anchorPerson], graph: [comp?.component_id ?? null, comp?.version ?? null], tree, own: own ? [own.id, own.name] : null, cands,
      decisions: decisions.map(d => d.id), choices: ImportsService.normalChoices(body) };
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  /**
   * GAP-R6: a draft is refused once its 14 days have passed, even before the purge has run. With `lock` (inside a
   * transaction) the batch row is locked, so a decision or its undo cannot interleave with the commit.
   */
  private async assertDraft(accountId: string, id: string, db: Pool | PoolClient = this.pool, lock = false) {
    const b = await this.batch(accountId, id, db, lock);
    const exp = (await db.query<{ late: boolean }>('select coalesce(draft_expires_at, created_at + make_interval(days => $2)) < now() as late from import_batch where id = $1', [id, DRAFT_DAYS])).rows[0]!;
    if (b.state === 'expired' || (b.state === 'preview' && exp.late)) throw new GoneException({ error: 'draft_expired' });
    if (b.state !== 'preview') throw new ConflictException({ error: 'not_in_preview' });
    return b;
  }
  /** GAP-R6: activity on a draft (plan, decision, undo, encoding) gives it 14 days again. */
  private async touch(id: string, db: Pool | PoolClient = this.pool) {
    await db.query(`update import_batch set draft_expires_at = now() + make_interval(days => $2) where id = $1 and state = 'preview'`, [id, DRAFT_DAYS]);
  }

  private static reasonOf(list: PlanList | null, decision: DecisionAction | null, i: Individual, ambiguous: boolean): string | null {
    if (!i.sex) return 'no_sex';
    if (!i.given) return 'no_name';
    switch (list) {
      case 'skipped': return 'skipped_by_choice';
      case 'deferred': return ambiguous ? 'deferred_ambiguous' : 'deferred_by_choice';
      case 'left': return 'left_out_by_choice';
      case 'matchedPeople': return decision === 'same' ? 'same_by_choice' : 'in_tree';
      case 'ask': return ambiguous ? 'ambiguous' : 'possible_match';
      case 'newPeople': return 'connected';
      case 'unconnected': return 'no_tie';
      default: return null;
    }
  }

  /**
   * D07, F1-05: the rows of one list, paged explicitly with the true total and searchable by names in order. Lists:
   * the plan's lists (they need the anchor: from the query, or the one the import was committed with), `people` (every
   * person of the file) and `issues` (every issue). After the commit, `deferred` comes from the import's kept items.
   */
  async rows(accountId: string, id: string, q: Record<string, unknown>) {
    const list = typeof q.list === 'string' ? q.list : '';
    if (![...PLAN_LISTS, 'people', 'issues'].includes(list)) throw bad('list_invalid');
    const offset = Math.max(0, Math.floor(Number(q.offset ?? 0)) || 0);
    const limit = Math.min(ROWS_MAX, Math.max(1, Math.floor(Number(q.limit ?? 100)) || 100));
    const b = await this.batch(accountId, id);
    const page = <T>(all: T[]) => ({ total: all.length, offset, limit, rows: all.slice(offset, offset + limit) });
    if (list === 'deferred' && b.state !== 'preview') return page((await this.deferredItems(id)).map(d => ({ ...d, list: 'deferred', decision: 'defer' })));
    const s = b.staging;
    if (!s) throw new ConflictException({ error: b.state === 'expired' ? 'draft_expired' : 'not_staged' });
    const match = fileMatcher(s, q.q);
    const byX = new Map(s.individuals.map(i => [i.xref, i]));
    if (list === 'issues') {
      const nasab = nasabOf(s);
      return page(s.issues.filter(i => !q.q || (i.xref && byX.has(i.xref) && match(i.xref)))
        .map(i => ({ xref: i.xref, code: i.code, text: ISSUE_TEXT[i.code] ?? i.code, detail: i.detail ?? null, name: i.xref && byX.get(i.xref) ? nasab(i.xref) : null })));
    }
    const anchor = { anchorXref: typeof q.anchorXref === 'string' ? q.anchorXref : b.anchor_xref, anchorPersonId: typeof q.anchorPersonId === 'string' ? q.anchorPersonId : b.anchor_person_id };
    const k = b.state === 'preview' && (list !== 'people' || (anchor.anchorXref && anchor.anchorPersonId)) ? await this.compute(accountId, id, anchor, undefined, b) : null;
    const cands = await this.candidateCounts(id);
    const fields = rowFieldsOf(s);
    const nasab = nasabOf(s);
    const treeName = new Map((k?.plan.matchedPeople ?? []).map(m => [m.xref, m.name]));
    const askOf = new Map<string, NonNullable<ImportRow['candidates']>>();
    for (const a of k?.ask ?? []) (askOf.get(a.xref) ?? askOf.set(a.xref, []).get(a.xref)!).push({ personId: a.personId, name: a.name, nasab: a.nasab, title: a.title });
    const rows: ImportRow[] = [];
    for (const i of s.individuals) {
      const l = k?.listOf.get(i.xref) ?? null;
      if (list !== 'people' && l !== list) continue;
      if (!match(i.xref)) continue;
      const decision = k?.decisionOf.get(i.xref)?.action ?? null;
      const row: ImportRow = { xref: i.xref, list: l, decision, reason: ImportsService.reasonOf(l, decision, i, (cands.get(i.xref) ?? 0) > 1),
        ...fields(i.xref)!, nasab: nasab(i.xref), sex: i.sex };
      if (l === 'matchedPeople' && k) { row.personId = k.matched.get(i.xref); row.treeName = treeName.get(i.xref); }
      if (l === 'ask' && k) row.candidates = askOf.get(i.xref) ?? [];
      rows.push(row);
    }
    return page(rows);
  }

  private async candidateCounts(id: string, db: Pool | PoolClient = this.pool): Promise<Map<string, number>> {
    const r = await db.query<{ xref: string; n: number }>('select xref, count(*)::int as n from import_candidate where batch_id = $1 group by xref', [id]);
    return new Map(r.rows.map(x => [x.xref, x.n]));
  }

  /**
   * F1-01…F1-03: a decision on one row, on a whole list (category), on the results of a search in a list, or on rows he
   * picked. `apply` false is the preview: the exact count, how many other rows change list with it (dependents) and
   * the ambiguous rows left out, with nothing stored. «هو نفسه» is for one row only (bulk_merge_refused, D-042), and a
   * row with more than one candidate is never decided in bulk: it is left untouched and reported.
   */
  async decide(accountId: string, id: string, body: Record<string, unknown>, apply: boolean) {
    const action = body.action as DecisionAction;
    if (!DECISION_ACTIONS.includes(action)) throw bad('action_invalid');
    const xrefs = Array.isArray(body.xrefs) ? [...new Set(body.xrefs.filter((x): x is string => typeof x === 'string'))] : null;
    const scope = xrefs ? { kind: 'xrefs' as const } : typeof body.category === 'string' ? { kind: 'category' as const, list: body.category }
      : typeof body.list === 'string' && typeof body.q === 'string' ? { kind: 'search' as const, list: body.list, q: body.q } : null;
    if (!scope || (xrefs && !xrefs.length)) throw bad('scope_required');
    const bulk = scope.kind !== 'xrefs' || xrefs!.length > 1;
    if (action === 'same' && bulk) throw bad('bulk_merge_refused');
    if ('list' in scope && !PLAN_LISTS.includes(scope.list as PlanList)) throw bad('list_invalid');
    const personId = action === 'same' ? (typeof body.personId === 'string' ? body.personId : '') : null;
    if (action === 'same' && !/^[0-9a-f-]{36}$/.test(personId!)) throw bad('person_required');
    // WP1 UI: «أجّل» may carry the member's reason (bounded; kept with the deferred item). Other actions take none.
    if (body.reason !== undefined && body.reason !== null && typeof body.reason !== 'string') throw bad('reason_invalid');
    // Control characters and bidi overrides are removed: the reason is shown to him as plain text (Arabic in RTL).
    const clean = typeof body.reason === 'string' ? body.reason.replace(/[\u202A-\u202E\u2066-\u2069]/g, '').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim() : '';
    const reason = action === 'defer' && clean ? clean : null;
    if (reason && [...reason].length > DEFER_REASON_MAX) throw bad('reason_too_long');
    await this.assertDraft(accountId, id);
    const anchor = { anchorXref: body.anchorXref, anchorPersonId: body.anchorPersonId };
    const k0 = await this.compute(accountId, id, anchor);
    const byX = new Map(k0.s.individuals.map(i => [i.xref, i]));
    const match = scope.kind === 'search' ? fileMatcher(k0.s, scope.q) : () => true;
    const picked = scope.kind === 'xrefs' ? xrefs!.filter(x => byX.has(x)) : k0.s.individuals.map(i => i.xref).filter(x => k0.listOf.get(x) === scope.list && match(x));
    const cands = await this.candidateCounts(id);
    const ambiguous = bulk ? picked.filter(x => (cands.get(x) ?? 0) > 1) : [];
    const ambiguousSet = new Set(ambiguous);
    const eligible = picked.filter(x => {
      const i = byX.get(x)!;
      if (!i.sex || !i.given || x === k0.anchorXref || ambiguousSet.has(x)) return false;
      return action !== 'add' || k0.listOf.get(x) !== 'matchedPeople';
    });
    if (action === 'same' && eligible.length && !(await this.allowedSame(this.pool, id)).has(`${eligible[0]}|${personId}`)) throw bad('same_not_offered');
    if (!eligible.length) throw bad('no_rows');
    const draft: Decision = { id: 'preview', action, xrefs: eligible, personId, count: eligible.length, dependents: 0, createdAt: new Date().toISOString(), reason };
    const k1 = await this.compute(accountId, id, anchor, draft);
    const target = new Set(eligible);
    let dependents = 0;
    for (const [x, l] of k0.listOf) if (!target.has(x) && k1.listOf.get(x) !== l) dependents++;
    const out = { action, count: eligible.length, dependents, ambiguous };
    if (!apply) return out;
    // Stored under the batch's lock, re-checked as a draft: never after (or during) its commit.
    const newId = await tx(this.pool, async c => {
      await this.assertDraft(accountId, id, c, true);
      const r = await c.query<{ id: string }>(
        `insert into import_decision (batch_id, account_id, action, scope, xrefs, person_id, count, dependents, reason) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [id, accountId, action, JSON.stringify({ ...scope, ...(scope.kind === 'xrefs' ? { xrefs } : {}) }), eligible, personId, eligible.length, dependents, reason]);
      await this.touch(id, c);
      return r.rows[0]!.id;
    });
    return { id: newId, ...out };
  }

  /** F1-04: undo one decision before the commit. Every row returns to exactly the state it had (the replay without it). */
  async undoDecision(accountId: string, id: string, decisionId: string) {
    if (!/^[0-9a-f-]{36}$/.test(decisionId)) throw new NotFoundException({ error: 'not_found' });
    await tx(this.pool, async c => {
      await this.assertDraft(accountId, id, c, true); // under the batch's lock: never after (or during) its commit
      const d = (await c.query<{ undone_at: Date | null }>('select undone_at from import_decision where id = $1 and batch_id = $2', [decisionId, id])).rows[0];
      if (!d) throw new NotFoundException({ error: 'not_found' });
      if (d.undone_at) throw new ConflictException({ error: 'decision_not_active' });
      const r = await c.query('update import_decision set undone_at = now(), undone_by = $2 where id = $1 and undone_at is null', [decisionId, accountId]);
      if (!r.rowCount) throw new ConflictException({ error: 'decision_not_active' });
      await this.touch(id, c);
    });
    return { id: decisionId, undone: true };
  }

  /** GAP-R6 (2): the deferred items a committed import keeps (they do not need the parsed file). */
  private async deferredItems(id: string) {
    const r = await this.pool.query<{ xref: string; given: string; nasab: string; reason: string; reason_code: string }>(
      'select xref, given, nasab, reason, reason_code from import_deferred where batch_id = $1 order by created_at, xref', [id]);
    return r.rows.map(x => ({ xref: x.xref, name: x.given, nasab: x.nasab, reason: x.reason, reasonCode: x.reason_code }));
  }

  /**
   * Commit: one transaction, one change set. Persons and records (source gedcom, provenance = batch + xref), both parents'
   * PARENT_OF links (paternal and maternal), SPOUSE_OF with divorce events. Then pending identity links for the anchor and
   * for each «هو نفسه», each carrying the links its walk found (D-095, D-106). Any error rolls everything back (G10).
   */
  async commit(accountId: string, id: string, body0: ImportChoice): Promise<PreviewView> {
    const me = await this.me(accountId);
    const kin = await this.kinship.engineFor(me.personId);
    const now = new Date();
    await tx(this.pool, async c => {
      await assertEditAllowed(c, accountId, [{ personId: me.personId }], { bulk: true }); // ticket #147: no import into an affected family
      if (!(await importRole(c, accountId))) throw new ForbiddenException({ error: 'import_moderator_only' }); // #152: the moderator imports
      const b = await this.batch(accountId, id, c, true);
      // GAP-R6: an expired draft (purged, or past its 14 days) is never committed.
      const late = (await c.query<{ late: boolean }>('select coalesce(draft_expires_at, created_at + make_interval(days => $2)) < now() as late from import_batch where id = $1', [id, DRAFT_DAYS])).rows[0]!.late;
      if (b.state === 'expired' || (b.state === 'preview' && late)) throw new GoneException({ error: 'draft_expired' });
      if (b.state !== 'preview') throw new ConflictException({ error: 'not_in_preview' });
      // WP1: the stored decisions apply here, on the server; they win over the body's choices for the rows they cover.
      const decisions = await this.decisionsOf(c, id);
      const eff = ImportsService.effective(body0, decisions, true);
      const body = eff.body;
      const s0 = mergeSame(b.staging!, body.sameInFile).s;
      if (s0.blocking) throw new ConflictException({ error: 'blocking_issues' });
      if (s0.needsConfirmation && !b.encoding_confirmed) throw new ConflictException({ error: 'encoding_unconfirmed' });
      const twice = await c.query(`select 1 from import_batch where file_sha256 = $1 and component_id is not distinct from $2 and state = 'committed'`, [b.file_sha256, me.component]);
      if (twice.rowCount) throw new ConflictException({ error: 'already_imported' }); // G12
      const allowed = await this.allowedSame(c, id), autoL = (await this.autoSame(c, id)).filter(a => !eff.of.has(a.xref));
      const first = this.resolve(s0, kin, me.personId, allowed, body, autoL);
      // D08: the plan he reviewed must still be the plan: same tree around the anchor, candidates and decisions.
      if (typeof body0.planHash !== 'string' || !body0.planHash) throw bad('plan_hash_required');
      const now0 = await this.hashOf(c, id, b.file_sha256, first.anchorXref, first.anchorPerson, me.personId, decisions, body0);
      if (now0 !== body0.planHash) throw new ConflictException({ error: 'plan_changed' });
      const root = await this.rootPair(c, s0, first.kin!, first.anchorXref, first.anchorPerson, body.rootPersonId, nasabOf(s0));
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
      await dropLinkedCopies(c, id); // F1-08: a record linked now leaves no copy of the person behind
      // GAP-R6 (2): the rows deferred by his decisions stay out of the tree and are kept as the import's deferred items.
      const nas = nasabOf(s0), cc = await this.candidateCounts(id, c);
      const byX0 = new Map(s0.individuals.map(i => [i.xref, i]));
      const deferredX = [...eff.defer].filter(x => byX0.has(x) && skip.has(x));
      const why = new Map<string, string | null>();
      for (const d of decisions) for (const x of d.xrefs) why.set(x, d.reason);
      for (const x of deferredX) {
        const i = byX0.get(x)!, amb = (cc.get(x) ?? 0) > 1, code = amb ? 'deferred_ambiguous' : 'deferred_by_choice';
        await c.query(`insert into import_deferred (batch_id, xref, given, nasab, sex, birth_year, reason_code, reason, candidates)
                       values ($1, $2, $3, $4, $5, $6, $7, $8, (select coalesce(array_agg(person_id), '{}') from import_candidate where batch_id = $1 and xref = $2))`,
          [id, x, i.given || '؟', nas(x), i.sex, i.birth?.year ?? null, code, why.get(x) ?? DEFER_TEXT[code]]);
      }
      const linked = (await c.query<{ n: number }>(
        `select count(distinct pr.id)::int as n from identity_link l join person_record pr on pr.id = l.record_id where pr.import_batch_id = $1 and l.state in ('pending', 'applied')`, [id])).rows[0]!.n;
      const counts = { ...s.counts, writtenPersons: w.persons, writtenRelations: w.parentRows + w.spouseRows, pendingLinks: pending, impliedLinks: implied.length + same.length, skipped: w.skipped, excluded: far.size,
        created: w.persons - linked, linked, deferred: deferredX.length };
      await c.query(
        `update import_batch set state = 'committed', committed_at = now(), change_set_id = $2, anchor_xref = $3, anchor_person_id = $4,
                counts_json = $5, purge_after = now() + make_interval(days => $6) where id = $1`,
        [id, cs, anchorXref, anchorPerson, JSON.stringify(counts), PURGE_DAYS]);
      await markExecuted(c, cs, { person: anchorPerson }); // one summarised event for the batch, in the family it was attached to
      track(accountId, 'import_committed', { persons: w.persons, matched: implied.length + same.length });
    });
    return this.view(accountId, id);
  }

  private async rollbackFingerprint(db: Pool | PoolClient, id: string, plan: RollbackPlan, cs: string): Promise<string> {
    const { ownSet } = plan;
    const recs = (await db.query<{ id: string; person_id: string }>(
      'select id, person_id from person_record where import_batch_id = $1 order by id',
      [id],
    )).rows;
    const allRecIds = (await db.query<{ id: string }>(
      'select id from person_record where import_batch_id = $1 or person_id = any($2::uuid[]) order by id',
      [id, [...ownSet]],
    )).rows.map(r => r.id);
    const rels = allRecIds.length
      ? (await db.query<{ id: string; type: string; from_record: string; to_record: string; status: string }>(
          `select id, type, from_record, to_record, status, limited_family_link, change_set_id from relation
            where from_record = any($1::uuid[]) or to_record = any($1::uuid[]) order by id`,
          [allRecIds],
        )).rows
      : [];
    const links = recs.length
      ? (await db.query<{ id: string; record_id: string; to_person_id: string; state: string }>(
          'select id, record_id, from_person_id, to_person_id, state, change_set_id from identity_link where record_id = any($1::uuid[]) order by id',
          [recs.map(r => r.id)],
        )).rows
      : [];
    const members = ownSet.size
      ? (await db.query<{ id: string; account_id: string | null; removed_at: Date | null }>(
          'select id, account_id, removed_at from person where id = any($1::uuid[]) order by id',
          [[...ownSet]],
        )).rows
      : [];
    return createHash('sha256')
      .update(JSON.stringify({
        id, cs, recs, rels, links, members, recordIds: allRecIds,
        retained: [...plan.why].sort(([a], [b]) => a.localeCompare(b)),
        protectedRecords: plan.protectedRecords, evidence: plan.protectionEvidence,
        ends: plan.ends, ambiguous: plan.ambiguous, edits: plan.laterEdits, removed: plan.removed,
      }))
      .digest('hex');
  }

  /** U-1: read-only rollback summary showing what will be removed, kept, transferred, and referred before execution. */
  async rollbackPreview(accountId: string, id: string) {
    return readOnlyTx(this.pool, async c => {
      await c.query('set transaction isolation level repeatable read');
      const b = await this.batch(accountId, id, c);
      if (b.state !== 'committed') throw new ConflictException({ error: 'not_committed' });
      const fam = (await c.query<{ family_id: string | null }>('select family_id from change_set where id = $1', [b.change_set_id])).rows[0]?.family_id;
      await assertEditAllowed(c, accountId, [{ personId: (await personOfAccount(c, accountId))?.personId, familyIds: fam ? [fam] : [] }], { bulk: true });
      try {
        const plan = await planUndoBatch(c, { id, changeSet: b.change_set_id! });
        const fingerprint = await this.rollbackFingerprint(c, id, plan, b.change_set_id!);
        return {
          fingerprint,
          removed: plan.removed,
          kept: plan.kept,
          keptPeople: plan.keptPeople,
          transfers: plan.transfers,
          redundantRemoved: plan.redundantRemoved,
          ambiguous: plan.ambiguous.map(item => ({ xref: item.xref })),
          laterEdits: plan.laterEdits,
        };
      } catch (e) {
        const x = e as { code409?: string; count?: number; detail?: unknown };
        if (x.code409) throw new ConflictException({ error: x.code409, ...(x.count !== undefined ? { count: x.count } : {}), ...(x.detail ? { detail: x.detail } : {}) });
        throw e;
      }
    });
  }

  /** Selective batch rollback (D-152, U-1): preserves post-import members/contributions/lineage; requires explicit confirm when dependencies exist. */
  async rollback(accountId: string, id: string, confirm: unknown, fingerprint?: unknown): Promise<PreviewView> {
    await tx(this.pool, async c => {
      const b = await this.batch(accountId, id, c, true);
      if (b.state !== 'committed') throw new ConflictException({ error: 'not_committed' });
      const fam = (await c.query<{ family_id: string | null }>('select family_id from change_set where id = $1', [b.change_set_id])).rows[0]?.family_id;
      await assertEditAllowed(c, accountId, [{ personId: (await personOfAccount(c, accountId))?.personId, familyIds: fam ? [fam] : [] }], { bulk: true });
      try {
        if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw bad('rollback_preview_required');
        // Pin the records and people before planning. FK writes and account claims must wait until this transaction ends.
        await c.query(`select p.id from person p where p.id in
          (select person_id from person_record where import_batch_id = $1) order by p.id for update`, [id]);
        await c.query(`select id from person_record where import_batch_id = $1 order by id for update`, [id]);
        await c.query(`select id from relation where from_record in (select id from person_record where import_batch_id = $1)
          or to_record in (select id from person_record where import_batch_id = $1) order by id for update`, [id]);
        const plan = await planUndoBatch(c, { id, changeSet: b.change_set_id! });
        const currentFp = await this.rollbackFingerprint(c, id, plan, b.change_set_id!);
        if (currentFp !== fingerprint) throw new ConflictException({ error: 'stale_rollback_preview' });
        const u = await undoBatch(c, { id, changeSet: b.change_set_id! }, accountId, confirm === true, plan);
        // D-152/#224: the report of what went, what stayed and why, kept with the batch.
        await c.query(`update import_batch set counts_json = counts_json || jsonb_build_object('rollback', $2::jsonb) where id = $1`,
          [id, JSON.stringify({ removed: u.removed, kept: u.kept, keptPeople: u.keptPeople })]);
      } catch (e) {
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


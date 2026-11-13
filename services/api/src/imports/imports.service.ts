import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { normalizeName, sameName } from '@qurba/arabic';
import { GedcomRefused, ISSUE_TEXT, readGedcom, type Analysis } from '@qurba/gedcom';
import { PG, tx } from '../db/db';
import { ChangesService } from '../changes/changes.service';
import { refreshComponents } from '../kinship/graph';
import { undoBatch, writeTree } from './write';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from '../persons/persons';
import { RateLimiter } from '../identity/rate-limit';

// GEDCOM branch import by a verified member (FR-093, D-079, GEDCOM-IMPORT.md §1 and §3).
// Preview (nothing written to the tree) → choose the anchor and decide possible duplicates → commit in ONE transaction as
// ONE change set → undo as a whole. The anchor mapping and every «هو نفسه» are pending identity links (FR-026): the
// imported branch stays its own island, visible to nobody in the family, until they are confirmed.

export { PURGE_DAYS } from './write';
import { PURGE_DAYS } from './write';
export const IMPORTS_PER_DAY = { bucket: 'import:account', max: 10, windowMinutes: 24 * 60 }; // owner's review: 10 a day
type Staging = Analysis & { encoding: string; needsConfirmation: boolean; sample: string[] };
/** A person in the file, for choosing the anchor. */
export interface FilePerson { xref: string; nasab: string; sex: 'm' | 'f' | null; birthYear: number | null; deceased: boolean; sameName: number; line: string[]; mother: string | null }
export interface Candidate { xref: string; personId: string; name: string; nasab: string; fileNasab: string; title: string | null }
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
  result: { persons: number; relations: number; pendingLinks: number; skipped: number; matched: number } | null;
}

const bad = (error: string) => new BadRequestException({ error });

type Engine = NonNullable<Awaited<ReturnType<KinshipService['engineFor']>>>;

/**
 * Links implied by the anchor (owner's rules D-095 and «update what exists»): starting from the anchor pair, the file and
 * the tree are walked together — father, mother, children and spouses — and each file person is linked to the tree
 * person in the same place when the sex agrees, the given names agree, and only one tree person fits. Whoever is
 * linked this way is not added again, so re-importing an updated file adds only what is new. Where names differ, or
 * two tree people fit, the walk stops there and the file person stays new (and may be offered as «هو نفسه»).
 */
export function impliedLinks(s: Analysis, anchorXref: string, anchorPerson: string, kin: Engine, names: Map<string, string>): { xref: string; personId: string; reason: string }[] {
  const byX = new Map(s.individuals.map(i => [i.xref, i]));
  const fileParent = (x: string, sex: 'm' | 'f') => s.parentLinks.find(l => l.child === x && byX.get(l.parent)?.sex === sex)?.parent;
  const fileChildren = (x: string) => [...new Set(s.parentLinks.filter(l => l.parent === x).map(l => l.child))];
  const fileSpouses = (x: string) => [...new Set(s.spouseLinks.flatMap(l => (l.husb === x ? [l.wife] : l.wife === x ? [l.husb] : [])))];
  const same = (x: string, p: string) => !!byX.get(x)?.given && !!names.get(p) && sameName(byX.get(x)!.given!, names.get(p)!);
  const sexOk = (x: string, p: string) => (byX.get(x)?.sex === 'm') === kin.male(p);
  const linkedX = new Map<string, string>([[anchorXref, anchorPerson]]);
  const linkedP = new Set<string>([anchorPerson]);
  const out: { xref: string; personId: string; reason: string }[] = [];
  const queue: [string, string][] = [[anchorXref, anchorPerson]];
  const add = (x: string, p: string, reason: string) => {
    if (linkedX.has(x) || linkedP.has(p)) return;
    linkedX.set(x, p); linkedP.add(p); out.push({ xref: x, personId: p, reason }); queue.push([x, p]);
  };
  /** The one tree person among `cands` matching file person x, or none when zero or several fit. */
  const one = (x: string, cands: string[]) => { const fit = cands.filter(p => !linkedP.has(p) && sexOk(x, p) && same(x, p)); return fit.length === 1 ? fit[0] : undefined; };
  while (queue.length && out.length < 100_000) {
    const [x, p] = queue.shift()!;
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

  private async batch(accountId: string, id: string, c: Pool | PoolClient = this.pool, lock = false) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    const r = await c.query<{ id: string; uploaded_by: string; state: string; staging: Staging | null; file_sha256: string; component_id: string | null; encoding: string; encoding_confirmed: boolean; anchor_xref: string | null; anchor_person_id: string | null; file_name: string | null; gedcom_version: string | null; counts_json: Record<string, unknown>; change_set_id: string | null }>(
      `select * from import_batch where id = $1 ${lock ? 'for update' : ''}`, [id]);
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
  async preview(accountId: string, bytes: Uint8Array, fileName: string | null): Promise<PreviewView> {
    const me = await this.me(accountId);
    const running = await this.pool.query(`select id from import_batch where uploaded_by = $1 and state = 'preview'`, [accountId]);
    if (running.rowCount) throw new ConflictException({ error: 'import_running', id: running.rows[0].id });
    await this.limits.consume(IMPORTS_PER_DAY, accountId);
    await this.purgeExpired();
    let a: Staging;
    try { a = readGedcom(bytes); } catch (e) {
      await this.limits.refund(IMPORTS_PER_DAY, accountId); // a refused file does not use up the day's imports
      if (e instanceof GedcomRefused) throw new BadRequestException({ error: `gedcom_${e.code}`, message: e.message });
      throw e;
    }
    const sha = createHash('sha256').update(bytes).digest('hex');
    const r = await this.pool.query<{ id: string }>(
      `insert into import_batch (kind, uploaded_by, component_id, file_sha256, file_name, gedcom_version, encoding, counts_json, staging)
       values ('gedcom', $1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [accountId, me.component, sha, fileName?.slice(0, 120) ?? null, a.version, a.encoding, JSON.stringify(a.counts), JSON.stringify(a)],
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
    const rows: [string, string][] = [];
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
        if (ok) rows.push([i.xref, pid]);
      }
      if (rows.length > 500) break;
    }
    for (const [x, p] of rows) await this.pool.query('insert into import_candidate (batch_id, xref, person_id) values ($1, $2, $3) on conflict do nothing', [batchId, x, p]);
  }

  async view(accountId: string, id: string): Promise<PreviewView> {
    const b = await this.batch(accountId, id);
    const s = b.staging;
    const byX = new Map((s?.individuals ?? []).map(i => [i.xref, i]));
    const nameOf = (x: string | null) => (x && byX.get(x) ? [byX.get(x)!.given, byX.get(x)!.surname].filter(Boolean).join(' ') : null);
    const givenOf = (x: string | null | undefined) => (x && byX.get(x) ? byX.get(x)!.given : null);
    const fatherOf = new Map<string, string>();
    for (const l of s?.parentLinks ?? []) if (byX.get(l.parent)?.sex === 'm') fatherOf.set(l.child, l.parent);
    const nasabOf = (x: string) => {
      const c: string[] = [];
      for (let cur: string | undefined = x; cur && byX.get(cur) && c.length < 8; cur = fatherOf.get(cur)) c.push(byX.get(cur)!.given ?? '؟');
      const i = byX.get(x);
      return c[0] + (c.length > 1 ? (i?.sex === 'f' ? ' بنت ' : ' بن ') + c.slice(1).join(' بن ') : '') + (i?.surname ? ` ${i.surname}` : '');
    };
    const me = await personOfAccount(this.pool, accountId);
    const kin = me ? await this.kinship.engineFor(me.personId) : null;
    const cands = await this.pool.query<{ xref: string; person_id: string; given: string; decision: string }>(
      `select c.xref, c.person_id, pn.given, c.decision from import_candidate c join person_name pn on pn.person_id = c.person_id where c.batch_id = $1`, [id]);
    const candidates: Candidate[] = [];
    for (const c of cands.rows) {
      if (!kin || !me || !kin.connected(me.personId, c.person_id)) continue; // re-checked: never show someone he may not see
      // Both sides with their lineage up to six names, so «هو نفسه» can be decided (owner's report, D-097).
      const line: string[] = [];
      for (let f = kin.parents(c.person_id).find(x => kin.male(x)); f && line.length < 5; f = kin.parents(f).find(x => kin.male(x))) line.push(f);
      const gn = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [line])).rows.map(r => [r.person_id, r.given]));
      const bin = kin.male(c.person_id) ? ' بن ' : ' بنت ';
      const treeNasab = c.given + (line.length ? bin + line.map(x => gn.get(x) ?? '؟').join(' بن ') : '');
      candidates.push({ xref: c.xref, personId: c.person_id, name: c.given, nasab: treeNasab, fileNasab: nasabOf(c.xref), title: c.person_id === me.personId ? 'أنت' : kin.title(me.personId, c.person_id) });
    }
    const result = b.state === 'committed' || b.state === 'rolled_back'
      ? { persons: Number(b.counts_json.writtenPersons ?? 0), relations: Number(b.counts_json.writtenRelations ?? 0), pendingLinks: Number(b.counts_json.pendingLinks ?? 0), skipped: Number(b.counts_json.skipped ?? 0), matched: Number(b.counts_json.impliedLinks ?? 0) } : null;
    return {
      id: b.id, state: b.state, fileName: b.file_name, version: b.gedcom_version, encoding: b.encoding,
      needsConfirmation: !!s?.needsConfirmation, encodingConfirmed: b.encoding_confirmed, sample: s?.sample ?? [],
      counts: (s?.counts ?? b.counts_json) as Analysis['counts'], notImported: s?.notImported ?? {},
      issues: (s?.issues ?? []).slice(0, 500).map(i => ({ ...i, text: ISSUE_TEXT[i.code] ?? i.code, name: nameOf(i.xref) })),
      blocking: !!s?.blocking,
      // With the full lineage, so the uploader can see why they look alike (owner's report, D-097).
      inFileDuplicates: (s?.duplicates ?? []).map(d => ({ a: { xref: d.a, name: nasabOf(d.a) }, b: { xref: d.b, name: nasabOf(d.b) } })),
      candidates,
      people: (s?.individuals ?? []).slice(0, 2000).map(i => ({ xref: i.xref, name: i.given, family: i.surname, father: givenOf(fatherOf.get(i.xref)), sex: i.sex, birthYear: i.birth?.year ?? null })),
      anchorXref: b.anchor_xref, anchorPersonId: b.anchor_person_id, result,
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
    const byX = new Map(s.individuals.map(i => [i.xref, i]));
    const fatherOf = new Map<string, string>();
    for (const l of s.parentLinks) if (byX.get(l.parent)?.sex === 'm') fatherOf.set(l.child, l.parent);
    const motherOf = new Map<string, string>();
    for (const l of s.parentLinks) if (byX.get(l.parent)?.sex === 'f') motherOf.set(l.child, l.parent);
    const line = (x: string) => { const o: string[] = []; for (let cur = fatherOf.get(x); cur && o.length < 30; cur = fatherOf.get(cur)) o.push(cur); return o; };
    const chain = (x: string) => {
      const out: string[] = [];
      for (let cur: string | undefined = x, n = 0; cur && byX.get(cur) && n < 6; cur = fatherOf.get(cur), n++) out.push(byX.get(cur)!.given ?? '؟');
      return out;
    };
    const key3 = (x: string) => chain(x).slice(0, 3).map(n => normalizeName(n)).join('|');
    const count3 = new Map<string, number>();
    for (const i of s.individuals) if (i.given) { const k = key3(i.xref); count3.set(k, (count3.get(k) ?? 0) + 1); }
    const words = (typeof q === 'string' ? q : '').split(/\s+/).map(w => normalizeName(w)).filter(w => w && w !== normalizeName('بن') && w !== normalizeName('بنت'));
    const out: FilePerson[] = [];
    for (const i of s.individuals) {
      if (!i.given) continue;
      const c = chain(i.xref);
      if (words.length) {
        const names = c.map(n => normalizeName(n));
        // D-094: names by position (his name, his father's, his grandfather's, then the 4th, 5th…), as typed in order.
        if (words.length > names.length || !words.every((w, j) => j === words.length - 1 ? names[j]!.startsWith(w) : names[j] === w)) continue;
      }
      const bin = i.sex === 'f' ? ' بنت ' : ' بن ';
      out.push({ xref: i.xref, nasab: c[0] + (c.length > 1 ? bin + c.slice(1).join(' بن ') : '') + (i.surname ? ` ${i.surname}` : ''),
        sex: i.sex, birthYear: i.birth?.year ?? null, deceased: !!i.deceased, sameName: (count3.get(key3(i.xref)) ?? 1) - 1, line: line(i.xref), mother: motherOf.get(i.xref) ?? null });
      if (out.length >= 40) break;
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
  async commit(accountId: string, id: string, body: { anchorXref?: unknown; anchorPersonId?: unknown; same?: unknown }): Promise<PreviewView> {
    const me = await this.me(accountId);
    const kin = await this.kinship.engineFor(me.personId);
    const now = new Date();
    await tx(this.pool, async c => {
      const b = await this.batch(accountId, id, c, true);
      if (b.state !== 'preview') throw new ConflictException({ error: 'not_in_preview' });
      const s = b.staging!;
      if (s.blocking) throw new ConflictException({ error: 'blocking_issues' });
      if (s.needsConfirmation && !b.encoding_confirmed) throw new ConflictException({ error: 'encoding_unconfirmed' });
      const twice = await c.query(`select 1 from import_batch where file_sha256 = $1 and component_id is not distinct from $2 and state = 'committed'`, [b.file_sha256, me.component]);
      if (twice.rowCount) throw new ConflictException({ error: 'already_imported' }); // G12
      const byX = new Map(s.individuals.map(i => [i.xref, i]));
      const anchorXref = typeof body.anchorXref === 'string' ? body.anchorXref : '';
      const anchorPerson = typeof body.anchorPersonId === 'string' ? body.anchorPersonId : '';
      if (!byX.has(anchorXref)) throw bad('anchor_required');
      if (!kin || !/^[0-9a-f-]{36}$/.test(anchorPerson) || !kin.connected(me.personId, anchorPerson)) throw bad('anchor_invalid');
      const allowed = new Set((await c.query<{ xref: string; person_id: string }>('select xref, person_id from import_candidate where batch_id = $1', [id])).rows.map(r => `${r.xref}|${r.person_id}`));
      const same = (Array.isArray(body.same) ? body.same : []).filter((x): x is { xref: string; personId: string } =>
        !!x && typeof x.xref === 'string' && typeof x.personId === 'string' && allowed.has(`${x.xref}|${x.personId}`) && x.xref !== anchorXref && !!byX.get(x.xref)?.sex && !!byX.get(x.xref)?.given);

      const cs = (await c.query<{ id: string }>(
        `insert into change_set (author_account_id, kind, payload_json, reason) values ($1, 'gedcom_import', $2, $3) returning id`,
        [accountId, JSON.stringify({ batch: id, file: b.file_name }), 'استيراد ملف GEDCOM'])).rows[0]!.id;

      const w = await writeTree(c, s, { batchId: id, accountId, changeSet: cs, component: me.component, now });
      const { pid, rid } = w;
      if (!w.ok.has(anchorXref)) throw bad('anchor_invalid');
      // The branch is its own island until the anchor is confirmed (writeTree gave it its own family ids).
      let pending = 0;
      const anchorChange = await this.changes.proposeIdentityLink(c, { recordId: rid.get(anchorXref)!, fromPerson: pid.get(anchorXref)!, toPerson: anchorPerson, author: accountId, reason: 'ربط فرع مستورد بشخص في الشجرة', batchId: id });
      pending++;
      // Owner's rule: once he is matched, his father is matched too, then his grandfather, and so on up, and his mother,
      // as long as the names agree. These links ride on the anchor's change: confirmed or rejected with it, never asked.
      const implied = impliedLinks(s, anchorXref, anchorPerson, kin, await this.givenNames(c, anchorPerson));
      for (const l of implied) {
        if (!rid.has(l.xref)) continue;
        await c.query('insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)',
          [rid.get(l.xref), pid.get(l.xref), l.personId, anchorChange, accountId, l.reason]);
      }
      const impliedX = new Set(implied.map(l => l.xref));
      // Never a second link onto the anchor person or onto someone already linked with him (owner's review: the same
      // confirmation came twice).
      const takenPersons = new Set([anchorPerson, ...implied.map(l => l.personId)]);
      for (const x of same.filter(y => !impliedX.has(y.xref) && !takenPersons.has(y.personId))) {
        await this.changes.proposeIdentityLink(c, { recordId: rid.get(x.xref)!, fromPerson: pid.get(x.xref)!, toPerson: x.personId, author: accountId, reason: 'هو نفسه (استيراد)', batchId: id });
        await c.query(`update import_candidate set decision = 'same' where batch_id = $1 and xref = $2 and person_id = $3`, [id, x.xref, x.personId]);
        pending++;
      }
      const counts = { ...s.counts, writtenPersons: w.persons, writtenRelations: w.parentRows + w.spouseRows, pendingLinks: pending, impliedLinks: implied.length, skipped: w.skipped };
      await c.query(
        `update import_batch set state = 'committed', committed_at = now(), change_set_id = $2, anchor_xref = $3, anchor_person_id = $4,
                counts_json = $5, purge_after = now() + make_interval(days => $6) where id = $1`,
        [id, cs, anchorXref, anchorPerson, JSON.stringify(counts), PURGE_DAYS]);
      track(accountId, 'import_committed', { persons: w.persons, matched: implied.length });
    });
    return this.view(accountId, id);
  }

  /** Undo the whole batch (§3.7). Dependent edits are counted first and removed only after the uploader confirms. */
  async rollback(accountId: string, id: string, confirm: unknown): Promise<PreviewView> {
    await tx(this.pool, async c => {
      const b = await this.batch(accountId, id, c, true);
      if (b.state !== 'committed') throw new ConflictException({ error: 'not_committed' });
      try { await undoBatch(c, { id, changeSet: b.change_set_id! }, accountId, confirm === true); } catch (e) {
        const x = e as { code409?: string; count?: number };
        if (x.code409) throw new ConflictException({ error: x.code409, ...(x.count !== undefined ? { count: x.count } : {}) });
        throw e;
      }
    });
    return this.view(accountId, id);
  }

  async list(accountId: string) {
    const r = await this.pool.query<{ id: string; state: string; file_name: string | null; created_at: Date; counts_json: Record<string, unknown> }>(
      `select id, state, file_name, created_at, counts_json from import_batch where uploaded_by = $1 and state <> 'discarded' order by created_at desc limit 20`, [accountId]);
    return r.rows.map(x => ({ id: x.id, state: x.state, fileName: x.file_name, createdAt: x.created_at, individuals: Number(x.counts_json.individuals ?? 0) }));
  }
}


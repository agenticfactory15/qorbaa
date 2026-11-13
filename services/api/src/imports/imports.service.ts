import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { GedcomRefused, ISSUE_TEXT, readGedcom, type Analysis, type GDate, type Individual } from '@qurba/gedcom';
import { PG, tx } from '../db/db';
import { ChangesService } from '../changes/changes.service';
import { refreshComponents } from '../kinship/graph';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from '../persons/persons';
import { RateLimiter } from '../identity/rate-limit';

// GEDCOM branch import by a verified member (FR-093, D-079, GEDCOM-IMPORT.md §1 and §3).
// Preview (nothing written to the tree) → choose the anchor and decide possible duplicates → commit in ONE transaction as
// ONE change set → undo as a whole. The anchor mapping and every «هو نفسه» are pending identity links (FR-026): the
// imported branch stays its own island, visible to nobody in the family, until they are confirmed.

export const IMPORTS_PER_DAY = { bucket: 'import:account', max: 3, windowMinutes: 24 * 60 };
const PURGE_DAYS = 30;
/** Persons the batch created: the person each imported record was created with (before any identity link moved it). */
const CREATED_BY_BATCH = `select coalesce((select l.from_person_id from identity_link l where l.record_id = pr.id order by l.at limit 1), pr.person_id)
                            from person_record pr where pr.import_batch_id = $1`;

type Staging = Analysis & { encoding: string; needsConfirmation: boolean; sample: string[] };
export interface Candidate { xref: string; personId: string; name: string; nasab: string; title: string | null }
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
  result: { persons: number; relations: number; pendingLinks: number; skipped: number } | null;
}

const bad = (error: string) => new BadRequestException({ error });

/** Living unless the file says deceased; unknown when no death is recorded and the birth is more than 100 years ago or missing. */
function lifeOf(i: Individual, now: Date): 'alive' | 'deceased' | 'unknown' {
  if (i.deceased) return 'deceased';
  if (i.birth && i.birth.calendar === 'greg' && now.getUTCFullYear() - i.birth.year <= 100) return 'alive';
  if (i.birth && i.birth.calendar === 'hijri_umq' && (now.getUTCFullYear() - 622) * 33 / 32 - i.birth.year <= 103) return 'alive';
  return 'unknown';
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
        const ef = kin.parents(pid).find(x => kin.male(x));
        if (ef && names.get(ef) === normalizeName(byX.get(f)!.given)) rows.push([i.xref, pid]);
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
    const me = await personOfAccount(this.pool, accountId);
    const kin = me ? await this.kinship.engineFor(me.personId) : null;
    const cands = await this.pool.query<{ xref: string; person_id: string; given: string; decision: string }>(
      `select c.xref, c.person_id, pn.given, c.decision from import_candidate c join person_name pn on pn.person_id = c.person_id where c.batch_id = $1`, [id]);
    const candidates: Candidate[] = [];
    for (const c of cands.rows) {
      if (!kin || !me || !kin.connected(me.personId, c.person_id)) continue; // re-checked: never show someone he may not see
      const f = kin.parents(c.person_id).find(x => kin.male(x));
      const fn = f ? (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [f])).rows[0]?.given : null;
      const bin = kin.male(c.person_id) ? ' بن ' : ' بنت ';
      candidates.push({ xref: c.xref, personId: c.person_id, name: c.given, nasab: [c.given, fn].filter(Boolean).join(bin), title: c.person_id === me.personId ? 'أنت' : kin.title(me.personId, c.person_id) });
    }
    const result = b.state === 'committed' || b.state === 'rolled_back'
      ? { persons: Number(b.counts_json.writtenPersons ?? 0), relations: Number(b.counts_json.writtenRelations ?? 0), pendingLinks: Number(b.counts_json.pendingLinks ?? 0), skipped: Number(b.counts_json.skipped ?? 0) } : null;
    return {
      id: b.id, state: b.state, fileName: b.file_name, version: b.gedcom_version, encoding: b.encoding,
      needsConfirmation: !!s?.needsConfirmation, encodingConfirmed: b.encoding_confirmed, sample: s?.sample ?? [],
      counts: (s?.counts ?? b.counts_json) as Analysis['counts'], notImported: s?.notImported ?? {},
      issues: (s?.issues ?? []).slice(0, 500).map(i => ({ ...i, text: ISSUE_TEXT[i.code] ?? i.code, name: nameOf(i.xref) })),
      blocking: !!s?.blocking,
      inFileDuplicates: (s?.duplicates ?? []).map(d => ({ a: { xref: d.a, name: nameOf(d.a)! }, b: { xref: d.b, name: nameOf(d.b)! } })),
      candidates,
      people: (s?.individuals ?? []).slice(0, 2000).map(i => ({ xref: i.xref, name: i.given, family: i.surname, father: givenOf(fatherOf.get(i.xref)), sex: i.sex, birthYear: i.birth?.year ?? null })),
      anchorXref: b.anchor_xref, anchorPersonId: b.anchor_person_id, result,
    };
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

      // Family groups by surname: an existing family group of the same name, or a new one.
      const groups = new Map<string, string>();
      for (const sur of new Set(s.individuals.map(i => i.surname).filter((x): x is string => !!x))) {
        // Reuse a family group only when it already belongs to the uploader's own family (component): a group is never
        // shared with an unrelated family that happens to have the same name (security review #3).
        const g = await c.query<{ id: string }>(
          `select g.id from kin_group g where g.kind = 'family' and g.name = $1
              and exists (select 1 from membership m join person p on p.id = m.person_id where m.group_id = g.id and p.component_id = $2)
            order by g.id limit 1`, [sur, me.component]);
        groups.set(sur, g.rows[0]?.id ?? (await c.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', $1) returning id`, [sur])).rows[0]!.id);
      }
      const pid = new Map<string, string>(), rid = new Map<string, string>();
      // Only the valid part is written (§6 G6): people without a name or without sex are reported and skipped, never guessed.
      const list = s.individuals.filter(x => x.sex && x.given);
      const ok = new Set(list.map(x => x.xref));
      if (!ok.has(anchorXref)) throw bad('anchor_invalid');
      const d = (x: GDate | null) => [x?.calendar ?? null, x?.year ?? null, x?.precision ?? null];
      for (let i = 0; i < list.length; i += 1000) {
        const ch = list.slice(i, i + 1000);
        const ps = (await c.query<{ id: string }>(
          `insert into person (gender, life_status, birth_calendar, birth_year, birth_precision, death_calendar, death_year, death_precision)
           select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::text[], $6::text[], $7::int[], $8::text[]) returning id`,
          [ch.map(x => x.sex), ch.map(x => lifeOf(x, now)), ...[0, 1, 2].map(k => ch.map(x => d(x.birth)[k])), ...[0, 1, 2].map(k => ch.map(x => d(x.death)[k]))],
        )).rows;
        ch.forEach((x, j) => pid.set(x.xref, ps[j]!.id));
        await c.query(`insert into person_name (person_id, given, family, nickname, search_key) select * from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[])`,
          [ch.map(x => pid.get(x.xref)), ch.map(x => x.given), ch.map(x => x.surname), ch.map(x => x.nickname), ch.map(x => normalizeName(x.given))]);
        const recs = (await c.query<{ id: string; legacy_id: string }>(
          `insert into person_record (person_id, source, import_batch_id, legacy_id, created_by)
           select unnest($1::uuid[]), 'gedcom', $2, unnest($3::text[]), $4 returning id, legacy_id`,
          [ch.map(x => pid.get(x.xref)), id, ch.map(x => x.xref), accountId])).rows;
        for (const r of recs) rid.set(r.legacy_id, r.id);
        const withGroup = ch.filter(x => x.surname);
        if (withGroup.length) await c.query(`insert into membership (person_id, group_id, basis) select unnest($1::uuid[]), unnest($2::uuid[]), 'lineage' on conflict do nothing`,
          [withGroup.map(x => pid.get(x.xref)), withGroup.map(x => groups.get(x.surname!))]);
      }
      const parentRows = s.parentLinks.filter(l => rid.has(l.parent) && rid.has(l.child));
      for (let i = 0; i < parentRows.length; i += 2000) {
        const ch = parentRows.slice(i, i + 2000);
        await c.query(`insert into relation (type, from_record, to_record, status, created_by, change_set_id) select 'PARENT_OF', unnest($1::uuid[]), unnest($2::uuid[]), 'confirmed', $3, $4`,
          [ch.map(l => rid.get(l.parent)), ch.map(l => rid.get(l.child)), accountId, cs]);
      }
      const spouseRows = s.spouseLinks.filter(sp => rid.has(sp.husb) && rid.has(sp.wife));
      for (const sp of spouseRows) {
        const rel = await c.query<{ id: string }>(`insert into relation (type, from_record, to_record, status, created_by, change_set_id) values ('SPOUSE_OF', $1, $2, 'confirmed', $3, $4) returning id`,
          [rid.get(sp.husb), rid.get(sp.wife), accountId, cs]);
        if (sp.divorced) await c.query(`insert into marriage_event (relation_id, kind, end_reason) values ($1, 'end', 'divorce')`, [rel.rows[0]!.id]);
      }
      await refreshComponents(c, [...pid.values()]); // the branch is its own island until the anchor is confirmed
      let pending = 0;
      await this.changes.proposeIdentityLink(c, { recordId: rid.get(anchorXref)!, fromPerson: pid.get(anchorXref)!, toPerson: anchorPerson, author: accountId, reason: 'ربط فرع مستورد بشخص في الشجرة', batchId: id });
      pending++;
      for (const x of same) {
        await this.changes.proposeIdentityLink(c, { recordId: rid.get(x.xref)!, fromPerson: pid.get(x.xref)!, toPerson: x.personId, author: accountId, reason: 'هو نفسه (استيراد)', batchId: id });
        await c.query(`update import_candidate set decision = 'same' where batch_id = $1 and xref = $2 and person_id = $3`, [id, x.xref, x.personId]);
        pending++;
      }
      const counts = { ...s.counts, writtenPersons: list.length, writtenRelations: parentRows.length + spouseRows.length, pendingLinks: pending, skipped: s.individuals.length - list.length };
      await c.query(
        `update import_batch set state = 'committed', committed_at = now(), change_set_id = $2, anchor_xref = $3, anchor_person_id = $4,
                counts_json = $5, purge_after = now() + make_interval(days => $6) where id = $1`,
        [id, cs, anchorXref, anchorPerson, JSON.stringify(counts), PURGE_DAYS]);
    });
    return this.view(accountId, id);
  }

  /** Edits by anyone after the import that touch imported records (they must be confirmed before a rollback). */
  private async dependents(c: Pool | PoolClient, id: string, cs: string): Promise<number> {
    const r = await c.query<{ n: number }>(
      `select count(*)::int as n from relation r
        where (r.from_record in (select id from person_record where import_batch_id = $1) or r.to_record in (select id from person_record where import_batch_id = $1))
          and r.change_set_id is distinct from $2`, [id, cs]);
    const acc = { rows: [{ n: 0 }] }; // claimed people refuse the rollback outright (below)
    return r.rows[0]!.n + acc.rows[0]!.n;
  }

  /** Undo the whole batch (§3.7). Dependent edits are counted first and removed only after the uploader confirms. */
  async rollback(accountId: string, id: string, confirm: unknown): Promise<PreviewView> {
    await tx(this.pool, async c => {
      const b = await this.batch(accountId, id, c, true);
      if (b.state !== 'committed') throw new ConflictException({ error: 'not_committed' });
      const cs = b.change_set_id!;
      const dep = await this.dependents(c, id, cs);
      const claimed = await c.query(`select 1 from person where account_id is not null and id in (${CREATED_BY_BATCH})`, [id]);
      if (claimed.rowCount) throw new ConflictException({ error: 'claimed_by_member' });
      if (dep > 0 && confirm !== true) throw new ConflictException({ error: 'dependent_edits', count: dep });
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
      await c.query('delete from marriage_event where relation_id = any($1::uuid[])', [relIds]);
      await c.query('delete from nursing where relation_id = any($1::uuid[])', [relIds]);
      await c.query('delete from relation where id = any($1::uuid[])', [relIds]);
      await c.query('delete from identity_link where record_id = any($1::uuid[])', [recIds]);
      await c.query('delete from import_candidate where batch_id = $1', [id]);
      await c.query('delete from person_record where import_batch_id = $1', [id]);
      await c.query('delete from membership where person_id = any($1::uuid[])', [persons]);
      await c.query('delete from person_name where person_id = any($1::uuid[])', [persons]);
      await c.query('delete from privacy_setting where person_id = any($1::uuid[])', [persons]);
      await c.query('update change_set set target_person_id = null where target_person_id = any($1::uuid[])', [persons]);
      await c.query('update import_batch set anchor_person_id = null where anchor_person_id = any($1::uuid[])', [persons]);
      await c.query('delete from person where id = any($1::uuid[])', [persons]);
      await c.query(`update change_set set state = 'reverted' where id = $1`, [cs]);
      await c.query(`insert into change_set (author_account_id, kind, payload_json, reason, reverts_change_set_id) values ($1, 'gedcom_rollback', $2, 'تراجع عن استيراد', $3)`,
        [accountId, JSON.stringify({ batch: id, dependentEditsRemoved: dep }), cs]);
      await c.query(`update import_batch set state = 'rolled_back', rolled_back_at = now(), purge_after = now() + make_interval(days => $2) where id = $1`, [id, PURGE_DAYS]);
      const left = [...touched].filter(p => !persons.includes(p));
      if (left.length) await refreshComponents(c, left);
    });
    return this.view(accountId, id);
  }

  async list(accountId: string) {
    const r = await this.pool.query<{ id: string; state: string; file_name: string | null; created_at: Date; counts_json: Record<string, unknown> }>(
      `select id, state, file_name, created_at, counts_json from import_batch where uploaded_by = $1 and state <> 'discarded' order by created_at desc limit 20`, [accountId]);
    return r.rows.map(x => ({ id: x.id, state: x.state, fileName: x.file_name, createdAt: x.created_at, individuals: Number(x.counts_json.individuals ?? 0) }));
  }
}


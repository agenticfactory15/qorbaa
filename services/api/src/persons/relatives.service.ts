import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { assertNotPending, assertPendingAdd, pendingLineagePerson } from '../join/claims';
import { requireCity, cityLabel, storedCity } from '../locations/catalog';
import { hiddenFrom } from '../policy/presence';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { PG, readOnlyTx, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { refreshComponents } from '../kinship/graph';
import { ChangesService, removePerson } from '../changes/changes.service';
import { recordRevert } from '../changes/executed';
import { addNursingRelation, addRelation, changeSet, cleanName, createPerson, lineageGroup, optionalNamePart, ownApartEntry, personOfAccount, type Db, type Gender } from './persons';
import { RolesService } from '../roles/roles.service';
import { requireAdminFamilyPerson } from './admin-scope';
import { assertEditAllowed } from '../moderation/edit-restriction';
import { normalizeName, toE164 } from '@qurba/arabic';
import { RateLimiter } from '../identity/rate-limit';
import { matchRelative, relativeFamilies } from './relative-match';
import { limitedRelatives } from './limited-relatives';
import { suggestLinks } from './cross-family-join';
import { GovernanceService, type Effect } from '../governance/governance.service';
import { familyOfPerson } from '../changes/executed';
import { isInScope } from '../access/scope-check';
import { fileLinkRequest, findLinkCandidate, saveFamilyReference } from './family-link-requests';

// Add a relative from any node (FR-013): father, mother, brother, sister, son, daughter, husband, wife; milk mother as the
// milk option (recorded on addition, D-158). Changes to an existing parent are handled separately (FR-026).

export const RELATIONS = ['father', 'mother', 'brother', 'sister', 'son', 'daughter', 'husband', 'wife', 'milk_mother'] as const;
export type RelationKind = (typeof RELATIONS)[number];
const bad = (error: string) => new BadRequestException({ error });
/** How add() runs: `dry` resolves and validates in a read-only transaction and stops before any write (WP2, C2). */
export type AddRun = { dry?: boolean; skipLimit?: boolean; changeKind?: string; govOp?: string; govArgs?: unknown[]; targetMeta?: Record<string, unknown> };
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
type YearIn = { calendar: 'hijri_umq' | 'greg'; year: number };
/** A birth or death year as typed (Hijri or Gregorian); never in the future. */
export function parseYear(v: unknown): YearIn | null {
  if (v === null || v === undefined) return null;
  const thisYear = new Date().getUTCFullYear();
  const o = v as { calendar?: unknown; year?: unknown };
  const y = Number(o.year);
  if (o.calendar === 'greg' && Number.isInteger(y) && y >= 500 && y <= thisYear) return { calendar: 'greg', year: y };
  if (o.calendar === 'hijri_umq' && Number.isInteger(y) && y >= 1 && y <= Math.floor((thisYear - 622) * 33 / 32) + 1) return { calendar: 'hijri_umq', year: y };
  throw bad('year_invalid');
}
const greg = (d: { calendar: string; year: number }) => (d.calendar === 'greg' ? d.year : Math.round(d.year * 32 / 33 + 622));
@Injectable()
export class RelativesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(ChangesService) private readonly changes: ChangesService,
    @Inject(RolesService) private readonly roles: RolesService, @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(GovernanceService) private readonly gov: GovernanceService) {
    // #152: an approved request runs the same method again, as its author (every check runs again then).
    gov.register('relatives.add', (a, x) => this.add(a, x[0] as string, x[1], x[2], x[3], x[4], x[5]));
    gov.register('relatives.setFacts', (a, x) => this.setFacts(a, x[0] as string, x[1] as Record<string, unknown>));
    gov.register('relatives.setMother', (a, x) => this.setMother(a, x[0] as string, x[1]));
    gov.register('relatives.linkMilkMother', (a, x) => this.linkMilkMother(a, x[0] as string, x[1]));
    gov.register('relatives.remove', (a, x) => this.remove(a, x[0] as string, x[1]));
    gov.register('relatives.sameAs', (a, x) => this.sameAs(a, x[0] as string, x[1]));
    gov.register('relatives.leaveFamily', (a, x) => this.leaveFamily(a, x[0] as string));
    gov.register('relatives.familyConnection', (a, x) => this.resolveEditedConnection(a, x[0] as string, x[1] as Record<string, unknown>));
  }

  /** D-217: a male attached to a family by his father's line follows the lineage name rules; anyone else the completion rules. */
  private async paternal(personId: string): Promise<boolean> {
    return !!(await this.pool.query(
      `select 1 from person p join membership m on m.person_id = p.id and m.basis = 'lineage' and m.status = 'active'
        where p.id = $1 and p.gender = 'm' limit 1`, [personId])).rowCount;
  }

  /** The name a reviewer reads for a person (given name and father's), never a private field. */
  async label(personId: string): Promise<string> {
    const r = (await this.pool.query<{ given: string; gender: string; father: string | null }>(
      `select n.given, p.gender, (select fn.given from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                          join person f on f.id = a.person_id and f.gender = 'm' join person_name fn on fn.person_id = f.id
                         where r.type = 'PARENT_OF' and b.person_id = p.id and r.status <> 'disputed' limit 1) as father
         from person p join person_name n on n.person_id = p.id where p.id = $1`, [personId])).rows[0];
    return r ? (r.father ? `${r.given} ${r.gender === 'f' ? 'بنت' : 'بن'} ${r.father}` : r.given) : '';
  }

  private async hiddenMatches(c: Db, kin: Kinship, viewer: string, account: string, ids: string[]) {
    const hidden = await hiddenFrom(c, kin, viewer, ids);
    // The ordinary tree omits cross-family edges. A verified bridge may already authorize a name.
    const remote = [...hidden].filter(id => !kin.has(id) || !kin.connected(viewer, id));
    if (remote.length) {
      const { visibleNames } = await limitedRelatives(c, viewer, account);
      for (const id of remote) if (visibleNames.has(id)) hidden.delete(id);
    }
    return hidden;
  }

  async familyOptions(accountId: string, nodeId: string, name: unknown) {
    await this.access(accountId, nodeId);
    const typed = optionalNamePart(name);
    if (!typed) return [];
    await this.limits.consume({ bucket: 'relative:family', max: 60, windowMinutes: 60 }, accountId);
    return relativeFamilies(this.pool, typed, await lineageGroup(this.pool, nodeId));
  }

  async connections(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) return { relatives: [], changes: [], pending: [], suggestions: [] };
    const [view, pending, authored, suggestions] = await Promise.all([
      limitedRelatives(this.pool, me.personId, accountId), this.pendingLinks(accountId),
      this.pool.query<{ id: string; kind: string }>(
        `select id, kind from change_set where author_account_id = $1 and state = 'applied'
          and (payload_json->>'limited' = 'true' or kind = 'relative.family_leave') order by created_at desc limit 40`, [accountId]),
      this.openSuggestions(accountId, me.personId),
    ]);
    const seen = new Set(view.changes.map(change => change.id));
    const changes = [...view.changes, ...authored.rows.filter(change => !seen.has(change.id))
      .map(({ id, kind }) => ({ id, relation: kind === 'relative.family_leave' ? 'إخراج قريب من عائلة ليست عائلته' : 'صلة بين عائلتين' }))];
    return { relatives: view.relatives, changes, pending, suggestions };
  }

  /** Owner's report (2026-11-24): «هل هي …؟» after a relative recorded in this tree joined through her own family. */
  private async openSuggestions(account: string, me: string, only?: string) {
    const rows = (await this.pool.query<{ id: string; node: string; candidate: string; name: string; family: string; gender: Gender }>(
      `select s.id, s.person_id as node, s.candidate_id as candidate, n.given as name, g.name as family, p.gender
         from family_link_suggestion s join person p on p.id = s.person_id and p.removed_at is null and p.account_id is null
         join person_name n on n.person_id = p.id
         join person m on m.id = s.candidate_id and m.removed_at is null and m.account_id is not null
         join kin_group g on g.id = s.family_id and g.archived_at is null and g.merged_into is null
         join membership ms on ms.person_id = m.id and ms.group_id = g.id and ms.status = 'active' and ms.basis = 'lineage'
        where s.account_id = $1 and s.answer is null and ($2::uuid is null or s.id = $2)
          and not exists (select from person_family_link l where l.person_id = s.person_id)
        order by s.created_at desc limit 20`, [account, only ?? null])).rows;
    if (!rows.length) return [];
    const kin = await this.kinship.engineFor(me);
    if (!kin) return [];
    const hidden = await hiddenFrom(this.pool, kin, me, rows.map(row => row.node));
    const protectedTargets = await this.hiddenMatches(this.pool, kin, me, account, rows.map(row => row.candidate));
    return rows.filter(row => kin.connected(me, row.node) && !hidden.has(row.node) && !protectedTargets.has(row.candidate))
      .map(row => ({ id: row.id, node: row.node, name: row.name, family: row.family, gender: row.gender, title: kin!.title(me, row.node) }));
  }

  /** «نعم، هي» adds the family reference of D-171 (reversible from the same page); «لا» closes the question. */
  async answerSuggestion(account: string, id: string, answer: unknown) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    if (answer !== 'yes' && answer !== 'no') throw bad('answer_invalid');
    const me = await personOfAccount(this.pool, account);
    if (!me || !(await this.openSuggestions(account, me.personId, id)).length) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const { rows: [row] } = await c.query<{ person_id: string; candidate_id: string; family_id: string }>(
        `select person_id, candidate_id, family_id from family_link_suggestion
          where id = $1 and account_id = $2 and answer is null for update`, [id, account]);
      if (!row) throw new NotFoundException({ error: 'not_found' });
      await c.query('update family_link_suggestion set answer = $2, answered_at = now() where id = $1', [id, answer]);
      if (answer === 'no') return { linked: false };
      await c.query('select id from person where id = $1 for update', [row.person_id]);
      if (!await this.editableConnection(c, row.person_id)) throw new ConflictException({ error: 'relative_family_unavailable' });
      // D-293: the member who joined there accepts the link (she or he is the other side).
      const src = (await c.query<{ given: string }>('select given from person_name where person_id = $1', [row.person_id])).rows[0];
      await fileLinkRequest(c, this.kinship, { author: account, person: row.person_id, family: row.family_id, candidate: row.candidate_id, relation: 'relative',
        typed: { given: src?.given ?? '', ancestors: [], family: null } });
      return { linked: false, linkRequest: true };
    });
  }

  saveFamilyReference(c: Db, account: string, person: string, family: string, matched: string | null, extra: Record<string, unknown> = {}) {
    return saveFamilyReference(c, account, person, family, matched, extra);
  }


  private async pendingLinks(account: string) {
    return (await this.pool.query<{ id: string; node: string; name: string; family: string; ancestors: string[] }>(
      `select cs.id, cs.payload_json->>'node' as node, n.given as name, n.family, n.ancestor_names as ancestors
         from change_set cs join person p on p.id::text = cs.payload_json->>'placeholder'
         join person_name n on n.person_id = p.id
        where cs.author_account_id = $1 and cs.state = 'applied' and p.removed_at is null and p.account_id is null
          and not (cs.payload_json ? 'matched')
          and not exists (select from person_family_link l where l.person_id = p.id)
          and not exists (select from family_link_request q where q.person_id = p.id and q.state = 'pending') -- D-293: asked, waiting
        order by cs.created_at desc limit 40`, [account])).rows;
  }

  private async editableConnection(c: Db, person: string) {
    return (await c.query<{
      node: string; family: string | null; ancestors: string[]; linkedFamily: string | null; matchedRecord: boolean;
    }>(
      `select p.id as node, n.family, n.ancestor_names as ancestors, g.name as "linkedFamily",
              exists (select from person target join membership m on m.person_id = target.id
                       where target.id = l.matched_person_id and target.removed_at is null
                         and m.group_id = g.id and m.status = 'active' and m.basis = 'lineage') as "matchedRecord"
         from person p join person_name n on n.person_id = p.id
         left join person_family_link l on l.person_id = p.id
         left join kin_group g on g.id = l.family_id and g.archived_at is null and g.merged_into is null
        where p.id = $1 and p.account_id is null and p.removed_at is null
          and not exists (
            select from membership m join kin_group family on family.id = m.group_id
             where m.person_id = p.id and m.status = 'active' and m.basis = 'lineage'
               and family.kind = 'family' and family.archived_at is null and family.merged_into is null
          )`, [person])).rows[0];
  }

  async resolveEditedConnection(account: string, person: string, b: Record<string, unknown>) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(person)) throw bad('person_invalid');
    const { me } = await this.access(account, person);
    if (me.personId === person) throw new ForbiddenException({ error: 'edit_in_profile' });
    const familyName = optionalNamePart(b.familyName);
    if (!familyName) throw bad('family_invalid');
    await this.limits.consume({ bucket: 'relative:match', max: 60, windowMinutes: 60 }, account);
    return tx(this.pool, async c => {
      const { rows: [source] } = await c.query<{ name: string; gender: Gender }>(
        `select n.given as name, p.gender from person p join person_name n on n.person_id = p.id
          where p.id = $1 and p.account_id is null and p.removed_at is null for update of p`, [person]);
      if (!source || !await this.editableConnection(c, person)) throw new ForbiddenException({ error: 'relative_family_unavailable' });
      const family = (await relativeFamilies(c, familyName, null)).find(row => row.id === b.familyId);
      if (!family) throw bad('family_invalid');
      let matchedPerson: string | null = null;
      if (b.familyOnly !== true) {
        const typed = this.connectionAncestors(b.ancestors);
        const me = await personOfAccount(c, account);
        const kin = me && await this.kinship.engineFor(me.personId);
        if (!me || !kin) throw new ConflictException({ error: 'relative_match_missing' });
        const match = await matchRelative(c, person, family.id, source.gender, source.name, typed,
          ids => this.hiddenMatches(c, kin, me.personId, account, ids), account);
        if (match.kind === 'ambiguous') throw new ConflictException({ error: 'relative_ask_name', ask: match.next });
        // D-293: absent and protected answer the same; the request below is matched privately.
        if (match.kind === 'none' && b.link !== true) return { matched: false };
        matchedPerson = match.kind === 'one' ? match.person.id
          : await findLinkCandidate(c, person, family.id, source.gender, { given: source.name, ancestors: typed, family: family.name }, account);
        if (b.link !== true) return { matched: true };
        const gated = await this.gov.gate(account, 'relatives.familyConnection', [person, b], [{ category: 'name_completion', target: person }],
          { action: 'family_connection', name: await this.label(person), family: familyName }, c);
        if (gated) return gated;
        // D-293 (owner, 2026-12-13): linking to a record in another family needs that family's acceptance.
        await fileLinkRequest(c, this.kinship, { author: account, person, family: family.id, candidate: matchedPerson, relation: 'relative',
          typed: { given: source.name, ancestors: typed, family: family.name } });
        return { matched: false, linkRequest: true };
      }
      if (b.link !== true) return { matched: false };
      const gated = await this.gov.gate(account, 'relatives.familyConnection', [person, b], [{ category: 'name_completion', target: person }],
        { action: 'family_connection', name: await this.label(person), family: familyName }, c);
      if (gated) return gated;
      // The family alone (its name, no person in its tree) is this tree's own fact and is saved directly.
      await this.saveFamilyReference(c, account, person, family.id, null);
      return { matched: false };
    });
  }

  /**
   * Owner's note of 2026-11-24: an import saved wives, husbands and others from outside the family inside it. The lineage
   * family of an unclaimed relative who has no father in that family can be ended, so his or her own family is then
   * linked from the same editor (D-171). His record, relations and rights stay; the change is logged and can be undone.
   */
  private async leavableFamily(c: Db, person: string) {
    return (await c.query<{ group_id: string; name: string }>(
      `select g.id as group_id, g.name from membership m join kin_group g on g.id = m.group_id
         join person p on p.id = m.person_id
        where m.person_id = $1 and m.basis = 'lineage' and m.status = 'active' and g.kind = 'family'
          and g.archived_at is null and g.merged_into is null and p.account_id is null and p.removed_at is null
          and not exists (
            select from relation r join person_record fr on fr.id = r.from_record join person_record cr on cr.id = r.to_record
              join person f on f.id = fr.person_id join membership fm on fm.person_id = f.id and fm.group_id = g.id and fm.basis = 'lineage'
             where r.type = 'PARENT_OF' and r.status in ('confirmed', 'unconfirmed') and cr.person_id = $1 and f.gender = 'm' and f.removed_at is null)
        order by g.id limit 1`, [person])).rows[0] ?? null;
  }

  async leaveFamily(account: string, person: string) {
    if (!isId(person)) throw bad('person_invalid');
    const { me } = await this.access(account, person);
    if (me.personId === person) throw new ForbiddenException({ error: 'edit_in_profile' });
    return tx(this.pool, async c => {
      const { rows: [row] } = await c.query('select id from person where id = $1 and account_id is null and removed_at is null for update', [person]);
      if (!row) throw new ConflictException({ error: 'registered_member' });
      const family = await this.leavableFamily(c, person);
      if (!family) throw new ConflictException({ error: 'family_by_lineage' });
      // Which family a non-lineage relative belongs to is her affiliation, a completion name rule (D-217), not a kinship link.
      const gated = await this.gov.gate(account, 'relatives.leaveFamily', [person], [{ category: 'name_completion', target: person }],
        { action: 'leave_family', name: await this.label(person), family: family.name }, c);
      if (gated) return gated;
      await c.query(`delete from membership where person_id = $1 and group_id = $2 and basis = 'lineage'`, [person, family.group_id]);
      const id = await changeSet(c, account, 'relative.family_leave', { person, group: family.group_id, family: family.name }, 'normal', 'applied', family.group_id);
      await c.query('update change_set set target_person_id = $2 where id = $1', [id, person]);
      return { id, family: family.name };
    });
  }

  private connectionAncestors(value: unknown) {
    const input = Array.isArray(value) ? value.slice(0, 10).map(optionalNamePart) : [];
    const typed: string[] = [];
    for (const name of input) { if (!name) break; typed.push(name); }
    if (!typed.length) throw new ConflictException({ error: 'relative_ask_name', ask: 2 });
    return typed;
  }

  async resolveConnection(account: string, id: string, b: Record<string, unknown>) {
    if (!isId(id)) throw bad('person_invalid');
    const { rows: [pending] } = await this.pool.query<{ person: string; family: string }>(
      `select p.id as person, n.family from change_set cs
         join person p on p.id::text = cs.payload_json->>'placeholder'
         join person_name n on n.person_id = p.id
        where cs.id = $1 and cs.author_account_id = $2 and cs.state = 'applied'
          and not (cs.payload_json ? 'matched') and p.removed_at is null and p.account_id is null`, [id, account]);
    if (!pending) throw new NotFoundException({ error: 'not_found' });
    return this.resolveEditedConnection(account, pending.person, { ...b, familyName: pending.family });
  }

  async undoConnection(accountId: string, id: string) {
    if (!isId(id)) throw bad('person_invalid');
    return tx(this.pool, async c => {
      const { rows: [left] } = await c.query<{ person: string; group: string }>(
        `select payload_json->>'person' as person, payload_json->>'group' as group from change_set
          where id = $1 and author_account_id = $2 and kind = 'relative.family_leave' and state = 'applied' for update`, [id, accountId]);
      if (left) {
        // Her own family linked since then is undone first (it is its own change, listed with the others).
        if ((await c.query('select from person_family_link where person_id = $1', [left.person])).rowCount) throw new ConflictException({ error: 'relative_relink_changed' });
        await c.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing`, [left.person, left.group]);
        await c.query("update change_set set state = 'reverted' where id = $1", [id]);
        await recordRevert(c, id, accountId);
        return { ok: true };
      }
      const { rows: [reference] } = await c.query<{ person_id: string; previous: string | null }>(
        `select f.person_id, cs.payload_json->>'previous' as previous
           from person_family_link f join change_set cs on cs.id = f.change_set_id
           join person p on p.id = f.person_id
          where cs.id = $1 and cs.author_account_id = $2 and cs.kind = 'relative.family_reference'
            and cs.state = 'applied' for update of p`, [id, accountId]);
      if (reference) {
        const removed = await c.query('delete from person_family_link where change_set_id = $1', [id]);
        if (!removed.rowCount) throw new NotFoundException({ error: 'not_found' });
        await c.query("update change_set set state = 'reverted' where id = $1", [id]);
        await recordRevert(c, id, accountId);
        if (reference.previous) {
          const restored = await c.query(
            `insert into person_family_link (person_id, family_id, matched_person_id, change_set_id)
             select $1, g.id, (cs.payload_json->>'matched')::uuid, cs.id
               from change_set cs join kin_group g on g.id = (cs.payload_json->>'family')::uuid
              where cs.id = $2 and cs.kind = 'relative.family_reference' and cs.state = 'reverted'
                and g.archived_at is null and g.merged_into is null`, [reference.person_id, reference.previous]);
          if (restored.rowCount) await c.query("update change_set set state = 'applied' where id = $1", [reference.previous]);
        }
        return { ok: true };
      }
      const change = await c.query<{ relinked: string[] | null }>(
        `select payload_json->'relinkedRelations' as relinked from change_set where id = $1 and author_account_id = $2
          and kind <> 'relative.family_reference'
          and state = 'applied' and payload_json->>'limited' = 'true' for update`, [id, accountId]);
      if (!change.rowCount) throw new NotFoundException({ error: 'not_found' });
      const { rows: [previous] } = await c.query<{ record_id: string; from_person_id: string }>(
        `select il.record_id, il.from_person_id from identity_link il join person_record pr on pr.id = il.record_id
          where il.change_set_id = $1 and il.state = 'applied' and il.reason = 'relative matched after addition'
          for update of il, pr`, [id]);
      if (previous) {
        const relinked = change.rows[0]!.relinked;
        const current = await c.query<{ id: string; original: boolean; limited_family_link: boolean }>(
          `select id, change_set_id is not distinct from $2 as original, limited_family_link
             from relation where from_record = $1 or to_record = $1 for update`,
          [previous.record_id, id]);
        if (relinked ? current.rows.length !== relinked.length
          || current.rows.some(link => !link.limited_family_link || !relinked.includes(link.id))
          : current.rows.some(link => !link.original)) throw new ConflictException({ error: 'relative_relink_changed' });
        await c.query('update person_record set person_id = $2 where id = $1', [previous.record_id, previous.from_person_id]);
        await c.query('update person set removed_at = null, removed_by = null where id = $1', [previous.from_person_id]);
        await c.query("update identity_link set state = 'reverted', reverted_at = now(), reverted_by = $2 where change_set_id = $1 and state = 'applied'", [id, accountId]);
        await c.query(`update relation set limited_family_link = false
                        where case when $2::uuid[] is null then change_set_id = $1 else id = any($2) end`,
          [id, relinked]);
        await refreshComponents(c, [previous.from_person_id]);
        await c.query("update change_set set payload_json = payload_json - 'matched' - 'limited' - 'relinkedRelations' where id = $1", [id]);
        await recordRevert(c, id, accountId);
        return { ok: true };
      }
      await c.query('delete from relation where change_set_id = $1 and limited_family_link', [id]);
      await c.query("update change_set set state = 'reverted' where id = $1", [id]);
      await recordRevert(c, id, accountId);
      return { ok: true };
    });
  }

  /** The viewer and the node; the node must be one of his verified relatives (or himself). */
  async access(accountId: string, nodeId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    if (!/^[0-9a-f-]{36}$/.test(nodeId) || !(await this.kinship.connected(me.personId, nodeId))) throw new NotFoundException({ error: 'not_found' });
    const kin = (await this.kinship.engineFor(me.personId))!;
    if (!(await isInScope(this.pool, kin, me.personId, nodeId, { allowUnattachedFamilyNodes: true }))) {
      throw new NotFoundException({ error: 'not_found' });
    }
    if ((await hiddenFrom(this.pool, kin, me.personId, [nodeId])).size) throw new NotFoundException({ error: 'not_found' }); // D-101
    return { me, kin };
  }

  /**
   * D-104: a relative's facts (alive or deceased, birth and death years). Any verified relative who may see the person
   * changes them while the person has not joined; a joined member keeps his own (he edits them in his profile), except
   * that a close relative may record his death. Every change is logged with what it replaced.
   */
  /**
   * D-307: the facts of one of his own entries outside his tree (only he entered it, it has not joined) open to him, as
   * «جودة البيانات» lists them; anything else goes through the usual access (his tree, its scope, D-101).
   */
  private async factsAccess(accountId: string, nodeId: string) {
    try {
      return { ...(await this.access(accountId, nodeId)), apart: false };
    } catch (e) {
      if (!(e instanceof NotFoundException) || !/^[0-9a-f-]{36}$/.test(nodeId)) throw e;
      const me = await personOfAccount(this.pool, accountId);
      if (!me || await this.kinship.connected(me.personId, nodeId) || !(await ownApartEntry(this.pool, accountId, nodeId))) throw e;
      return { me, kin: (await this.kinship.engineFor(me.personId))!, apart: true };
    }
  }

  async getFacts(accountId: string, nodeId: string, adminFamilyId?: string, c: Db = this.pool) {
    const access = adminFamilyId === undefined ? await this.factsAccess(accountId, nodeId) : null;
    if (adminFamilyId !== undefined) await requireAdminFamilyPerson(c, adminFamilyId, nodeId);
    const own = nodeId === access?.me.personId;
    const p = (await c.query<{ life_status: string; account_id: string | null; birth_calendar: string | null; birth_year: number | null; death_calendar: string | null; death_year: number | null; given: string; family: string | null; kunya: string | null; nickname: string | null; city: string | null; city_id: number | null; phone_e164: string | null }>(
      `select p.life_status, p.account_id, p.birth_calendar, p.birth_year, p.death_calendar, p.death_year, n.given, n.family, n.kunya, n.nickname, p.city, p.city_id, p.phone_e164
         from person p join person_name n on n.person_id = p.id where p.id = $1`, [nodeId])).rows[0]!;
    if (!p) throw new NotFoundException({ error: 'not_found' });
    const registered = !!p.account_id && !!access && !own;
    return {
      life: p.life_status,
      birth: p.birth_year && p.birth_calendar && !registered ? { calendar: p.birth_calendar, year: p.birth_year } : null,
      death: p.death_year && p.death_calendar ? { calendar: p.death_calendar, year: p.death_year } : null,
      // Owner's note 14: the name parts of someone who has not joined can be corrected too (a member keeps his own).
      names: !registered && !own ? { given: p.given, family: p.family, kunya: p.kunya, nickname: p.nickname } : null,
      // Owner note 2026-12-16: a person with a father in the tree takes the family from him, so the edit form hides the field.
      familyFromFather: !registered && !own ? (await c.query(
        `select from relation r join person_record fr on fr.id = r.from_record join person_record cr on cr.id = r.to_record
           join person f on f.id = fr.person_id
          where r.type = 'PARENT_OF' and r.status in ('confirmed', 'unconfirmed') and cr.person_id = $1
            and f.gender = 'm' and f.removed_at is null limit 1`, [nodeId])).rowCount! > 0 : false,
      // Owner's note (2026-11-18): the city of someone who has not joined, as for a member's own profile.
      city: !registered && !own ? cityLabel(p.city, p.city_id) : null,
      citySelection: !registered && !own ? storedCity(p.city, p.city_id) : null,
      // What this viewer may change.
      ...(access ? {} : { phone: p.phone_e164 }),
      ...(!registered && !own && access && !access.apart ? { familyConnection: await this.editableConnection(c, nodeId) ?? null } : {}),
      // Owner's note of 2026-11-24: saved in a family that is not his by lineage (no father there): it can be changed.
      ...(!registered && !own && access && !access.apart ? { familyLeave: (await this.leavableFamily(c, nodeId))?.name ?? null } : {}),
      // D-218: a member's death is recorded by himself, a first-degree blood relative, or the moderator (admin path).
      can: own ? 'own' : !registered ? 'all' : (access?.kin.degree(nodeId, access.me.personId) ?? 99) <= 1 ? 'death' : 'none',
    };
  }

  async setFacts(accountId: string, nodeId: string, b: Record<string, unknown>, adminFamilyId?: string) {
    const memberFacts = adminFamilyId === undefined ? await this.getFacts(accountId, nodeId) : null;
    const pending = await tx(this.pool, async c => {
      if (adminFamilyId !== undefined) await requireAdminFamilyPerson(c, adminFamilyId, nodeId, true);
      const f = memberFacts ?? await this.getFacts(accountId, nodeId, adminFamilyId, c);
      if (f.can === 'none' || f.can === 'own') throw new ConflictException({ error: f.can === 'own' ? 'edit_in_profile' : 'registered_member' });
      const life = b.life;
      if (!['alive', 'deceased', 'unknown'].includes(life as string)) throw bad('life_invalid');
      if (f.can === 'death' && life !== 'deceased') throw new ConflictException({ error: 'registered_member' });
      const birth = f.can === 'all' && (adminFamilyId === undefined || 'birth' in b) ? parseYear(b.birth) : undefined;
      const death = life !== 'deceased' ? null : (adminFamilyId === undefined || 'death' in b) ? parseYear(b.death) : undefined;
      const n = f.can === 'all' && b.names && typeof b.names === 'object' ? b.names as Record<string, unknown> : null;
      const given = n && n.given !== undefined ? cleanName({ given: n.given })?.given : undefined;
      if (n && n.given !== undefined && !given) throw bad('name_invalid');
      const family = n ? optionalNamePart(n.family) : undefined, kunya = n ? optionalNamePart(n.kunya) : undefined, nickname = n ? optionalNamePart(n.nickname) : undefined;
      let city: { id: number; label: string } | null | undefined;
      if (f.can === 'all' && (b.cityId !== undefined || b.city !== undefined)) {
        const clear = b.cityId === null || (b.cityId === undefined && (b.city === null || (typeof b.city === 'string' && !b.city.trim())));
        city = clear ? null : requireCity(b.cityId, b.city);
      }
      const born = birth === undefined ? f.birth : birth;
      const died = death === undefined ? f.death : death;
      if (born && died && greg(died) < greg(born)) throw bad('death_before_birth');
      let phone: string | null | undefined;
      if (adminFamilyId !== undefined && 'phone' in b) {
        phone = b.phone === null || b.phone === '' ? null : typeof b.phone === 'string' ? toE164(b.phone) : null;
        if (!phone && b.phone !== null && b.phone !== '') throw bad('phone_invalid');
      }
      // #152: what this save really changes, each part under its own rule; the strictest governs the whole save (§2).
      if (adminFamilyId === undefined && f.can === 'all') {
        const effects: Effect[] = [];
        const changes: { field: string; before: string | null; after: string | null }[] = [];
        const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
        const yr = (d: { year: number; calendar: string } | null | undefined) => (d ? `${d.year}${d.calendar === 'greg' ? 'م' : 'هـ'}` : null);
        const LIFE: Record<string, string> = { alive: 'حي', deceased: 'متوفى', unknown: 'غير معروف' };
        if (life !== f.life) {
          // From «غير معروف» to a first known status is ordinary; any other status change is sensitive (D-218).
          effects.push({ category: f.life === 'unknown' ? 'status_first' : 'status_sensitive', target: nodeId });
          changes.push({ field: 'الحالة', before: LIFE[f.life] ?? null, after: LIFE[life as string] ?? null });
        }
        const was = f.names;
        const nameParts: [string, string | null | undefined, string | null | undefined][] = [
          ['الاسم', given, was?.given], ['العائلة', family, was?.family], ['الكنية', kunya, was?.kunya], ['اللقب', nickname, was?.nickname]];
        let named = false;
        for (const [field, now, old] of nameParts) if (now !== undefined && (now ?? null) !== (old ?? null)) { named = true; changes.push({ field, before: old ?? null, after: now ?? null }); }
        if (named) effects.push({ category: await this.paternal(nodeId) ? 'name_paternal' : 'name_completion', target: nodeId });
        let ordinary = false;
        if (birth !== undefined && !same(birth, f.birth)) { ordinary = true; changes.push({ field: 'الميلاد', before: yr(f.birth as never), after: yr(birth) }); }
        if (city !== undefined && (city?.label ?? null) !== (f.city ?? null)) { ordinary = true; changes.push({ field: 'المدينة', before: f.city ?? null, after: city?.label ?? null }); }
        if (life === 'deceased' && death !== undefined && !same(death, f.death)) {
          if (f.life === 'deceased') ordinary = true; // the date alone, the status unchanged (D-218)
          changes.push({ field: 'الوفاة', before: yr(f.death as never), after: yr(death) });
        }
        if (ordinary) effects.push({ category: 'facts', target: nodeId });
        const gated = await this.gov.gate(accountId, 'relatives.setFacts', [nodeId, b], effects, { action: 'facts', name: await this.label(nodeId), changes }, c);
        if (gated) return gated;
      }
      const before = (await c.query('select life_status, birth_calendar, birth_year, death_calendar, death_year, city, city_id from person where id = $1 for update', [nodeId])).rows[0];
      if (city !== undefined) await c.query('update person set city = $2, city_id = $3 where id = $1', [nodeId, city?.label ?? null, city?.id ?? null]);
      if (birth !== undefined) await c.query('update person set birth_calendar = $2, birth_year = $3, birth_precision = $4 where id = $1', [nodeId, birth?.calendar ?? null, birth?.year ?? null, birth ? 'year' : null]);
      if (phone !== undefined) await c.query('update person set phone_e164 = $2 where id = $1', [nodeId, phone]);
      if (death === undefined) await c.query('update person set life_status = $2 where id = $1', [nodeId, life]);
      else await c.query('update person set life_status = $2, death_calendar = $3, death_year = $4, death_precision = $5 where id = $1',
        [nodeId, life, death?.calendar ?? null, death?.year ?? null, death ? 'year' : null]);
      const namesBefore = n ? (await c.query('select given, family, kunya, nickname from person_name where person_id = $1', [nodeId])).rows[0] : undefined;
      if (n) {
        await c.query(`update person_name set given = coalesce($2, given), search_key = coalesce($3, search_key),
                         family = case when $4::boolean then $5 else family end, kunya = case when $6::boolean then $7 else kunya end,
                         nickname = case when $8::boolean then $9 else nickname end where person_id = $1`,
          [nodeId, given ?? null, given ? normalizeName(given) : null, family !== undefined, family ?? null, kunya !== undefined, kunya ?? null, nickname !== undefined, nickname ?? null]);
      }
      const cs = await changeSet(c, accountId, 'person.facts', { person: nodeId, before: { ...before, names: namesBefore }, after: { life_status: life, birth, death, ...(city !== undefined ? { city: city?.label ?? null, city_id: city?.id ?? null } : {}), names: n ? { given, family, kunya, nickname } : undefined } });
      await c.query('update change_set set target_person_id = $2 where id = $1', [cs, nodeId]);
      if (adminFamilyId !== undefined) await this.roles.audit(c, accountId, 'admin.person_facts', `person:${nodeId}`,
        { family: adminFamilyId, reason: b.reason, phoneChanged: phone !== undefined });
      await this.gov.recordDomainEffect(c, 'relatives.setFacts');
      return null;
    });
    if (pending) return pending;
    return this.getFacts(accountId, nodeId, adminFamilyId);
  }

  /**
   * Owner's note 23: the links around the new person are asked, never assumed: a mother added to someone whose father is
   * recorded is (by default) that father's wife; a wife added to a man with children is asked which of them are hers; a
   * brother is asked whether he has the same mother. Optional details (nickname, kunya, birth and death years, note 14).
   */
  async add(accountId: string, nodeId: string, kindIn: unknown, nameIn: unknown, aliveIn: unknown, otherParentIn?: unknown, optsIn?: unknown, run: AddRun = {}) {
    const dry = run.dry === true;
    const opts = (optsIn && typeof optsIn === 'object' ? optsIn : {}) as Record<string, unknown>;
    const smart = opts.match === 'search' || opts.match === 'link' || opts.match === 'new';
    if (!RELATIONS.includes(kindIn as RelationKind)) throw bad('relation_invalid');
    const kind = kindIn as RelationKind;
    const name = cleanName(nameIn as Record<string, unknown>);
    if (!name) throw bad('name_invalid');
    const life = aliveIn === true ? 'alive' : aliveIn === false ? 'deceased' : 'unknown';
    await assertPendingAdd(this.pool, accountId, nodeId, kind); // D-272: a waiting lineage claim adds only a spouse or children
    const { kin } = await this.access(accountId, nodeId);
    const nodeGender: Gender = kin.male(nodeId) ? 'm' : 'f';
    const gender: Gender = ['father', 'brother', 'son', 'husband'].includes(kind) ? 'm' : 'f';
    if (kind === 'husband' && nodeGender !== 'f') throw bad('relation_invalid');
    if (kind === 'wife' && nodeGender !== 'm') throw bad('relation_invalid');
    const father = kin.parents(nodeId).find(p => kin.male(p));
    const mother = kin.parents(nodeId).find(p => !kin.male(p));
    if (kind === 'father' && father) throw new ConflictException({ error: 'father_exists' });
    if (kind === 'mother' && mother) throw new ConflictException({ error: 'mother_exists' });
    if ((kind === 'brother' || kind === 'sister') && !father && !mother) throw new ConflictException({ error: 'parent_missing' });
    const otherParent = typeof otherParentIn === 'string' && otherParentIn ? otherParentIn : null;
    if (otherParent && (!['son', 'daughter'].includes(kind) || !kin.marriages(nodeId).some(m => m.spouse === otherParent))) throw bad('other_parent_invalid');
    // A mother added while the father is known (or a father while the mother is known): the older flow assumed the pair
    // unless told otherwise. The current sheet (owner, 2026-11-24: «اذا اضفت أم يسألني عن الاب واذا اب يسألني عن الام»)
    // asks every time and sends the answer; nothing is assumed, so the question must be answered.
    const pairAsked = smart && ((kind === 'mother' && !!father) || (kind === 'father' && !!mother));
    if (pairAsked && typeof opts.spouseOfParent !== 'boolean') throw bad('pair_unanswered');
    const linkParents = smart && (kind === 'mother' || kind === 'father') ? opts.spouseOfParent === true : opts.spouseOfParent !== false;
    // A wife's children among her husband's children who have no mother recorded; a husband's among her children who
    // have no father recorded (owner, 2026-11-24). Only the ones ticked: none is assumed (D-112).
    const kids = (kind === 'wife' || kind === 'husband') && Array.isArray(opts.children) ? [...new Set(opts.children.filter(isId))] : [];
    for (const k of kids) {
      if (!kin.children(nodeId).includes(k) || kin.parents(k).some(p => kind === 'wife' ? !kin.male(p) : kin.male(p))) throw bad('child_invalid');
    }
    // A brother or sister: the same mother (default), another wife of the father, or the mother unknown.
    const sibMother = opts.siblingMother;
    if (sibMother !== undefined && sibMother !== 'same' && sibMother !== 'unknown' && !(isId(sibMother) && father && kin.marriages(father).some(m => m.spouse === sibMother))) throw bad('mother_invalid');
    // #260 REC-14 (F3-07, #234 C02/C03): a shared parent is never assumed. In the current flows (single, batch, profile)
    // a brother or sister states, for each recorded parent, whether that parent is shared; without it nothing is written.
    if (smart && (kind === 'brother' || kind === 'sister') && ((father && typeof opts.shareFather !== 'boolean') || (mother && sibMother === undefined))) {
      throw bad('parent_choice_required');
    }
    const birth = parseYear(opts.birth);
    const death = life === 'deceased' ? parseYear(opts.death) : null;
    if (birth && death && greg(death) < greg(birth)) throw bad('death_before_birth');
    const kunya = optionalNamePart(opts.kunya) ?? null, nickname = optionalNamePart(opts.nickname) ?? null;
    // D-133 (owner, 2026-11-18): the same wife was added four times, once as the mother of each son, so each son had his
    // own copy of her. Before adding, look among the people this one could be (the father's wives for a mother, my
    // wives, my children, my siblings) for the same name; if found, ask instead of adding a copy.
    // Review 2026-11-24: the matching flow (D-169) had dropped this check, so the same wife could be added twice again.
    if (opts.match !== 'link' && opts.sameNameOk !== true) {
      const pool = kind === 'mother' ? (father ? kin.marriages(father).map(m => m.spouse) : [])
        : kind === 'wife' || kind === 'husband' ? kin.marriages(nodeId).map(m => m.spouse)
        : kind === 'son' || kind === 'daughter' ? kin.children(nodeId)
        : kind === 'brother' || kind === 'sister' ? [...new Set([father, mother].filter((x): x is string => !!x).flatMap(par => kin.children(par)))].filter(x => x !== nodeId)
        : [];
      const same = pool.filter(x => kin.male(x) === (gender === 'm'));
      if (same.length) {
        const hits = (await this.pool.query<{ person_id: string }>(
          `select pn.person_id from person_name pn join person p on p.id = pn.person_id
            where pn.person_id = any($1::uuid[]) and pn.search_key = $2 and p.removed_at is null
            order by p.created_at, p.id`,
          [same, normalizeName(name.given)])).rows;
        if (hits.length) {
          const hitIds = hits.map(h => h.person_id);
          const viewerId = (await personOfAccount(this.pool, accountId))!.personId;
          const hidden = await hiddenFrom(this.pool, kin, viewerId, hitIds);
          const visibleHit = hits.find(h => !hidden.has(h.person_id));
          if (visibleHit) {
            throw new ConflictException({ error: 'same_name', personId: visibleHit.person_id, hidden: false });
          }
        }
      }
    }
    // A relative with this name already linked to this person from another family is not added again as a copy.
    if (opts.match !== 'link' && kind !== 'brother' && kind !== 'sister') {
      const { rows: matches } = await this.pool.query<{ id: string }>(
        `select distinct other.id from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
           join person other on other.id = case when a.person_id = $1 then b.person_id else a.person_id end
           join person_name n on n.person_id = other.id
          where r.limited_family_link and r.status = 'confirmed' and (a.person_id = $1 or b.person_id = $1)
            and other.removed_at is null and other.gender = $2 and n.search_key = $3
            and r.type = $4 and (r.type = 'SPOUSE_OF' or (case when $5 then b.person_id else a.person_id end) = $1)`,
        [nodeId, gender, normalizeName(name.given), kind === 'wife' || kind === 'husband' ? 'SPOUSE_OF' : kind === 'milk_mother' ? 'NURSED_BY' : 'PARENT_OF',
          kind === 'father' || kind === 'mother']);
      if (matches.length) {
        const me = await personOfAccount(this.pool, accountId);
        if (me) {
          const { visibleNames } = await limitedRelatives(this.pool, me.personId, accountId);
          const seen = matches.find(match => visibleNames.has(match.id));
          if (seen) throw await this.alreadyLinked(accountId, kin, seen.id, true);
        }
      }
    }
    if (smart && opts.match !== 'new' && !run.skipLimit) await this.limits.consume({ bucket: 'relative:match', max: 60, windowMinutes: 60 }, accountId);
    return (dry ? readOnlyTx : tx)(this.pool, async c => {
      if (smart && !dry) await c.query('select id from person where id = $1 and removed_at is null for update', [nodeId]);
      const rec = async (personId: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0]!.id;
      const node = await rec(nodeId);
      const nodeGroup = await lineageGroup(c, nodeId);
      const sibling = kind === 'brother' || kind === 'sister';
      const sharedFather = sibling && (!smart || opts.shareFather !== false) ? father : undefined;
      const child = kind === 'son' || kind === 'daughter';
      const paternal = kind === 'father' || (child && nodeGender === 'm') || !!sharedFather || (child && nodeGender === 'f' && !!otherParent);
      const inherited = sharedFather ?? (child && nodeGender === 'f' ? otherParent : null);
      let groupId = smart
        ? paternal ? (inherited ? await lineageGroup(c, inherited) ?? (child ? null : nodeGroup) : nodeGroup) : null
        : (child && nodeGender === 'm') || sibling || kind === 'father' ? nodeGroup : null;
      const inferred = paternal && groupId !== null;
      if (smart && sibling && !sharedFather && (!mother || sibMother === 'unknown')) throw bad('parent_missing');
      let matchGroup = groupId;
      let possibleFamily = false;
      if (smart && !inferred && isId(opts.familyId)) {
        if (name.family) {
          const selected = (await relativeFamilies(c, name.family, nodeGroup)).find(f => f.id === opts.familyId);
          if (!selected) throw bad('family_invalid');
          matchGroup = selected.id;
          // A new entry for another tree is local until someone adds it there.
          if (selected.home) groupId = selected.id;
          name.family = selected.name;
        } else {
          // F3-10: selecting a candidate family without name.family never leaks its name and only matches when directory-visible with a typed father.
          const fam = (await c.query<{ id: string; visible: boolean }>(
            `select g.id,
                    (g.id = $2 or exists (select from membership m join person p on p.id = m.person_id
                      where m.group_id = g.id and m.status = 'active' and m.basis = 'lineage' and p.removed_at is null)) as visible
               from kin_group g
              where g.id = $1 and g.kind = 'family' and g.merged_into is null and g.archived_at is null`,
            [opts.familyId, nodeGroup],
          )).rows[0];
          if (!fam) throw bad('family_invalid');
          if (fam.id === nodeGroup) {
            matchGroup = fam.id;
            groupId = fam.id;
          } else {
            matchGroup = fam.visible ? fam.id : null;
            possibleFamily = true;
          }
        }
      }
      // D-293 (owner, 2026-12-13): a link into another family's tree needs acceptance from both sides. The record is added
      // in this tree and a link request goes to the other family; whether a matching record exists there is never told.
      const linkFamily = smart && !inferred && isId(opts.familyId) && opts.familyId !== nodeGroup && opts.match !== 'new' ? opts.familyId : null;
      let linkCandidate: string | null = null;
      // A selected external tree must resolve to a visible record. A surname alone is
      // local metadata, but forcing a new record cannot bypass a known external tree.
      const externalTree = !inferred && isId(opts.familyId) && opts.familyId !== nodeGroup;
      const matchingFamilies = !inferred && !isId(opts.familyId) && opts.match === 'new' && name.family
        ? await relativeFamilies(c, name.family, nodeGroup)
        : [];
      const forcingExternalCopy = matchingFamilies.length > 0 && !matchingFamilies.some(family => family.home);
      if (forcingExternalCopy || (externalTree && (!smart || opts.match === 'new' || (!matchGroup && !linkFamily)))) {
        throw new ConflictException({ error: 'relative_match_missing' });
      }
      if (groupId && (smart || !name.family)) name.family = (await c.query<{ name: string }>('select name from kin_group where id = $1', [groupId])).rows[0]!.name;
      const ancestors = [name.father, name.grandfather, ...(Array.isArray(opts.ancestors) ? opts.ancestors.slice(0, 8).map(value => optionalNamePart(value) ?? '') : [])]
        .slice(0, 10);
      const incomplete = ancestors.findIndex(value => !value);
      const typed = ancestors.slice(0, incomplete < 0 ? ancestors.length : incomplete) as string[];
      // Owner reports 2026-12-17: a son, daughter, brother or sister is added under parents already known. A record with
      // another father or mother is not him (that link would be refused), and the known father's name is never asked.
      const sibMom = sibMother === 'unknown' ? null : isId(sibMother) ? sibMother : mother;
      const parents = (child ? [nodeId, otherParent] : sibling ? [sharedFather, sibMom] : []).filter((x): x is string => isId(x));
      if (smart && !typed.length && parents.length) {
        const known = (await c.query<{ given: string }>(
          `select n.given from person p join person_name n on n.person_id = p.id where p.id = any($1::uuid[]) and p.gender = 'm' limit 1`,
          [parents])).rows[0]?.given;
        if (known) typed.push(known);
      }
      let existing: { id: string; component: string | null } | null = null;
      let limited = false;
      // A link request carries at least the father's name, so the other family can tell who is meant.
      if (linkFamily && !typed.length) throw new ConflictException({ error: 'relative_ask_name', ask: 2 });
      if (smart && opts.match !== 'new') {
        const { rows: [owner] } = await c.query<{ component_id: string; member: boolean }>(
          `select p.component_id, exists (select from membership m where m.person_id = p.id and m.group_id = $2) as member
             from person p where p.id = $1`, [nodeId, matchGroup]);
        if (matchGroup && !owner?.member && !inferred && !possibleFamily && !typed.length) throw new ConflictException({ error: 'relative_ask_name', ask: 2 });
        if (possibleFamily && !typed.length) {
          if (opts.match === 'link' && !linkFamily) throw new ConflictException({ error: 'relative_match_missing' });
        } else {
          const me = (await personOfAccount(c, accountId))!.personId;
          const result = await matchRelative(
            c, nodeId, matchGroup, gender, name.given, typed,
            ids => this.hiddenMatches(c, kin, me, accountId, ids), accountId, parents,
          );
          if (result.kind === 'ambiguous') throw new ConflictException({ error: 'relative_ask_name', ask: result.next });
          if (result.kind === 'one' && linkFamily && result.person.component !== owner?.component_id) {
            // Another family's record, visible or not: asked, never linked directly (D-293).
            if (!typed.length) throw new ConflictException({ error: 'relative_ask_name', ask: 2 });
            linkCandidate = result.person.id;
            // Already linked to this record (an earlier direct link or accepted request): nothing to ask again.
            const pr = await rec(linkCandidate);
            const pair: ['PARENT_OF' | 'SPOUSE_OF', string, string] | null = kind === 'wife' ? ['SPOUSE_OF', node, pr] : kind === 'husband' ? ['SPOUSE_OF', pr, node]
              : kind === 'father' || kind === 'mother' ? ['PARENT_OF', pr, node] : child ? ['PARENT_OF', node, pr] : null;
            if (pair && await this.checkExistingLink(c, ...pair)) throw await this.alreadyLinked(accountId, kin, linkCandidate, true);
          } else if (result.kind === 'one') {
            limited = result.person.component !== owner?.component_id;
            if (limited && !typed.length) throw new ConflictException({ error: 'relative_ask_name', ask: 2 });
            if (opts.match !== 'link' && !dry) throw new ConflictException({ error: 'relative_match_found' });
            existing = result.person;
          } else if (linkFamily) {
            // None the member may see: the request still goes, matched privately (a woman hidden by D-101 is found here).
            linkCandidate = await findLinkCandidate(c, nodeId, linkFamily, gender, { given: name.given, ancestors: typed, family: name.family ?? null }, accountId);
          } else if (opts.match === 'link' || (matchGroup && !owner?.member && !inferred && !possibleFamily)) {
            throw new ConflictException({ error: 'relative_match_missing' });
          }
        }
      }
      if (externalTree && !existing && !linkFamily) throw new ConflictException({ error: 'relative_match_missing' });
      const linkRequest = !!linkFamily && !existing;
      if (existing) {
        const { rows: [target] } = await c.query<{ component_id: string }>(
          `select component_id from person where id = $1 and removed_at is null${dry ? '' : ' for update'}`, [existing.id]);
        if (!target || target.component_id !== existing.component) throw new ConflictException({ error: 'relative_match_missing' });
      }
      // Only this single local write has complete anonymous decision context.
      const decision: Effect['decision'] = !existing && !otherParent && nodeGender === 'm' && groupId && groupId === nodeGroup && (kind === 'son' || kind === 'daughter')
        ? { family: groupId, action: kind === 'son' ? 'new_son' : 'new_daughter' }
        : undefined;
      // #152: the family's rule for this addition (D-217: father, son and brother are lineage additions).
      const effects: Effect[] = [{ category: kind === 'father' || kind === 'son' || kind === 'brother' ? 'add_paternal' : 'add_completion', target: nodeId, decision }];
      // WP2 preview (contract C2): everything above is resolved and validated; stop before the first write.
      if (dry && existing) {
        // Linking an existing person: run the same link checks the save runs (read-only), so the preview does not promise
        // a link the save would refuse (relative_parent_exists, relative_already_linked).
        const pr = await rec(existing.id);
        if (kind === 'milk_mother') {
          if (!limited && kin.relations(nodeId, existing.id).some(r => r.type === 'milk')) throw await this.alreadyLinked(accountId, kin, existing.id, limited);
        } else {
          const mom = sibMother === 'unknown' ? null : isId(sibMother) ? sibMother : mother;
          const pairs: ['PARENT_OF' | 'SPOUSE_OF', string, string][] = [];
          if (kind === 'father' || kind === 'mother') pairs.push(['PARENT_OF', pr, node]);
          if (child) { pairs.push(['PARENT_OF', node, pr]); if (otherParent) pairs.push(['PARENT_OF', await rec(otherParent), pr]); }
          if (sibling) for (const par of [sharedFather, mom]) if (par) pairs.push(['PARENT_OF', await rec(par), pr]);
          if (kind === 'husband') pairs.push(['SPOUSE_OF', pr, node]);
          if (kind === 'wife') pairs.push(['SPOUSE_OF', node, pr]);
          let fresh = 0;
          for (const [type, from, to] of pairs) if (!(await this.checkExistingLink(c, type, from, to))) fresh++;
          if (!fresh) throw await this.alreadyLinked(accountId, kin, existing.id, limited);
        }
      }
      if (dry) return { dry: true as const, kind, existing: existing?.id ?? null, limited, possibleFamily: !existing && possibleFamily && !linkRequest, linkRequest, needsApproval: await this.gov.wouldGate(accountId, effects, c) };
      const govArgs = run.govOp === 'profile.addKin'
        ? [...(run.govArgs ?? []), opts.match === 'link' ? 'link' : 'search']
        : run.govArgs ?? [nodeId, kindIn, nameIn, aliveIn, otherParentIn ?? null, optsIn ?? null];
      const gated = await this.gov.gate(accountId, run.govOp ?? 'relatives.add', govArgs,
        effects,
        { action: 'add', relation: kind, name: name.given, to: await this.label(nodeId) }, c);
      if (gated) return gated;
      const cs = await changeSet(c, accountId, run.changeKind ?? `relative.add_${kind}`, run.targetMeta ?? { node: nodeId, matched: existing?.id, limited });
      const p = existing ? { personId: existing.id, recordId: await rec(existing.id) } : await createPerson(c, { name, gender, life, createdBy: accountId, groupId });
      await c.query("update change_set set payload_json = payload_json || jsonb_build_object('added', $2::text) where id = $1", [cs, p.personId]); // «التعديلات»: who was added
      if (smart && !existing && !inferred && !groupId && name.family) {
        await c.query("update change_set set payload_json = payload_json || jsonb_build_object('placeholder', $2::text) where id = $1", [cs, p.personId]);
      }
      if (!existing && typed.length > 2) await c.query('update person_name set ancestor_names = $2 where person_id = $1', [p.personId, typed]);
      if (!existing && (birth || death)) await c.query(`update person set birth_calendar = $2, birth_year = $3, birth_precision = $4, death_calendar = $5, death_year = $6, death_precision = $7 where id = $1`,
        [p.personId, birth?.calendar ?? null, birth?.year ?? null, birth ? 'year' : null, death?.calendar ?? null, death?.year ?? null, death ? 'year' : null]);
      if (!existing && (kunya || nickname)) await c.query('update person_name set kunya = $2, nickname = $3 where person_id = $1', [p.personId, kunya, nickname]);
      let inserted = 0;
      const link = async (type: 'PARENT_OF' | 'SPOUSE_OF', from: string, to: string) => {
        if (smart && await this.checkExistingLink(c, type, from, to)) return;
        await addRelation(c, type, from, to, 'confirmed', accountId, cs, limited);
        inserted++;
      };
      if (kind === 'father' || kind === 'mother') {
        await link('PARENT_OF', p.recordId, node);
        // Owner's note 20: «أم ابني» is my wife; without this link she was hidden from me (D-101) and could not be added again.
        if (linkParents && kind === 'mother' && father) await link('SPOUSE_OF', await rec(father), p.recordId);
        if (linkParents && kind === 'father' && mother) await link('SPOUSE_OF', p.recordId, await rec(mother));
      }
      if (kind === 'son' || kind === 'daughter') {
        await link('PARENT_OF', node, p.recordId);
        // The other parent only as chosen (owner: a father may have two wives, so a wife is never assumed to be the mother).
        if (otherParent) await link('PARENT_OF', await rec(otherParent), p.recordId);
      }
      if (kind === 'brother' || kind === 'sister') {
        const mom = sibMother === 'unknown' ? null : isId(sibMother) ? sibMother : mother;
        for (const par of [sharedFather, mom]) if (par) await link('PARENT_OF', await rec(par), p.recordId);
      }
      if (kind === 'husband') {
        await link('SPOUSE_OF', p.recordId, node);
        const fatherGroup = existing ? await lineageGroup(c, p.personId) : groupId;
        for (const k of kids) {
          await link('PARENT_OF', p.recordId, await rec(k));
          // A child's family follows the father's line, when he has one and the child has none yet.
          if (fatherGroup && !await lineageGroup(c, k)) {
            await c.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing`, [k, fatherGroup]);
          }
        }
      }
      if (kind === 'wife') {
        await link('SPOUSE_OF', node, p.recordId);
        for (const k of kids) await link('PARENT_OF', p.recordId, await rec(k));
      }
      if (kind === 'milk_mother') {
        if (existing && !limited && kin.relations(nodeId, p.personId).some(r => r.type === 'milk')) throw await this.alreadyLinked(accountId, kin, p.personId, limited);
        await addNursingRelation(c, node, p.recordId, accountId, cs, limited);
      }
      // Linking the same record again changes nothing: say so instead of listing an empty «صلة» to undo (review 2026-11-24).
      if (existing && kind !== 'milk_mother' && !inserted) throw await this.alreadyLinked(accountId, kin, existing.id, limited);
      // A member who links a relative in another tree may be recorded there already (owner's report, 2026-11-24).
      if (limited) await suggestLinks(c, nodeId);
      if (linkRequest) {
        await fileLinkRequest(c, this.kinship, { author: accountId, person: p.personId, family: linkFamily!, candidate: linkCandidate, relation: kind,
          typed: { given: name.given, ancestors: typed, family: name.family ?? null } });
      }
      await this.gov.recordDomainEffect(c, 'relatives.add');
      return { personId: p.personId, name: name.given, alive: life === 'alive' ? true : life === 'deceased' ? false : null, matched: !!existing, limited, ...(linkRequest ? { linkRequest: true } : {}) };
    }).then(async r => {
      if ('pending' in r || 'dry' in r) return r;
      // D-101 still applies: say so when the new person is not shown to this member, instead of seeming to vanish.
      if (r.limited) return { ...r, personId: null, hiddenFromYou: false };
      const k2 = (await this.kinship.engineFor((await personOfAccount(this.pool, accountId))!.personId))!;
      const me = (await personOfAccount(this.pool, accountId))!.personId;
      return { ...r, hiddenFromYou: (await hiddenFrom(this.pool, k2, me, [r.personId])).size > 0 };
    });
  }

  /**
   * D-306 (owner report 2026-12-17: «يقول انه موجود» while he finds him nowhere): «مسجّلة من قبل» names the person when
   * the member may open his card (one he added, or one he sees), so the app shows him instead of a bare refusal. A
   * record he may not open is never named (D-101, D-284: hidden people are not revealed by a refusal).
   */
  private async alreadyLinked(accountId: string, kin: Kinship, personId: string | null, restricted: boolean): Promise<ConflictException> {
    const me = personId ? await personOfAccount(this.pool, accountId) : null;
    const open = !!me && !!personId && (restricted
      ? (await limitedRelatives(this.pool, me.personId, accountId)).relatives.some(r => r.id === personId)
      : await isInScope(this.pool, kin, me.personId, personId, { allowUnattachedFamilyNodes: true }));
    return new ConflictException({ error: 'relative_already_linked', ...(open ? { personId, restricted } : {}) });
  }

  private async checkExistingLink(c: Db, type: 'PARENT_OF' | 'SPOUSE_OF', from: string, to: string) {
    const { rows } = await c.query<{ same: boolean }>(
      `select x.person_id = src.person_id as same from relation r
        join person_record x on x.id = r.from_record join person_record y on y.id = r.to_record
        join person_record src on src.id = $1 join person_record dst on dst.id = $2
        join person a on a.id = x.person_id and a.removed_at is null join person b on b.id = src.person_id
       where r.type = $3 and r.status <> 'disputed'
         and ((r.type = 'PARENT_OF' and y.person_id = dst.person_id and a.gender = b.gender)
          or (r.type = 'SPOUSE_OF' and x.person_id = src.person_id and y.person_id = dst.person_id
            and not exists (select from marriage_event e where e.relation_id = r.id and e.kind = 'end')))`, [from, to, type]);
    if (rows.some(r => !r.same)) throw new ConflictException({ error: 'relative_parent_exists' });
    return rows.length > 0;
  }

  /** Link an existing woman in the visible tree without creating a second person record. */
  async linkMilkMother(accountId: string, nodeId: string, motherId: unknown) {
    await assertNotPending(this.pool, accountId); // D-272: a milk mother is not a spouse or child
    const { me, kin } = await this.access(accountId, nodeId);
    if (!isId(motherId) || motherId === nodeId || !kin.has(motherId) || kin.male(motherId)
      || !kin.connected(me.personId, motherId) || (await hiddenFrom(this.pool, kin, me.personId, [motherId])).size) {
      throw new NotFoundException({ error: 'milk_mother_unavailable' });
    }
    return tx(this.pool, async c => {
      // Lock both people in a consistent order and recheck their current components.
      const people = (await c.query<{ id: string; component_id: string | null; record_id: string | null }>(
        `select p.id, p.component_id,
                (select r.id from person_record r where r.person_id = p.id order by r.created_at, r.id limit 1) as record_id
           from person p where p.id = any($1::uuid[]) order by p.id for update`, [[nodeId, motherId]])).rows;
      const child = people.find(p => p.id === nodeId);
      const mother = people.find(p => p.id === motherId);
      if (!child?.record_id || !mother?.record_id || !child.component_id || child.component_id !== mother.component_id) {
        throw new NotFoundException({ error: 'milk_mother_unavailable' });
      }
      const existing = (await c.query<{ id: string; status: string; confirmed: boolean | null }>(
        `select r.id, r.status, n.conditions_state <> 'unknown' as confirmed from relation r
          join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
          left join nursing n on n.relation_id = r.id
          where r.type = 'NURSED_BY' and a.person_id = $1 and b.person_id = $2`, [nodeId, motherId])).rows;
      if (existing.some(r => r.status === 'disputed')) throw new ConflictException({ error: 'milk_mother_disputed' });
      if (existing.some(r => r.status === 'confirmed' && r.confirmed)) return { state: 'confirmed' as const };
      // A previous app version used during a rollback may have left a pending link.
      // Replace it only when the member chooses this person again.
      const pending = existing.filter(r => r.status === 'unconfirmed' && !r.confirmed).map(r => r.id);
      if (pending.length !== existing.length) throw new ConflictException({ error: 'milk_mother_disputed' });
      if (pending.length) await c.query('delete from relation where id = any($1::uuid[])', [pending]);
      const gated = await this.gov.gate(accountId, 'relatives.linkMilkMother', [nodeId, motherId], [{ category: 'add_completion', target: nodeId }],
        { action: 'link_milk_mother', name: await this.label(motherId), to: await this.label(nodeId) }, c);
      if (gated) return gated;
      const cs = await changeSet(c, accountId, 'relative.link_milk_mother', { person: nodeId, mother: motherId });
      await addNursingRelation(c, child.record_id, mother.record_id, accountId, cs);
      return { state: 'confirmed' as const };
    });
  }

  /** Before adding: the choices the sheet asks about (owner's note 23). Hidden people are counted, never named. */
  async addOptions(accountId: string, nodeId: string) {
    const { me, kin } = await this.access(accountId, nodeId);
    const father = kin.parents(nodeId).find(p => kin.male(p)) ?? null;
    const mother = kin.parents(nodeId).find(p => !kin.male(p)) ?? null;
    const male = kin.male(nodeId);
    const motherless = male ? kin.children(nodeId).filter(ch => !kin.parents(ch).some(p => !kin.male(p))) : [];
    const fatherless = male ? [] : kin.children(nodeId).filter(ch => !kin.parents(ch).some(p => kin.male(p)));
    const fatherWives = father ? [...new Set(kin.marriages(father).map(m => m.spouse))].filter(w => w !== mother) : [];
    const spouses = [...new Set(kin.marriages(nodeId).map(m => m.spouse))];
    const siblings = [...new Set([father, mother].filter((x): x is string => !!x).flatMap(p => kin.children(p)))].filter(x => x !== nodeId);
    const sons = kin.children(nodeId).filter(ch => kin.male(ch));
    const daughters = kin.children(nodeId).filter(ch => !kin.male(ch));
    const brothers = siblings.filter(s => kin.male(s));
    const sisters = siblings.filter(s => !kin.male(s));
    const ids = [...motherless, ...fatherless, ...fatherWives, ...(father ? [father] : []), ...(mother ? [mother] : [])];
    const allCatIds = [...new Set([...sons, ...daughters, ...brothers, ...sisters, ...spouses, ...(father ? [father] : []), ...(mother ? [mother] : [])])];
    const hidden = await hiddenFrom(this.pool, kin, me.personId, ids);
    const created = await this.createdBy(accountId, ids);
    const hiddenCat = await hiddenFrom(this.pool, kin, me.personId, allCatIds);
    const createdCat = await this.createdBy(accountId, allCatIds);
    const showCat = (x: string) => !hiddenCat.has(x) || createdCat.has(x);
    const visibleCatIds = allCatIds.filter(showCat);
    const nm = await this.names([...ids, ...spouses, ...visibleCatIds]);
    const show = (x: string) => !hidden.has(x) || created.has(x);
    const catList = (list: string[]) => list.filter(showCat).map(x => ({ id: x, personId: x, name: nm.get(x) ?? '' }));
    const allowedRelations: RelationKind[] = [
      ...(father ? [] : ['father' as const]),
      ...(mother ? [] : ['mother' as const]),
      ...(father || mother ? ['brother' as const, 'sister' as const] : []),
      'son',
      'daughter',
      male ? 'wife' : 'husband',
      'milk_mother',
    ];
    const hiddenSpouses = await hiddenFrom(this.pool, kin, me.personId, spouses);
    const spouseCreated = await this.createdBy(accountId, spouses);
    const group = await lineageGroup(this.pool, nodeId);
    const family = group ? (await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [group])).rows[0]?.name ?? null : null;
    const fathers = kin.male(nodeId) ? [] : kin.marriages(nodeId).map(m => m.spouse).filter(id => kin.male(id));
    const spouseFamilyKnown = Object.fromEntries(await Promise.all(fathers.map(async id => [id, !!await lineageGroup(this.pool, id)] as const)));
    return {
      family,
      spouseFamilyKnown,
      allowedRelations,
      existingByCategory: {
        ...(father && showCat(father) ? { father: catList([father]) } : {}),
        ...(mother && showCat(mother) ? { mother: catList([mother]) } : {}),
        son: catList(sons),
        daughter: catList(daughters),
        brother: catList(brothers),
        sister: catList(sisters),
        [male ? 'wife' : 'husband']: catList(spouses),
      },
      father: father && show(father) ? { personId: father, name: nm.get(father) ?? '' } : null,
      mother: mother && show(mother) ? { personId: mother, name: nm.get(mother) ?? '' } : null,
      motherlessChildren: motherless.filter(show).map(x => ({ personId: x, name: nm.get(x) ?? '', gender: kin.male(x) ? 'm' : 'f' })),
      // Her children with no father recorded, asked about when a husband is added (owner, 2026-11-24).
      fatherlessChildren: fatherless.filter(show).map(x => ({ personId: x, name: nm.get(x) ?? '', gender: kin.male(x) ? 'm' : 'f' })),
      // Children whose other parent is already recorded: not offered (changing a parent is a correction), only counted.
      childrenWithOtherParent: kin.children(nodeId).length - (male ? motherless.length : fatherless.length),
      // The node's visible spouses (U-5(a): never expose hidden spouse names or personIds to unauthorized viewers).
      spouses: spouses
        .filter(x => !hiddenSpouses.has(x) || spouseCreated.has(x))
        .map(x => ({ personId: x, name: nm.get(x) ?? '' })),
      otherWivesOfFather: fatherWives.filter(show).map(x => ({ personId: x, name: nm.get(x) ?? '' })),
      hidden: 0,
    };
  }

  /** People whose record this member added himself: he typed their names, so showing them back to him reveals nothing. */
  private async createdBy(accountId: string, ids: string[]) {
    if (!ids.length) return new Set<string>();
    const r = await this.pool.query<{ person_id: string }>('select distinct person_id from person_record where person_id = any($1::uuid[]) and created_by = $2', [ids, accountId]);
    return new Set(r.rows.map(x => x.person_id));
  }

  // ---- Owner's report: «أمي زوجة أبي» and a duplicate added by mistake ----
  private async names(ids: string[]) {
    const r = await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [ids]);
    return new Map(r.rows.map(x => [x.person_id, x.given]));
  }

  /** His father's wives, offered as his mother when none is recorded (a man may have several wives, so never assumed). */
  async motherOptions(accountId: string, nodeId: string): Promise<{ personId: string; name: string }[] & { hidden?: number }> {
    const { me, kin } = await this.access(accountId, nodeId);
    if (kin.parents(nodeId).some(p => !kin.male(p))) return [];
    const father = kin.parents(nodeId).find(p => kin.male(p));
    if (!father) return [];
    const wives = [...new Set(kin.marriages(father).map(m => m.spouse))];
    const hidden = await hiddenFrom(this.pool, kin, me.personId, wives);
    // Owner's note 22: a wife this member added himself is offered even if D-101 hides her from him.
    const created = await this.createdBy(accountId, wives);
    const nm = await this.names(wives);
    return wives.filter(w => !hidden.has(w) || created.has(w)).map(w => ({ personId: w, name: nm.get(w) ?? '' }));
  }

  /**
   * Owner, 2026-11-17: «أم علي من زوجات أبيه» did not offer his wife for one son. The usual cause is that this son's
   * recorded father is another record of the same man (a copy from an imported file, say), with no wives of its own.
   * The sheet now names the recorded father and says when he looks like the member himself, so the copy can be merged.
   */
  async fatherCheck(accountId: string, nodeId: string) {
    const { me, kin } = await this.access(accountId, nodeId);
    const father = kin.parents(nodeId).find(p => kin.male(p)) ?? null;
    if (!father) return { father: null };
    const fa = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const chain = (x: string) => { const out = [x]; for (let c = fa(x); c && out.length < 4; c = fa(c)) out.push(c); return out; };
    const fc = chain(father), mc = chain(me.personId);
    const r = await this.pool.query<{ person_id: string; given: string; search_key: string }>('select person_id, given, search_key from person_name where person_id = any($1::uuid[])', [[...fc, ...mc]]);
    const by = new Map(r.rows.map(x => [x.person_id, x]));
    const nasab = (ids: string[]) => ids.map(i => by.get(i)?.given ?? '؟').join(' بن ');
    const key = (ids: string[]) => ids.slice(0, 2).map(i => by.get(i)?.search_key ?? '?').join('|');
    const isMe = father === me.personId;
    return { father: { personId: father, nasab: nasab(fc), isMe, wives: new Set(kin.marriages(father).map(m => m.spouse)).size, likelyMe: !isMe && kin.male(me.personId) && fc.length >= 2 && mc.length >= 2 && key(fc) === key(mc) } };
  }

  /** Her husband's children with no mother recorded, offered before adding a «new» son or daughter (no duplicate). */
  async childOptions(accountId: string, nodeId: string) {
    const { me, kin } = await this.access(accountId, nodeId);
    if (kin.male(nodeId)) return [];
    const kids = [...new Set(kin.marriages(nodeId).flatMap(m => kin.children(m.spouse)))].filter(ch => !kin.parents(ch).some(p => !kin.male(p)));
    const hidden = await hiddenFrom(this.pool, kin, me.personId, kids);
    const nm = await this.names(kids);
    return kids.filter(k => !hidden.has(k)).map(k => ({ personId: k, name: nm.get(k) ?? '', gender: kin.male(k) ? 'm' : 'f' }));
  }

  /** Records an existing wife of his father as his mother (logged). */
  async setMother(accountId: string, nodeId: string, motherId: unknown) {
    const { kin } = await this.access(accountId, nodeId);
    // D-272: while a lineage claim waits, only the mother of his own child (his wife) may be set.
    const pendingMe = await pendingLineagePerson(this.pool, accountId);
    if (pendingMe && !kin.children(pendingMe).includes(nodeId)) throw new ForbiddenException({ error: 'pending_scope' });
    if (typeof motherId !== 'string' || !/^[0-9a-f-]{36}$/.test(motherId)) throw bad('person_invalid');
    if (kin.parents(nodeId).some(p => !kin.male(p))) throw new ConflictException({ error: 'mother_exists' });
    const father = kin.parents(nodeId).find(p => kin.male(p));
    if (!father || !kin.marriages(father).some(m => m.spouse === motherId)) throw bad('not_fathers_wife');
    const hiddenOk = (await this.createdBy(accountId, [motherId])).has(motherId);
    if (!hiddenOk) await this.access(accountId, motherId);
    return tx(this.pool, async c => {
      const gated = await this.gov.gate(accountId, 'relatives.setMother', [nodeId, motherId], [{ category: 'add_completion', target: nodeId }],
        { action: 'set_mother', name: await this.label(motherId), to: await this.label(nodeId) }, c);
      if (gated) return gated;
      const rec = async (personId: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0]!.id;
      const cs = await changeSet(c, accountId, 'relative.set_mother', { node: nodeId, mother: motherId });
      await addRelation(c, 'PARENT_OF', await rec(motherId), await rec(nodeId), 'confirmed', accountId, cs);
      return { ok: true };
    });
  }

  /**
   * «هذا الشخص مكرر»: the person added by mistake is the same as one already in the tree. Proposed as an identity link
   * (FR-026): his records move to the real person, with their links (so a mother recorded on the copy becomes the real
   * person's mother). Applied at once when the real person is the one asking; otherwise it waits for confirmation.
   */
  async sameAs(accountId: string, dupId: string, realId: unknown) {
    const { me, kin } = await this.access(accountId, dupId);
    if (typeof realId !== 'string' || !/^[0-9a-f-]{36}$/.test(realId) || realId === dupId) throw bad('person_invalid');
    await this.access(accountId, realId);
    if (kin.male(dupId) !== kin.male(realId)) throw bad('gender_differs');
    if (kin.parents(dupId).includes(realId) || kin.parents(realId).includes(dupId)) throw bad('person_invalid');
    const dup = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [dupId])).rows[0]!;
    if (dup.account_id) throw new ForbiddenException({ error: 'registered' }); // a member is never merged away
    const recs = (await this.pool.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at', [dupId])).rows;
    // Owner, 2026-11-25: the moderator of the family the duplicate belongs to merges at once, with no confirmation requests; audited.
    const family = await this.mergeFamilyOf(accountId, dupId, realId);
    if (family) {
      await tx(this.pool, async c => {
        await assertEditAllowed(c, accountId, [{ personId: dupId }, { personId: realId }], { relational: true });
        await c.query('select id from person where id = any($1) and removed_at is null order by id for update', [[dupId, realId]]);
        const change = await this.changes.applyIdentityLinksNow(c, { records: recs.map(r => r.id), fromPerson: dupId, toPerson: realId, author: accountId, reason: 'شخص مكرر', family });
        await this.roles.audit(c, accountId, 'moderator.person_merge', `person:${dupId}`, { family, into: realId, change, records: recs.length });
      });
      return { state: 'applied', moderator: true };
    }
    // #152: merging is governed by the family's rule; the person's own confirmation of his identity stays separate (D-216).
    if (realId !== me.personId) {
      const gated = await this.gov.gate(accountId, 'relatives.sameAs', [dupId, realId], [{ category: 'merge', target: dupId }, { category: 'merge', target: realId }],
        { action: 'merge', name: await this.label(dupId), into: await this.label(realId) });
      if (gated) return { state: 'pending', ...gated };
      const realAccount = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [realId])).rows[0]?.account_id;
      if (!realAccount) {
        // Allowed directly by the rule, or approved: merged now, as the moderator's merge, with every check under lock.
        await tx(this.pool, async c => {
          await assertEditAllowed(c, accountId, [{ personId: dupId }, { personId: realId }], { relational: true });
          const locked = await c.query('select id from person where id = any($1) and removed_at is null order by id for update', [[dupId, realId]]);
          if (locked.rowCount !== 2) throw new NotFoundException({ error: 'not_found' });
          await this.changes.applyIdentityLinksNow(c, { records: recs.map(r => r.id), fromPerson: dupId, toPerson: realId, author: accountId, reason: 'شخص مكرر', family: (await familyOfPerson(c, realId))! });
        });
        return { state: 'applied' };
      }
    }
    const change = await tx(this.pool, async c => {
      await assertEditAllowed(c, accountId, [{ personId: dupId }, { personId: realId }], { relational: true });
      const id = await this.changes.proposeIdentityLink(c, { recordId: recs[0]!.id, fromPerson: dupId, toPerson: realId, author: accountId, reason: 'شخص مكرر' });
      for (const r of recs.slice(1)) await c.query('insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)', [r.id, dupId, realId, id, accountId, 'شخص مكرر']);
      return id;
    });
    // He confirms about himself: nothing to wait for.
    if (realId === me.personId) return this.changes.answer(accountId, change, 'yes');
    return { state: 'pending' };
  }

  /** The family this account moderates when both the duplicate and the real person belong to it; otherwise null (the confirmation flow). */
  private async mergeFamilyOf(accountId: string, dupId: string, realId: string): Promise<string | null> {
    const dup = await this.moderatedFamilyOf(this.pool, accountId, dupId);
    return dup && dup === await this.moderatedFamilyOf(this.pool, accountId, realId) ? dup : null;
  }

  /** Whether «دمج» completes at once for this member (he moderates the duplicate's family). The real person is checked on merging. */
  async mergeMode(accountId: string, dupId: string) {
    await this.access(accountId, dupId);
    return { moderator: (await this.moderatedFamilyOf(this.pool, accountId, dupId)) !== null };
  }

  /**
   * Owner, 2026-11-17: remove a person from the tree. Never a member and never one with children recorded (the line
   * below him would lose its father). Removed at once when this member added him; otherwise it waits for the person's
   * close relatives, like other sensitive edits (D-043).
   * Owner, 2026-11-24 («اجعل المشرف على العائلة يحذف بدون موافقات او تأكيد»): the family's moderator removes a person of
   * his own family at once, with no confirmations. The same two guards hold (no member, no one with children); the removed
   * links are kept in the change and the audit log so the removal can be reviewed and restored.
   */
  async removal(accountId: string, nodeId: string) {
    const { me, kin } = await this.access(accountId, nodeId);
    if (nodeId === me.personId) throw bad('person_invalid');
    const row = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [nodeId])).rows[0]!;
    const others = (await this.pool.query<{ n: number }>('select count(*)::int as n from person_record where person_id = $1 and (created_by is distinct from $2)', [nodeId, accountId])).rows[0]!.n;
    const moderatorOf = others ? await this.moderatedFamilyOf(this.pool, accountId, nodeId) : null;
    const blocked = row.account_id ? 'registered' as const : kin.children(nodeId).length ? 'has_children' as const : null;
    const mode = !others ? 'direct' as const : moderatorOf ? 'moderator' as const : 'confirm' as const;
    return { mode, blocked };
  }

  /** The family this account moderates that the person belongs to: by lineage, or (with no family of his own) married or born into it. */
  private async moderatedFamilyOf(c: Db, accountId: string, personId: string): Promise<string | null> {
    const { rows: [hit] } = await c.query<{ id: string }>(
      `select g.id from role_assignment ra
         join kin_group g on g.id = ra.scope_id and g.kind = 'family' and g.archived_at is null and g.merged_into is null
        where ra.account_id = $1 and ra.role = 'family_moderator' and ra.ends is null and ra.starts <= now()
          and (exists (select from membership m where m.person_id = $2 and m.group_id = g.id and m.status = 'active' and m.basis = 'lineage')
            or (not exists (select from membership m join kin_group f on f.id = m.group_id
                             where m.person_id = $2 and m.status = 'active' and m.basis = 'lineage' and f.kind = 'family'
                               and f.archived_at is null and f.merged_into is null)
                and exists (select from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                             join membership m on m.person_id = case when a.person_id = $2 then b.person_id else a.person_id end
                            where (a.person_id = $2 or b.person_id = $2) and a.person_id <> b.person_id
                              and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed' and not r.limited_family_link
                              and m.group_id = g.id and m.status = 'active' and m.basis = 'lineage')))
        limit 1`, [accountId, personId]);
    return hit?.id ?? null;
  }

  async remove(accountId: string, nodeId: string, reasonIn: unknown) {
    const { mode, blocked } = await this.removal(accountId, nodeId);
    if (blocked === 'registered') throw new ForbiddenException({ error: 'registered' });
    if (blocked === 'has_children') throw new ConflictException({ error: 'has_children' });
    const reason = typeof reasonIn === 'string' && reasonIn.trim() ? reasonIn.trim().slice(0, 200) : 'أُضيف بالخطأ';
    if (mode === 'direct') {
      await tx(this.pool, async c => { await changeSet(c, accountId, 'person.remove', { node: nodeId, reason }); await removePerson(c, nodeId, accountId); });
      return { state: 'applied' };
    }
    if (mode === 'moderator') {
      await tx(this.pool, async c => {
        // Checked again under lock: still in his family, still not a member, still without children.
        await c.query('select id from person where id = $1 and removed_at is null for update', [nodeId]);
        const family = await this.moderatedFamilyOf(c, accountId, nodeId);
        const { rows: [now] } = await c.query<{ account_id: string | null; kids: number }>(
          `select p.account_id, (select count(*)::int from relation r join person_record a on a.id = r.from_record
                                   join person_record b on b.id = r.to_record join person k on k.id = b.person_id and k.removed_at is null
                                  where a.person_id = p.id and r.type = 'PARENT_OF' and r.status <> 'disputed') as kids
             from person p where p.id = $1 and p.removed_at is null`, [nodeId]);
        if (!now || !family) throw new NotFoundException({ error: 'not_found' });
        if (now.account_id) throw new ForbiddenException({ error: 'registered' });
        if (now.kids) throw new ConflictException({ error: 'has_children' });
        const links = (await c.query(
          `select r.id, r.type, r.from_record, r.to_record, r.status, r.created_by, r.change_set_id from relation r
            where r.from_record in (select id from person_record where person_id = $1) or r.to_record in (select id from person_record where person_id = $1)`,
          [nodeId])).rows;
        const cs = await changeSet(c, accountId, 'person.remove', { node: nodeId, reason, moderator: true, family, relations: links }, 'normal', 'applied', family);
        await c.query('update change_set set target_person_id = $2 where id = $1', [cs, nodeId]);
        await removePerson(c, nodeId, accountId);
        // A proposal still waiting for the same person is settled by this removal.
        await c.query(`update change_set set state = 'applied' where kind = 'remove_person' and target_person_id = $1 and state = 'pending'`, [nodeId]);
        await this.roles.audit(c, accountId, 'moderator.person_remove', `person:${nodeId}`, { family, reason, change: cs, relations: links.length });
      });
      return { state: 'applied', moderator: true };
    }
    const pending = (await this.pool.query(`select 1 from change_set where kind = 'remove_person' and target_person_id = $1 and state = 'pending'`, [nodeId])).rowCount;
    if (pending) return { state: 'pending' };
    // #152: the family's rule for removing a person someone else added (the creator's own mistake stays direct, §1 rule 5).
    const gated = await this.gov.gate(accountId, 'relatives.remove', [nodeId, reasonIn ?? null], [{ category: 'remove', target: nodeId }],
      { action: 'remove', name: await this.label(nodeId), reason });
    if (gated) return { state: 'pending', ...gated };
    await tx(this.pool, async c => {
      await assertEditAllowed(c, accountId, [{ personId: nodeId }], { relational: true });
      const { rows: [now] } = await c.query<{ account_id: string | null; kids: number }>(
        `select p.account_id, (select count(*)::int from relation r join person_record a on a.id = r.from_record
                                 join person_record b on b.id = r.to_record join person k on k.id = b.person_id and k.removed_at is null
                                where a.person_id = p.id and r.type = 'PARENT_OF' and r.status <> 'disputed') as kids
           from person p where p.id = $1 and p.removed_at is null for update`, [nodeId]);
      if (!now) throw new NotFoundException({ error: 'not_found' });
      if (now.account_id) throw new ForbiddenException({ error: 'registered' });
      if (now.kids) throw new ConflictException({ error: 'has_children' });
      const family = await familyOfPerson(c, nodeId);
      const cs = await changeSet(c, accountId, 'person.remove', { node: nodeId, reason }, 'normal', 'applied', family);
      await c.query('update change_set set target_person_id = $2 where id = $1', [cs, nodeId]);
      await removePerson(c, nodeId, accountId);
    });
    return { state: 'applied' };
  }
}

import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { requireCity, cityLabel, storedCity } from '../locations/catalog';
import { hiddenFrom } from '../policy/presence';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { ChangesService, removePerson } from '../changes/changes.service';
import { addNursingRelation, addRelation, changeSet, cleanName, createPerson, lineageGroup, optionalNamePart, personOfAccount, type Db, type Gender } from './persons';
import { RolesService } from '../roles/roles.service';
import { requireAdminFamilyPerson } from './admin-scope';
import { normalizeName, toE164 } from '@qurba/arabic';

// Add a relative from any node (FR-013): father, mother, brother, sister, son, daughter, husband, wife; milk mother as the
// milk option (recorded on addition, D-158). Each added person is NEW and attached only to that node,
// so nobody gains access by it (D-045). Changing an existing parent link is a correction (sensitive, FR-026), not done here.

export const RELATIONS = ['father', 'mother', 'brother', 'sister', 'son', 'daughter', 'husband', 'wife', 'milk_mother'] as const;
export type RelationKind = (typeof RELATIONS)[number];
const bad = (error: string) => new BadRequestException({ error });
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
    @Inject(RolesService) private readonly roles: RolesService) {}

  /** The viewer and the node; the node must be one of his verified relatives (or himself). */
  async access(accountId: string, nodeId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    if (!/^[0-9a-f-]{36}$/.test(nodeId) || !(await this.kinship.connected(me.personId, nodeId))) throw new NotFoundException({ error: 'not_found' });
    const kin = (await this.kinship.engineFor(me.personId))!;
    if ((await hiddenFrom(this.pool, kin, me.personId, [nodeId])).size) throw new NotFoundException({ error: 'not_found' }); // D-101
    return { me, kin };
  }

  /**
   * D-104: a relative's facts (alive or deceased, birth and death years). Any verified relative who may see the person
   * changes them while the person has not joined; a joined member keeps his own (he edits them in his profile), except
   * that a close relative may record his death. Every change is logged with what it replaced.
   */
  async getFacts(accountId: string, nodeId: string, adminFamilyId?: string, c: Db = this.pool) {
    const access = adminFamilyId === undefined ? await this.access(accountId, nodeId) : null;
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
      // Owner's note (2026-11-18): the city of someone who has not joined, as for a member's own profile.
      city: !registered && !own ? cityLabel(p.city, p.city_id) : null,
      citySelection: !registered && !own ? storedCity(p.city, p.city_id) : null,
      // What this viewer may change.
      ...(access ? {} : { phone: p.phone_e164 }),
      can: own ? 'own' : !registered ? 'all' : access?.kin.close(nodeId, access.me.personId) ? 'death' : 'none',
    };
  }

  async setFacts(accountId: string, nodeId: string, b: Record<string, unknown>, adminFamilyId?: string) {
    const memberFacts = adminFamilyId === undefined ? await this.getFacts(accountId, nodeId) : null;
    await tx(this.pool, async c => {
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
    });
    return this.getFacts(accountId, nodeId, adminFamilyId);
  }

  /**
   * Owner's note 23: the links around the new person are asked, never assumed: a mother added to someone whose father is
   * recorded is (by default) that father's wife; a wife added to a man with children is asked which of them are hers; a
   * brother is asked whether he has the same mother. Optional details (nickname, kunya, birth and death years, note 14).
   */
  async add(accountId: string, nodeId: string, kindIn: unknown, nameIn: unknown, aliveIn: unknown, otherParentIn?: unknown, optsIn?: unknown): Promise<{ personId: string; name: string; alive: boolean | null; hiddenFromYou: boolean }> {
    const opts = (optsIn && typeof optsIn === 'object' ? optsIn : {}) as Record<string, unknown>;
    if (!RELATIONS.includes(kindIn as RelationKind)) throw bad('relation_invalid');
    const kind = kindIn as RelationKind;
    const name = cleanName(nameIn as Record<string, unknown>);
    if (!name) throw bad('name_invalid');
    const life = aliveIn === true ? 'alive' : aliveIn === false ? 'deceased' : 'unknown';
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
    // A mother added while the father is known is his wife unless the member says otherwise (and a father, her husband).
    const linkParents = opts.spouseOfParent !== false;
    // A wife's children among her husband's children who have no mother recorded.
    const kids = kind === 'wife' && Array.isArray(opts.children) ? [...new Set(opts.children.filter(isId))] : [];
    for (const k of kids) if (!kin.children(nodeId).includes(k) || kin.parents(k).some(p => !kin.male(p))) throw bad('child_invalid');
    // A brother or sister: the same mother (default), another wife of the father, or the mother unknown.
    const sibMother = opts.siblingMother;
    if (sibMother !== undefined && sibMother !== 'same' && sibMother !== 'unknown' && !(isId(sibMother) && father && kin.marriages(father).some(m => m.spouse === sibMother))) throw bad('mother_invalid');
    const birth = parseYear(opts.birth);
    const death = life === 'deceased' ? parseYear(opts.death) : null;
    if (birth && death && greg(death) < greg(birth)) throw bad('death_before_birth');
    const kunya = optionalNamePart(opts.kunya) ?? null, nickname = optionalNamePart(opts.nickname) ?? null;
    // D-133 (owner, 2026-11-18): the same wife was added four times, once as the mother of each son, so each son had his
    // own copy of her. Before adding, look among the people this one could be (the father's wives for a mother, my
    // wives, my children, my siblings) for the same name; if found, ask instead of adding a copy.
    if (opts.sameNameOk !== true) {
      const pool = kind === 'mother' ? (father ? kin.marriages(father).map(m => m.spouse) : [])
        : kind === 'wife' || kind === 'husband' ? kin.marriages(nodeId).map(m => m.spouse)
        : kind === 'son' || kind === 'daughter' ? kin.children(nodeId)
        : kind === 'brother' || kind === 'sister' ? [...new Set([father, mother].filter((x): x is string => !!x).flatMap(par => kin.children(par)))].filter(x => x !== nodeId)
        : [];
      const same = pool.filter(x => kin.male(x) === (gender === 'm'));
      if (same.length) {
        const hit = (await this.pool.query<{ person_id: string }>(
          `select pn.person_id from person_name pn join person p on p.id = pn.person_id where pn.person_id = any($1::uuid[]) and pn.search_key = $2 and p.removed_at is null limit 1`,
          [same, normalizeName(name.given)])).rows[0];
        if (hit) {
          const hidden = (await hiddenFrom(this.pool, kin, (await personOfAccount(this.pool, accountId))!.personId, [hit.person_id])).size > 0;
          throw new ConflictException({ error: 'same_name', personId: hit.person_id, hidden });
        }
      }
    }
    return tx(this.pool, async c => {
      const rec = async (personId: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0]!.id;
      const node = await rec(nodeId);
      // The family name follows the father's line for sons and daughters, and the node's family for siblings.
      const nodeGroup = await lineageGroup(c, nodeId);
      const groupId = ['son', 'daughter'].includes(kind) && nodeGender === 'm' ? nodeGroup : ['brother', 'sister', 'father'].includes(kind) ? nodeGroup : null;
      if (!name.family && groupId) name.family = (await c.query<{ name: string }>('select name from kin_group where id = $1', [groupId])).rows[0]!.name;
      const cs = await changeSet(c, accountId, `relative.add_${kind}`, { node: nodeId });
      const p = await createPerson(c, { name, gender, life, createdBy: accountId, groupId });
      if (birth || death) await c.query(`update person set birth_calendar = $2, birth_year = $3, birth_precision = $4, death_calendar = $5, death_year = $6, death_precision = $7 where id = $1`,
        [p.personId, birth?.calendar ?? null, birth?.year ?? null, birth ? 'year' : null, death?.calendar ?? null, death?.year ?? null, death ? 'year' : null]);
      if (kunya || nickname) await c.query('update person_name set kunya = $2, nickname = $3 where person_id = $1', [p.personId, kunya, nickname]);
      if (kind === 'father' || kind === 'mother') {
        await addRelation(c, 'PARENT_OF', p.recordId, node, 'confirmed', accountId, cs);
        // Owner's note 20: «أم ابني» is my wife; without this link she was hidden from me (D-101) and could not be added again.
        if (linkParents && kind === 'mother' && father) await addRelation(c, 'SPOUSE_OF', await rec(father), p.recordId, 'confirmed', accountId, cs);
        if (linkParents && kind === 'father' && mother) await addRelation(c, 'SPOUSE_OF', p.recordId, await rec(mother), 'confirmed', accountId, cs);
      }
      if (kind === 'son' || kind === 'daughter') {
        await addRelation(c, 'PARENT_OF', node, p.recordId, 'confirmed', accountId, cs);
        // The other parent only as chosen (owner: a father may have two wives, so a wife is never assumed to be the mother).
        if (otherParent) await addRelation(c, 'PARENT_OF', await rec(otherParent), p.recordId, 'confirmed', accountId, cs);
      }
      if (kind === 'brother' || kind === 'sister') {
        const mom = sibMother === 'unknown' ? null : isId(sibMother) ? sibMother : mother;
        for (const par of [father, mom]) if (par) await addRelation(c, 'PARENT_OF', await rec(par), p.recordId, 'confirmed', accountId, cs);
      }
      if (kind === 'husband') await addRelation(c, 'SPOUSE_OF', p.recordId, node, 'confirmed', accountId, cs);
      if (kind === 'wife') {
        await addRelation(c, 'SPOUSE_OF', node, p.recordId, 'confirmed', accountId, cs);
        for (const k of kids) await addRelation(c, 'PARENT_OF', p.recordId, await rec(k), 'confirmed', accountId, cs);
      }
      if (kind === 'milk_mother') await addNursingRelation(c, node, p.recordId, accountId, cs);
      return { personId: p.personId, name: name.given, alive: life === 'alive' ? true : life === 'deceased' ? false : null };
    }).then(async r => {
      // D-101 still applies: say so when the new person is not shown to this member, instead of seeming to vanish.
      const k2 = (await this.kinship.engineFor((await personOfAccount(this.pool, accountId))!.personId))!;
      const me = (await personOfAccount(this.pool, accountId))!.personId;
      return { ...r, hiddenFromYou: (await hiddenFrom(this.pool, k2, me, [r.personId])).size > 0 };
    });
  }

  /** Link an existing woman in the visible tree without creating a second person record. */
  async linkMilkMother(accountId: string, nodeId: string, motherId: unknown) {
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
    const motherless = kin.male(nodeId) ? kin.children(nodeId).filter(ch => !kin.parents(ch).some(p => !kin.male(p))) : [];
    const fatherWives = father ? [...new Set(kin.marriages(father).map(m => m.spouse))].filter(w => w !== mother) : [];
    const ids = [...motherless, ...fatherWives, ...(father ? [father] : []), ...(mother ? [mother] : [])];
    const hidden = await hiddenFrom(this.pool, kin, me.personId, ids);
    const created = await this.createdBy(accountId, ids);
    const nm = await this.names(ids);
    const show = (x: string) => !hidden.has(x) || created.has(x);
    return {
      father: father && show(father) ? { personId: father, name: nm.get(father) ?? '' } : father ? { personId: father, name: null } : null,
      mother: mother && show(mother) ? { personId: mother, name: nm.get(mother) ?? '' } : mother ? { personId: mother, name: null } : null,
      motherlessChildren: motherless.filter(show).map(x => ({ personId: x, name: nm.get(x) ?? '', gender: kin.male(x) ? 'm' : 'f' })),
      otherWivesOfFather: fatherWives.filter(show).map(x => ({ personId: x, name: nm.get(x) ?? '' })),
      hidden: ids.filter(x => !show(x)).length,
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
    if (typeof motherId !== 'string' || !/^[0-9a-f-]{36}$/.test(motherId)) throw bad('person_invalid');
    if (kin.parents(nodeId).some(p => !kin.male(p))) throw new ConflictException({ error: 'mother_exists' });
    const father = kin.parents(nodeId).find(p => kin.male(p));
    if (!father || !kin.marriages(father).some(m => m.spouse === motherId)) throw bad('not_fathers_wife');
    const hiddenOk = (await this.createdBy(accountId, [motherId])).has(motherId);
    if (!hiddenOk) await this.access(accountId, motherId);
    await tx(this.pool, async c => {
      const rec = async (personId: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0]!.id;
      const cs = await changeSet(c, accountId, 'relative.set_mother', { node: nodeId, mother: motherId });
      await addRelation(c, 'PARENT_OF', await rec(motherId), await rec(nodeId), 'confirmed', accountId, cs);
    });
    return { ok: true };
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
    const change = await tx(this.pool, async c => {
      const id = await this.changes.proposeIdentityLink(c, { recordId: recs[0]!.id, fromPerson: dupId, toPerson: realId, author: accountId, reason: 'شخص مكرر' });
      for (const r of recs.slice(1)) await c.query('insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)', [r.id, dupId, realId, id, accountId, 'شخص مكرر']);
      return id;
    });
    // He confirms about himself: nothing to wait for.
    if (realId === me.personId) return this.changes.answer(accountId, change, 'yes');
    return { state: 'pending' };
  }

  /**
   * Owner, 2026-11-17: remove a person from the tree. Never a member and never one with children recorded (the line
   * below him would lose its father). Removed at once when this member added him; otherwise it waits for the person's
   * close relatives, like other sensitive edits (D-043).
   */
  async remove(accountId: string, nodeId: string, reasonIn: unknown) {
    const { me, kin } = await this.access(accountId, nodeId);
    if (nodeId === me.personId) throw bad('person_invalid');
    const row = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [nodeId])).rows[0]!;
    if (row.account_id) throw new ForbiddenException({ error: 'registered' });
    if (kin.children(nodeId).length) throw new ConflictException({ error: 'has_children' });
    const others = (await this.pool.query<{ n: number }>('select count(*)::int as n from person_record where person_id = $1 and (created_by is distinct from $2)', [nodeId, accountId])).rows[0]!.n;
    const reason = typeof reasonIn === 'string' && reasonIn.trim() ? reasonIn.trim().slice(0, 200) : 'أُضيف بالخطأ';
    if (!others) {
      await tx(this.pool, async c => { await changeSet(c, accountId, 'person.remove', { node: nodeId, reason }); await removePerson(c, nodeId, accountId); });
      return { state: 'applied' };
    }
    const pending = (await this.pool.query(`select 1 from change_set where kind = 'remove_person' and target_person_id = $1 and state = 'pending'`, [nodeId])).rowCount;
    if (pending) return { state: 'pending' };
    await tx(this.pool, c => this.changes.proposeRemoval(c, { person: nodeId, author: accountId, reason: `حذف من الشجرة: ${reason}` }));
    return { state: 'pending' };
  }
}


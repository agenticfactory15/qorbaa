import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { hiddenFrom } from '../policy/presence';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { ChangesService } from '../changes/changes.service';
import { addRelation, changeSet, cleanName, createPerson, lineageGroup, personOfAccount, type Gender } from './persons';

// Add a relative from any node (FR-013): father, mother, brother, sister, son, daughter, husband, wife; milk mother as the
// milk option (unconfirmed until she confirms, D-031, FR-014). Each added person is NEW and attached only to that node,
// so nobody gains access by it (D-045). Changing an existing parent link is a correction (sensitive, FR-026), not done here.

export const RELATIONS = ['father', 'mother', 'brother', 'sister', 'son', 'daughter', 'husband', 'wife', 'milk_mother'] as const;
export type RelationKind = (typeof RELATIONS)[number];
const bad = (error: string) => new BadRequestException({ error });

@Injectable()
export class RelativesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(ChangesService) private readonly changes: ChangesService) {}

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
  async getFacts(accountId: string, nodeId: string) {
    const { me, kin } = await this.access(accountId, nodeId);
    const p = (await this.pool.query<{ life_status: string; account_id: string | null; birth_calendar: string | null; birth_year: number | null; death_calendar: string | null; death_year: number | null }>(
      'select life_status, account_id, birth_calendar, birth_year, death_calendar, death_year from person where id = $1', [nodeId])).rows[0]!;
    const own = nodeId === me.personId;
    const registered = !!p.account_id && !own;
    return {
      life: p.life_status,
      birth: p.birth_year && p.birth_calendar && !registered ? { calendar: p.birth_calendar, year: p.birth_year } : null,
      death: p.death_year && p.death_calendar ? { calendar: p.death_calendar, year: p.death_year } : null,
      // What this viewer may change.
      can: own ? 'own' : !registered ? 'all' : kin.close(nodeId, me.personId) ? 'death' : 'none',
    };
  }

  async setFacts(accountId: string, nodeId: string, b: Record<string, unknown>) {
    const f = await this.getFacts(accountId, nodeId);
    if (f.can === 'none' || f.can === 'own') throw new ConflictException({ error: f.can === 'own' ? 'edit_in_profile' : 'registered_member' });
    const life = b.life;
    if (!['alive', 'deceased', 'unknown'].includes(life as string)) throw bad('life_invalid');
    if (f.can === 'death' && life !== 'deceased') throw new ConflictException({ error: 'registered_member' });
    const thisYear = new Date().getUTCFullYear();
    const year = (v: unknown): { calendar: 'hijri_umq' | 'greg'; year: number } | null => {
      if (v === null || v === undefined) return null;
      const o = v as { calendar?: unknown; year?: unknown };
      const y = Number(o.year);
      if (o.calendar === 'greg' && Number.isInteger(y) && y >= 500 && y <= thisYear) return { calendar: 'greg', year: y };
      if (o.calendar === 'hijri_umq' && Number.isInteger(y) && y >= 1 && y <= Math.floor((thisYear - 622) * 33 / 32) + 1) return { calendar: 'hijri_umq', year: y };
      throw bad('year_invalid');
    };
    const birth = f.can === 'all' ? year(b.birth) : undefined;
    const death = life === 'deceased' ? year(b.death) : null;
    const greg = (d: { calendar: string; year: number }) => (d.calendar === 'greg' ? d.year : Math.round(d.year * 32 / 33 + 622));
    const born = birth === undefined ? f.birth : birth;
    if (born && death && greg(death) < greg(born)) throw bad('death_before_birth');
    await tx(this.pool, async c => {
      const before = (await c.query('select life_status, birth_calendar, birth_year, death_calendar, death_year from person where id = $1 for update', [nodeId])).rows[0];
      if (birth !== undefined) await c.query('update person set birth_calendar = $2, birth_year = $3, birth_precision = $4 where id = $1', [nodeId, birth?.calendar ?? null, birth?.year ?? null, birth ? 'year' : null]);
      await c.query('update person set life_status = $2, death_calendar = $3, death_year = $4, death_precision = $5 where id = $1',
        [nodeId, life, death?.calendar ?? null, death?.year ?? null, death ? 'year' : null]);
      const cs = await changeSet(c, accountId, 'person.facts', { person: nodeId, before, after: { life_status: life, birth, death } });
      await c.query('update change_set set target_person_id = $2 where id = $1', [cs, nodeId]);
    });
    return this.getFacts(accountId, nodeId);
  }

  async add(accountId: string, nodeId: string, kindIn: unknown, nameIn: unknown, aliveIn: unknown, otherParentIn?: unknown): Promise<{ personId: string; name: string; alive: boolean | null }> {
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
    return tx(this.pool, async c => {
      const rec = async (personId: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0]!.id;
      const node = await rec(nodeId);
      // The family name follows the father's line for sons and daughters, and the node's family for siblings.
      const nodeGroup = await lineageGroup(c, nodeId);
      const groupId = ['son', 'daughter'].includes(kind) && nodeGender === 'm' ? nodeGroup : ['brother', 'sister', 'father'].includes(kind) ? nodeGroup : null;
      if (!name.family && groupId) name.family = (await c.query<{ name: string }>('select name from kin_group where id = $1', [groupId])).rows[0]!.name;
      const cs = await changeSet(c, accountId, `relative.add_${kind}`, { node: nodeId });
      const p = await createPerson(c, { name, gender, life, createdBy: accountId, groupId });
      if (kind === 'father' || kind === 'mother') await addRelation(c, 'PARENT_OF', p.recordId, node, 'confirmed', accountId, cs);
      if (kind === 'son' || kind === 'daughter') {
        await addRelation(c, 'PARENT_OF', node, p.recordId, 'confirmed', accountId, cs);
        // The other parent only as chosen (owner: a father may have two wives, so a wife is never assumed to be the mother).
        if (otherParent) await addRelation(c, 'PARENT_OF', await rec(otherParent), p.recordId, 'confirmed', accountId, cs);
      }
      if (kind === 'brother' || kind === 'sister') for (const par of [father, mother]) if (par) await addRelation(c, 'PARENT_OF', await rec(par), p.recordId, 'confirmed', accountId, cs);
      if (kind === 'husband') await addRelation(c, 'SPOUSE_OF', p.recordId, node, 'confirmed', accountId, cs);
      if (kind === 'wife') await addRelation(c, 'SPOUSE_OF', node, p.recordId, 'confirmed', accountId, cs);
      if (kind === 'milk_mother') {
        const rel = await addRelation(c, 'NURSED_BY', node, p.recordId, 'unconfirmed', accountId, cs);
        await c.query('insert into nursing (relation_id) values ($1)', [rel]);
      }
      return { personId: p.personId, name: name.given, alive: life === 'alive' ? true : life === 'deceased' ? false : null };
    });
  }

  // ---- Owner's report: «أمي زوجة أبي» and a duplicate added by mistake ----
  private async names(ids: string[]) {
    const r = await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [ids]);
    return new Map(r.rows.map(x => [x.person_id, x.given]));
  }

  /** His father's wives, offered as his mother when none is recorded (a man may have several wives, so never assumed). */
  async motherOptions(accountId: string, nodeId: string) {
    const { me, kin } = await this.access(accountId, nodeId);
    if (kin.parents(nodeId).some(p => !kin.male(p))) return [];
    const father = kin.parents(nodeId).find(p => kin.male(p));
    if (!father) return [];
    const wives = [...new Set(kin.marriages(father).map(m => m.spouse))];
    const hidden = await hiddenFrom(this.pool, kin, me.personId, wives);
    const nm = await this.names(wives);
    return wives.filter(w => !hidden.has(w)).map(w => ({ personId: w, name: nm.get(w) ?? '' }));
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
    await this.access(accountId, motherId);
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
}

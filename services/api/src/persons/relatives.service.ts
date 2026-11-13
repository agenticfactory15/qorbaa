import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { hiddenFrom } from '../policy/presence';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { addRelation, changeSet, cleanName, createPerson, lineageGroup, personOfAccount, type Gender } from './persons';

// Add a relative from any node (FR-013): father, mother, brother, sister, son, daughter, husband, wife; milk mother as the
// milk option (unconfirmed until she confirms, D-031, FR-014). Each added person is NEW and attached only to that node,
// so nobody gains access by it (D-045). Changing an existing parent link is a correction (sensitive, FR-026), not done here.

export const RELATIONS = ['father', 'mother', 'brother', 'sister', 'son', 'daughter', 'husband', 'wife', 'milk_mother'] as const;
export type RelationKind = (typeof RELATIONS)[number];
const bad = (error: string) => new BadRequestException({ error });

@Injectable()
export class RelativesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  /** The viewer and the node; the node must be one of his verified relatives (or himself). */
  async access(accountId: string, nodeId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    if (!/^[0-9a-f-]{36}$/.test(nodeId) || !(await this.kinship.connected(me.personId, nodeId))) throw new NotFoundException({ error: 'not_found' });
    const kin = (await this.kinship.engineFor(me.personId))!;
    if ((await hiddenFrom(this.pool, kin, me.personId, [nodeId])).size) throw new NotFoundException({ error: 'not_found' }); // D-101
    return { me, kin };
  }

  async add(accountId: string, nodeId: string, kindIn: unknown, nameIn: unknown, aliveIn: unknown): Promise<{ personId: string; name: string; alive: boolean | null }> {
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
        // the other parent when the node has exactly one current spouse
        const spouses = kin.marriages(nodeId).filter(m => !m.ended);
        if (spouses.length === 1) await addRelation(c, 'PARENT_OF', await rec(spouses[0]!.spouse), p.recordId, 'confirmed', accountId, cs);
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
}

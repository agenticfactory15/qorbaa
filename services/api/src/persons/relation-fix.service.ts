import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { refreshComponents } from '../kinship/graph';
import { familyOfPerson } from '../changes/executed';
import { assertEditAllowed } from '../moderation/edit-restriction';
import { hiddenFrom } from '../policy/presence';
import { RolesService } from '../roles/roles.service';
import { requireAdminFamilyPerson } from './admin-scope';
import { changeSet, type Db } from './persons';
import { RelativesService } from './relatives.service';

// D-313 (owner, 2026-12-19): a wrong link in the tree is corrected without removing anyone. «علاقاته» in a person's edit
// screen lists his father, mother, children, wives or husband and milk mother; each can be undone («ليست صحيحة»), and a
// marriage can be ended (the reason is not asked, owner 2026-12-19). Allowed at once, with no approvals, to the family's moderators,
// the platform admin and whoever added that link. A registered person on either side is told. Disputed links are shown,
// never settled here; a link still waiting for the other family's acceptance has its own undo.

export type RelationKind = 'father' | 'mother' | 'child' | 'spouse' | 'milk_mother' | 'milk_child';
export interface PersonRelation { id: string; kind: RelationKind; personId: string; name: string; ended: boolean; disputed: boolean; canFix: boolean;
  /** #304: a woman hidden from him (D-101), shown to a family moderator only as «كريمة من العائلة»: no name, no id. */
  anonymous?: true }

const ID = /^[0-9a-f-]{36}$/;
const bad = (error: string) => new BadRequestException({ error });

interface Row {
  id: string; type: 'PARENT_OF' | 'SPOUSE_OF' | 'NURSED_BY'; status: string; limited: boolean; created_by: string | null;
  from_p: string; to_p: string; from_g: 'm' | 'f'; ended: boolean;
}

const ROWS = `select r.id, r.type, r.status, r.limited_family_link as limited, r.created_by, a.person_id as from_p, b.person_id as to_p,
                     pf.gender as from_g, exists (select 1 from marriage_event e where e.relation_id = r.id and e.kind = 'end') as ended
                from relation r
                join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                join person pf on pf.id = a.person_id and pf.removed_at is null
                join person pt on pt.id = b.person_id and pt.removed_at is null
               where (a.person_id = $1 or b.person_id = $1) and a.person_id <> b.person_id`;

function kindOf(r: Row, person: string): RelationKind {
  if (r.type === 'SPOUSE_OF') return 'spouse';
  if (r.type === 'NURSED_BY') return r.from_p === person ? 'milk_mother' : 'milk_child';
  return r.to_p === person ? (r.from_g === 'm' ? 'father' : 'mother') : 'child';
}
const other = (r: Row, person: string) => (r.from_p === person ? r.to_p : r.from_p);

@Injectable()
export class RelationFixService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(RelativesService) private readonly relatives: RelativesService,
    @Inject(RolesService) private readonly roles: RolesService) {}

  /** Whether this account corrects this link: he added it, he is a platform admin, or he moderates either person's family. */
  private async may(c: Db, accountId: string, r: Row, person: string): Promise<boolean> {
    if (r.created_by === accountId) return true;
    if (await this.roles.has(accountId, 'super_admin')) return true;
    return (await this.relatives.moderatedFamilyOf(c, accountId, person)) !== null
      || (await this.relatives.moderatedFamilyOf(c, accountId, other(r, person))) !== null;
  }

  private async moderates(c: Db, accountId: string, r: Row, person: string): Promise<boolean> {
    return (await this.relatives.moderatedFamilyOf(c, accountId, person)) !== null
      || (await this.relatives.moderatedFamilyOf(c, accountId, other(r, person))) !== null;
  }

  private async list(person: string, hidden: Set<string>, canFix: (r: Row) => Promise<boolean>, anon?: (r: Row) => Promise<boolean>): Promise<PersonRelation[]> {
    const rows = (await this.pool.query<Row>(`${ROWS} order by r.created_at, r.id`, [person])).rows.filter(r => !r.limited);
    const out: PersonRelation[] = [];
    for (const r of rows) {
      const id = other(r, person);
      if (hidden.has(id)) {
        // #304 (owner, 2026-12-19, D-314 amending D-101 for this case only): his family's moderator sees that a link
        // exists and may undo it, never who she is: no name, no person id, nothing else about her.
        if (anon && await anon(r)) out.push({ id: r.id, kind: kindOf(r, person), personId: '', name: 'كريمة من العائلة', ended: r.ended,
          disputed: r.status === 'disputed', canFix: r.status !== 'disputed', anonymous: true });
        continue;
      }
      out.push({ id: r.id, kind: kindOf(r, person), personId: id, name: await this.relatives.label(id), ended: r.ended,
        disputed: r.status === 'disputed', canFix: r.status !== 'disputed' && await canFix(r) });
    }
    return out;
  }

  /** A member's view: people hidden from him (D-101) are left out, as everywhere. */
  async relations(accountId: string, person: string) {
    const { me, kin } = await this.relatives.access(accountId, person);
    const rows = (await this.pool.query<Row>(ROWS, [person])).rows;
    const hidden = await hiddenFrom(this.pool, kin, me.personId, rows.map(r => other(r, person)));
    return this.list(person, hidden, r => this.may(this.pool, accountId, r, person), r => this.moderates(this.pool, accountId, r, person));
  }

  /** The platform admin's console (after step-up, checked by the controller): the family's maintenance view (D-165). */
  async adminRelations(familyId: string, person: string) {
    await requireAdminFamilyPerson(this.pool, familyId, person);
    return this.list(person, new Set(), async () => true);
  }

  async remove(accountId: string, person: string, relationId: unknown, reasonIn: unknown, adminFamily?: string) {
    return this.apply(accountId, person, relationId, adminFamily, async (c, r, family) => {
      const reason = typeof reasonIn === 'string' && reasonIn.trim() ? reasonIn.trim().slice(0, 200) : 'أُضيفت بالخطأ';
      const cs = await changeSet(c, accountId, 'relation.remove', { node: person, reason, relation: r }, 'normal', 'applied', family);
      await c.query('update change_set set target_person_id = $2 where id = $1', [cs, person]);
      await c.query('delete from relation where id = $1', [r.id]);
      await this.roles.audit(c, accountId, 'relation.remove', `relation:${r.id}`, { person, other: other(r, person), type: r.type, reason, change: cs, family });
    });
  }

  /** Owner, 2026-12-19: «يكفي انتهاء العلاقة بين الزوجين … فلا يهمنا السبب»: the end is recorded with no reason ('unknown'). */
  async end(accountId: string, person: string, relationId: unknown, adminFamily?: string) {
    return this.apply(accountId, person, relationId, adminFamily, async (c, r, family) => {
      if (r.type !== 'SPOUSE_OF') throw bad('not_marriage');
      if (r.ended) throw new ConflictException({ error: 'already_ended' });
      const cs = await changeSet(c, accountId, 'relation.end', { node: person, relation: r.id }, 'normal', 'applied', family);
      await c.query('update change_set set target_person_id = $2 where id = $1', [cs, person]);
      await c.query(`insert into marriage_event (relation_id, kind, end_reason) values ($1, 'end', 'unknown')`, [r.id]);
      await this.roles.audit(c, accountId, 'relation.end', `relation:${r.id}`, { person, other: other(r, person), change: cs, family });
    });
  }

  private async apply(accountId: string, person: string, relationId: unknown, adminFamily: string | undefined,
    act: (c: Db, r: Row, family: string | null) => Promise<void>) {
    if (typeof relationId !== 'string' || !ID.test(relationId)) throw new NotFoundException({ error: 'not_found' });
    if (adminFamily === undefined) await this.relatives.access(accountId, person);
    else await requireAdminFamilyPerson(this.pool, adminFamily, person);
    const r0 = (await this.pool.query<Row>(`${ROWS} and r.id = $2`, [person, relationId])).rows[0];
    if (!r0 || r0.limited) throw new NotFoundException({ error: 'not_found' });
    if (adminFamily === undefined) {
      // The person on the other side must be one he may see (D-101): he never acts on a link he cannot see.
      const { me, kin } = await this.relatives.access(accountId, person);
      // #304 (D-314): except for his family's moderator, who may undo it without seeing her.
      if ((await hiddenFrom(this.pool, kin, me.personId, [other(r0, person)])).size && !(await this.moderates(this.pool, accountId, r0, person))) throw new NotFoundException({ error: 'not_found' });
    }
    if (r0.status === 'disputed') throw new ConflictException({ error: 'disputed' });
    if (adminFamily === undefined && !(await this.may(this.pool, accountId, r0, person))) throw new ForbiddenException({ error: 'not_allowed' });
    await tx(this.pool, async c => {
      const r = (await c.query<Row>(`${ROWS} and r.id = $2`, [person, relationId])).rows[0];
      await c.query('select id from relation where id = $1 for update', [relationId]);
      if (!r || r.limited) throw new NotFoundException({ error: 'not_found' });
      if (r.status === 'disputed') throw new ConflictException({ error: 'disputed' });
      await assertEditAllowed(c, accountId, [{ personId: r.from_p }, { personId: r.to_p }], { relational: true });
      const family = adminFamily ?? await familyOfPerson(c, person);
      await act(c, r, family);
      await refreshComponents(c, [r.from_p, r.to_p]);
      // A registered person on either side is told (content-free: the inbox shows what changed after its own checks).
      const { rows: told } = await c.query<{ account_id: string }>(
        `select account_id from person where id = any($1::uuid[]) and account_id is not null and account_id <> $2`, [[r.from_p, r.to_p], accountId]);
      for (const t of told) {
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'relation_fixed', $2, $3) on conflict do nothing`,
          [t.account_id, `relation:${r.id}`, `relfix:${r.id}:${t.account_id}:${Date.now()}`]);
      }
    });
    return { ok: true };
  }
}

import { ForbiddenException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { NO_FAMILY_SQL } from '../persons/admin-scope';

// Edit restrictions (ticket #147): the ONE central check for tree writes. A restriction imposed by the moderator of family F
// limits a member's edits of F's data only. The families a write touches come from the data actually touched: a person's
// own lineage families, or (with none) the families he is attached to (D-210), plus the families of his linked record.
// If one indivisible operation touches F's data, every person it touches must pass F's rule (the most restrictive wins).
// Level 'self': own facts only, never a relation or link. Level 'family': himself and his direct family (parents,
// children, siblings, spouses). Refusals are a generic 403 that never mentions a restriction. Nothing here is ever sent
// to a member, except the derived edit level on a person card (no reason, no word «restriction»).

type Db = Pool | PoolClient;
export type EditLevel = 'full' | 'own' | 'none';
export interface EditTarget { personId: string | null | undefined; familyIds?: string[] }
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

/** The families each person's data belongs to (lineage; else attached via confirmed relations; with `links`, also the linked family). */
async function familyScopes(c: Db, persons: string[], links: boolean): Promise<Set<string>> {
  if (!persons.length) return new Set();
  const r = await c.query<{ fam: string }>(
    `with recursive attached_reach(curr_id, seen) as (
       select p.id, array[p.id] from person p
        where p.id = any($1::uuid[]) and p.removed_at is null and ${NO_FAMILY_SQL('p')}
       union all
       select nxt.person_id, ar.seen || nxt.person_id
         from attached_reach ar
         join person_record pr on pr.person_id = ar.curr_id
         join lateral (
           select pb.person_id from relation r join person_record pb on pb.id = r.to_record
            where r.from_record = pr.id and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed' and not r.limited_family_link
           union all
           select pa.person_id from relation r join person_record pa on pa.id = r.from_record
            where r.to_record = pr.id and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed' and not r.limited_family_link
         ) nxt on true
         join person np on np.id = nxt.person_id and np.removed_at is null
        where not (nxt.person_id = any(ar.seen)) and cardinality(ar.seen) < 12
     )
     select m.group_id as fam from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
      where m.person_id = any($1::uuid[]) and m.basis = 'lineage' and m.status = 'active'
     union
     select fm.group_id from attached_reach ar
       join membership fm on fm.person_id = ar.curr_id and fm.basis = 'lineage' and fm.status = 'active'
       join kin_group fg on fg.id = fm.group_id and fg.kind = 'family' and fg.merged_into is null and fg.archived_at is null
     ${links ? 'union select family_id from person_family_link where person_id = any($1::uuid[])' : ''}`, [persons]);
  return new Set(r.rows.map(x => x.fam));
}

/** Himself and his direct family: parents, children, siblings (also half), spouses. Confirmed relations only. */
async function directFamily(c: Db, me: string): Promise<Set<string>> {
  const r = await c.query<{ pid: string }>(
    `with e as (select r.type, a.person_id as f, b.person_id as t from relation r
                  join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                 where r.status = 'confirmed' and r.type in ('PARENT_OF', 'SPOUSE_OF') and (a.person_id = $1 or b.person_id = $1 or r.type = 'PARENT_OF'))
     select t as pid from e where type = 'PARENT_OF' and f = $1
     union select f from e where type = 'PARENT_OF' and t = $1
     union select t from e where type = 'SPOUSE_OF' and f = $1
     union select f from e where type = 'SPOUSE_OF' and t = $1
     union select s.t from e p join e s on s.type = 'PARENT_OF' and s.f = p.f where p.type = 'PARENT_OF' and p.t = $1`, [me]);
  return new Set([me, ...r.rows.map(x => x.pid)]);
}

/** Whether the write is allowed for this account (no restriction: always). `relational`: it creates or changes a link to another person. `bulk`: a multi-record batch. */
export async function editAllowed(c: Db, account: string | null | undefined, targets: EditTarget[], o: { relational?: boolean; bulk?: boolean } = {}): Promise<boolean> {
  if (!account) return true;
  const rs = (await c.query<{ family_id: string; level: 'family' | 'self' }>('select family_id, level from edit_restriction where account_id = $1 and lifted_at is null', [account])).rows;
  if (!rs.length) return true;
  const persons = [...new Set(targets.map(t => t.personId).filter((x): x is string => typeof x === 'string' && ID.test(x)))];
  // A linked record's other family counts only when the write changes links (owner's note 1: a restriction in G does not
  // reach F's own record of her for a plain facts edit).
  const touched = await familyScopes(c, persons, !!o.relational);
  for (const t of targets) for (const f of t.familyIds ?? []) touched.add(f);
  const active = rs.filter(r => touched.has(r.family_id));
  if (!active.length) return true; // a restriction in F does not reach independent data of another family
  if (o.bulk) return false;
  const me = (await c.query<{ id: string }>('select id from person where account_id = $1', [account])).rows[0]?.id;
  if (!me) return false;
  if (active.some(r => r.level === 'self')) return !o.relational && persons.every(p => p === me);
  const mine = await directFamily(c, me);
  return persons.every(p => mine.has(p));
}

/** An edit refusal raised by the pre-write guard, keeping the public response generic. */
export class EditNotAllowed extends ForbiddenException {
  constructor() { super({ error: 'not_allowed' }); }
}

/** The central guard: call it inside the transaction, before the data is committed. */
export async function assertEditAllowed(c: Db, account: string | null | undefined, targets: EditTarget[], o: { relational?: boolean; bulk?: boolean } = {}): Promise<void> {
  if (!await editAllowed(c, account, targets, o)) throw new EditNotAllowed();
}

/** What the person card offers this viewer: 'full' (edit, add, remove, link), 'own' (his own facts only) or 'none'. */
export async function editLevelOf(c: Db, account: string, personId: string): Promise<EditLevel> {
  const t = [{ personId }];
  if (await editAllowed(c, account, t, { relational: true })) return 'full';
  return await editAllowed(c, account, t) ? 'own' : 'none';
}

/** Whether the account may import: a restriction in any family his own person belongs to refuses it. */
export async function canImport(c: Db, account: string): Promise<boolean> {
  const me = (await c.query<{ id: string }>('select id from person where account_id = $1', [account])).rows[0]?.id;
  return (await editAllowed(c, account, [{ personId: me }], { bulk: true })) && importRole(c, account);
}

/**
 * #152 (§2, D-216): importing into a family is the moderator's, in every mode. A family that has no active moderator
 * is still being founded, and its import stays open (its founder becomes the moderator when he starts it). A person
 * with no family imports his own tree. The super admin keeps the platform's rights.
 */
export async function importRole(c: Db, account: string): Promise<boolean> {
  const r = (await c.query<{ fam: string | null; admin: boolean; mod: boolean; any_mod: boolean }>(
    `with me as (select id from person where account_id = $1),
          fam as (select m.group_id from membership m join kin_group g on g.id = m.group_id and g.kind = 'family' and g.merged_into is null
                   where m.person_id = (select id from me) and m.status = 'active' order by (m.basis = 'lineage') desc, g.id limit 1)
     select (select group_id from fam) as fam,
            exists (select from role_assignment where account_id = $1 and role = 'super_admin' and ends is null) as admin,
            exists (select from role_assignment where account_id = $1 and role = 'family_moderator' and ends is null and scope_id = (select group_id from fam)) as mod,
            exists (select from role_assignment where role = 'family_moderator' and ends is null and scope_id = (select group_id from fam)) as any_mod`, [account])).rows[0]!;
  return !r.fam || r.admin || r.mod || !r.any_mod;
}

/** The edit check for a change_set about to be written: its kind says whether it is own facts or a relation, and its payload names who it touches. */
export async function assertChangeAllowed(c: Db, account: string | null, kind: string, p: Record<string, unknown>): Promise<void> {
  if (!account) return;
  const facts = kind === 'person.facts' || kind === 'profile.birth' || kind === 'profile.name_details';
  const ids = [p.node, p.person, p.mother, p.matched].filter((x): x is string => typeof x === 'string');
  const fam = typeof p.family === 'string' && ID.test(p.family) ? [p.family] : [];
  await assertEditAllowed(c, account, ids.map((personId, i) => ({ personId, familyIds: i === 0 ? fam : [] })), { relational: !facts });
}

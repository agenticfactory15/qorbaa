import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Kinship, MahramResult } from '@qurba/kinship';
import { PG } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { limitedRelatives } from '../persons/limited-relatives';
import { allowed, PolicyService, type Field } from '../policy/policy.service';
import { RolesService, type Role } from '../roles/roles.service';

// Centralized access model (GAP-R5, D-275, CONTRACTS §C0.2): separates kinship geometry, person scope & visibility,
// verified lineage membership, family-service access, admin authority, and branded app eligibility.
// Stage 1: standalone tested predicates + additive family_id backfill; existing component-based callers migrate in Stages 2–5.

export type AdminPower = 'moderator' | 'treasurer' | 'fund_reviewer' | Role;
const ROLE_MAP: Record<string, Role> = {
  moderator: 'family_moderator',
  family_moderator: 'family_moderator',
  treasurer: 'fund_treasurer',
  fund_treasurer: 'fund_treasurer',
  fund_reviewer: 'fund_reviewer',
  super_admin: 'super_admin',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export { kinNodes } from './scope-check';
import { kinNodes } from './scope-check';
const SAFE_SQL_REF = /^([A-Za-z_][A-Za-z0-9_.]*|\$\d+(::uuid)?)$/;
function assertSqlRef(ref: string): string {
  if (!SAFE_SQL_REF.test(ref)) throw new Error(`Unsafe SQL reference in access helper: ${ref}`);
  return ref;
}

/**
 * SQL fragment: `personRef` holds active lineage membership in an unarchived, non-merged family matching `groupRef`.
 * Callers must enforce `removed_at is null` on the person table in the outer query.
 */
export const IN_LINEAGE_FAMILY_SQL = (personRef: string, groupRef: string) => {
  const p = assertSqlRef(personRef), g = assertSqlRef(groupRef);
  return `exists (
  select 1 from membership m
  join kin_group g on g.id = m.group_id
  where m.person_id = ${p} and m.group_id = ${g}
    and m.basis = 'lineage' and m.status = 'active'
    and g.kind = 'family' and g.merged_into is null and g.archived_at is null
)`;
};

/**
 * SQL fragment: `aRef` and `bRef` share at least one active lineage family.
 * Callers must enforce `removed_at is null` on both person rows in the outer query.
 */
export const SAME_LINEAGE_FAMILY_SQL = (aRef: string, bRef: string) => {
  const a = assertSqlRef(aRef), b = assertSqlRef(bRef);
  return `exists (
  select 1 from membership ma
  join membership mb on mb.group_id = ma.group_id
  join kin_group g on g.id = ma.group_id
  where ma.person_id = ${a} and mb.person_id = ${b}
    and ma.basis = 'lineage' and ma.status = 'active'
    and mb.basis = 'lineage' and mb.status = 'active'
    and g.kind = 'family' and g.merged_into is null and g.archived_at is null
)`;
};

/**
 * Recursive SQL fragment resolving attached non-family person IDs reachable from active lineage members of `groupRef`
 * via confirmed non-limited graph edges without touching `component_id`.
 */
export const ATTACHED_FAMILY_PERSONS_SQL = (groupRef: string) => {
  const g = assertSqlRef(groupRef);
  return `with recursive fam_reach(person_id, seen) as (
  select m.person_id, array[m.person_id]
    from membership m
    join kin_group kg on kg.id = m.group_id
    join person p on p.id = m.person_id and p.removed_at is null
   where m.group_id = ${g} and m.basis = 'lineage' and m.status = 'active'
     and kg.kind = 'family' and kg.merged_into is null and kg.archived_at is null
  union all
  select nxt.person_id, fr.seen || nxt.person_id
    from fam_reach fr
    join person_record pr on pr.person_id = fr.person_id
    join lateral (
      select pb.person_id from relation r
        join person_record pb on pb.id = r.to_record
       where r.from_record = pr.id and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed' and not r.limited_family_link
      union all
      select pa.person_id from relation r
        join person_record pa on pa.id = r.from_record
       where r.to_record = pr.id and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed' and not r.limited_family_link
    ) nxt on true
    join person np on np.id = nxt.person_id and np.removed_at is null
   where not (nxt.person_id = any(fr.seen))
     and cardinality(fr.seen) < 12
)
select distinct fr.person_id
  from fam_reach fr
  join person fp on fp.id = fr.person_id and fp.removed_at is null
 where not exists (
   select 1 from membership nm join kin_group ng on ng.id = nm.group_id
    where nm.person_id = fp.id and nm.basis = 'lineage' and nm.status = 'active'
      and ng.kind = 'family' and ng.merged_into is null and ng.archived_at is null
 )`;
};

export interface KinshipSummary {
  connected: boolean;
  close: boolean;
  degree: number | null;
  mahram: MahramResult | null;
}

export interface FamilyServiceItem {
  authorPersonId: string;
  authorAccountId?: string | null;
  audience: string;
  familyId?: string | null;
}

export interface EligibleAppGroup {
  id: string;
  kind: string;
  name: string;
}

@Injectable()
export class AccessService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinshipSvc: KinshipService,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(RolesService) private readonly roles: RolesService,
  ) {}

  private async activePerson(personId: string): Promise<{ personId: string; accountId: string | null } | null> {
    if (!UUID_RE.test(personId)) return null;
    const r = await this.pool.query<{ id: string; account_id: string | null }>(
      `select p.id, case when a.status = 'active' then p.account_id else null end as account_id
         from person p left join account a on a.id = p.account_id
        where p.id = $1::uuid and p.removed_at is null`,
      [personId],
    );
    return r.rows[0] ? { personId: r.rows[0].id, accountId: r.rows[0].account_id } : null;
  }

  private async activeAccountPerson(accountId: string): Promise<{ accountId: string; personId: string } | null> {
    if (!UUID_RE.test(accountId)) return null;
    const r = await this.pool.query<{ account_id: string; person_id: string }>(
      `select a.id as account_id, p.id as person_id
         from account a join person p on p.account_id = a.id
        where a.id = $1::uuid and a.status = 'active' and p.removed_at is null`,
      [accountId],
    );
    return r.rows[0] ? { accountId: r.rows[0].account_id, personId: r.rows[0].person_id } : null;
  }

  /** Resolves a local or cross-component limited-link Kinship engine containing both persons. */
  private async bridgedKin(viewerPersonId: string, targetPersonId: string, viewerAccountId: string | null): Promise<Kinship | null> {
    const local = await this.kinshipSvc.engineFor(viewerPersonId);
    if (local?.has(viewerPersonId) && local.has(targetPersonId) && local.connected(viewerPersonId, targetPersonId)) {
      return local;
    }
    if (viewerAccountId) {
      const { engines } = await limitedRelatives(this.pool, viewerPersonId, viewerAccountId, { id: targetPersonId, local: false });
      const bridge = [...engines.values()].find(k => k.has(viewerPersonId) && k.has(targetPersonId) && k.connected(viewerPersonId, targetPersonId));
      if (bridge) return bridge;
    }
    return null;
  }

  /** C0.2 predicate 1: pure kinship geometry. Never grants resource access by itself. */
  async kinship(personA: string, personB: string): Promise<KinshipSummary> {
    if (!UUID_RE.test(personA) || !UUID_RE.test(personB)) {
      return { connected: false, close: false, degree: null, mahram: null };
    }
    if (personA === personB) return { connected: true, close: true, degree: 0, mahram: null };
    const local = await this.kinshipSvc.engineFor(personA);
    if (local?.has(personB)) {
      return {
        connected: local.connected(personA, personB),
        close: local.close(personA, personB),
        degree: local.degree(personA, personB),
        mahram: local.mahram(personA, personB),
      };
    }
    const viewer = await this.activePerson(personA);
    if (viewer?.accountId) {
      const bridge = await this.bridgedKin(personA, personB, viewer.accountId);
      if (bridge) {
        return {
          connected: bridge.connected(personA, personB),
          close: bridge.close(personA, personB),
          degree: bridge.degree(personA, personB),
          mahram: bridge.mahram(personA, personB),
        };
      }
    }
    return { connected: false, close: false, degree: null, mahram: null };
  }

  private async sameLineageFamily(a: string, b: string): Promise<boolean> {
    if (!UUID_RE.test(a) || !UUID_RE.test(b)) return false;
    const r = await this.pool.query(
      `select 1 where ${SAME_LINEAGE_FAMILY_SQL('$1::uuid', '$2::uuid')}
         and not exists (select 1 from person p where p.id in ($1::uuid, $2::uuid) and p.removed_at is not null)`,
      [a, b],
    );
    return !!r.rowCount;
  }

  /** C0.2 predicate 3: D-047 relative scope — same active lineage family OR confirmed close kinship / limited bridge. */
  async inScope(viewerPersonId: string, targetPersonId: string): Promise<boolean> {
    if (!UUID_RE.test(viewerPersonId) || !UUID_RE.test(targetPersonId)) return false;
    const viewer = await this.activePerson(viewerPersonId);
    const target = await this.activePerson(targetPersonId);
    if (!viewer || !target) return false;
    if (viewerPersonId === targetPersonId) return true;
    const kin = await this.bridgedKin(viewerPersonId, targetPersonId, viewer.accountId);
    if (kin && kin.connected(viewerPersonId, targetPersonId) && kin.close(viewerPersonId, targetPersonId)) return true;
    return this.sameLineageFamily(viewerPersonId, targetPersonId);
  }

  /** C0.2 predicate 2: person field visibility = inScope(viewer, owner) first, then audience/D-101/block rules. */
  async seePerson(viewerPersonId: string, ownerPersonId: string, fields: Field[]): Promise<Set<Field>> {
    if (!(await this.inScope(viewerPersonId, ownerPersonId))) return new Set();
    const viewerAcc = await this.activePerson(viewerPersonId);
    const kin = await this.bridgedKin(viewerPersonId, ownerPersonId, viewerAcc?.accountId ?? null);
    const owner = await this.policy.subject(ownerPersonId);
    const viewer = await this.policy.subject(viewerPersonId);
    const out = new Set<Field>();
    if (!kin || !owner || !viewer) return out;
    const blocked = await this.policy.blockedEither(viewer.accountId, owner.accountId);
    for (const f of fields) if (allowed(kin, viewerPersonId, viewer.gender, owner, f, blocked)) out.add(f);
    return out;
  }

  /** C0.2 predicate 4: active lineage membership in an unarchived, non-merged family. */
  async lineageMember(personId: string, familyGroupId: string): Promise<boolean> {
    if (!UUID_RE.test(personId) || !UUID_RE.test(familyGroupId)) return false;
    const r = await this.pool.query(
      `select 1 from person p where p.id = $1::uuid and p.removed_at is null and ${IN_LINEAGE_FAMILY_SQL('$1::uuid', '$2::uuid')}`,
      [personId, familyGroupId],
    );
    return !!r.rowCount;
  }

  /** All active lineage family IDs belonging to an unremoved person. */
  async activeLineageFamilyIds(personId: string): Promise<string[]> {
    if (!UUID_RE.test(personId)) return [];
    const r = await this.pool.query<{ id: string }>(
      `select distinct g.id
         from membership m
         join person p on p.id = m.person_id
         join kin_group g on g.id = m.group_id
        where m.person_id = $1::uuid
          and p.removed_at is null
          and m.basis = 'lineage' and m.status = 'active'
          and g.kind = 'family' and g.merged_into is null and g.archived_at is null
        order by g.id`,
      [personId],
    );
    return r.rows.map(x => x.id);
  }

  /** Single unambiguous active lineage family ID of an unremoved person (null if 0 or >1). */
  async activeLineageFamilyId(personId: string): Promise<string | null> {
    const ids = await this.activeLineageFamilyIds(personId);
    return ids.length === 1 ? ids[0]! : null;
  }

  /** Active lineage membership in `groupId` directly or via a child family under `groupId` (fakhdh / tribe). */
  async inLineageGroup(personId: string, groupId: string): Promise<boolean> {
    if (!UUID_RE.test(personId) || !UUID_RE.test(groupId)) return false;
    const r = await this.pool.query(
      `select 1
         from membership m
         join person p on p.id = m.person_id
         join kin_group g on g.id = m.group_id
        where m.person_id = $1::uuid
          and p.removed_at is null
          and m.basis = 'lineage' and m.status = 'active'
          and g.archived_at is null and g.merged_into is null
          and (g.id = $2::uuid or g.parent_group_id = $2::uuid)
        limit 1`,
      [personId, groupId],
    );
    return !!r.rowCount;
  }

  /**
   * C0.2 predicate 5 (FB-AC01): family-service access.
   * Lineage members follow item audience + blocks. Non-lineage relatives may see only `close` or `mahrams_women` items
   * authored by an in-scope relative (never `'verified'` across family boundary).
   */
  async familyService(viewerAccountId: string, familyGroupId: string, item: FamilyServiceItem): Promise<boolean> {
    if (!UUID_RE.test(viewerAccountId) || !UUID_RE.test(familyGroupId) || !UUID_RE.test(item.authorPersonId)) return false;
    if (item.familyId && item.familyId !== familyGroupId) return false;
    const viewer = await this.activeAccountPerson(viewerAccountId);
    const author = await this.activePerson(item.authorPersonId);
    if (!viewer || !author) return false;
    if (viewer.personId === item.authorPersonId) {
      return !item.familyId || item.familyId === familyGroupId;
    }
    const authorAccountId = item.authorAccountId !== undefined ? item.authorAccountId : author.accountId;
    if (await this.policy.blockedEither(viewerAccountId, authorAccountId)) return false;

    if (item.audience === 'verified') {
      if (!(await this.lineageMember(viewer.personId, familyGroupId))) return false;
      // When family_id is NULL/omitted (pre-Stage-2 or non-lineage), require author lineage membership in this family too.
      if (!item.familyId && !(await this.lineageMember(item.authorPersonId, familyGroupId))) return false;
      return true;
    }
    if (!(await this.inScope(viewer.personId, item.authorPersonId))) return false;
    const kin = await this.bridgedKin(viewer.personId, item.authorPersonId, viewerAccountId);
    if (!kin || !kin.connected(viewer.personId, item.authorPersonId)) return false;
    if (item.audience === 'close') {
      return kin.close(item.authorPersonId, viewer.personId);
    }
    if (item.audience === 'mahrams_women') {
      // Evaluate strictly as explicit 'mahrams_women' item audience, never owner's personal profile_audience.
      const viewerSub = await this.policy.subject(viewer.personId);
      const authorSub = await this.policy.subject(item.authorPersonId);
      if (!viewerSub || !authorSub) return false;
      return allowed(
        kin,
        viewer.personId,
        viewerSub.gender,
        { ...authorSub, audiences: { ...authorSub.audiences, profile: 'mahrams_women' } },
        'profile',
        false,
      );
    }
    return false;
  }

  /** C0.2 predicate 6: family/fund/admin authority strictly bound to active lineage membership in that family. */
  async adminOf(accountId: string, familyGroupId: string, power: AdminPower = 'moderator'): Promise<boolean> {
    if (!UUID_RE.test(accountId) || !UUID_RE.test(familyGroupId)) return false;
    const role = ROLE_MAP[power];
    if (!role) return false;
    const activeAcc = await this.pool.query('select 1 from account where id = $1::uuid and status = $2', [accountId, 'active']);
    if (!activeAcc.rowCount) return false;
    if (role === 'super_admin') {
      return this.roles.has(accountId, 'super_admin', null);
    }
    const viewer = await this.activeAccountPerson(accountId);
    if (!viewer) return false;
    if (!(await this.lineageMember(viewer.personId, familyGroupId))) return false;
    if (role === 'fund_treasurer' || role === 'fund_reviewer') {
      const f = await this.pool.query<{ id: string }>("select id from fund where group_id = $1::uuid and status <> 'suspended' limit 1", [familyGroupId]);
      const fundId = f.rows[0]?.id;
      return fundId ? this.roles.has(accountId, role, fundId) : false;
    }
    return this.roles.has(accountId, role, familyGroupId);
  }

  /** C0.2 predicate 7 / ADR-5 / E3 v2: eligible family/fakhdh/tribe groups via active lineage CTE, cycle-safe. */
  async appEligible(personId: string): Promise<{ groups: EligibleAppGroup[]; hierarchy_corrupt: boolean }> {
    if (!UUID_RE.test(personId)) return { groups: [], hierarchy_corrupt: false };
    const r = await this.pool.query<{ id: string; kind: string; name: string; cyclic: boolean; depth: number }>(
      `with recursive base_fam as (
         select m.person_id, (array_agg(g.id))[1] as family_id
           from membership m
           join kin_group g on g.id = m.group_id
           join person p on p.id = m.person_id
          where m.person_id = $1::uuid
            and p.removed_at is null
            and m.basis = 'lineage'
            and m.status = 'active'
            and g.kind = 'family'
            and g.archived_at is null
            and g.merged_into is null
            and not exists (
              select 1 from verification_case vc
               where vc.target_person_id = m.person_id and vc.state in ('open', 'paused', 'rejected')
            )
            and not exists (
              select 1 from relation pr
               join person_record cr on cr.id = pr.to_record
               join person_record fr on fr.id = pr.from_record
               join person f on f.id = fr.person_id and f.gender = 'm'
              where cr.person_id = m.person_id
                and pr.type = 'PARENT_OF'
                and pr.status in ('unconfirmed', 'disputed')
            )
            and not exists (
              select 1 from relation pr
               join person_record cr on cr.id = pr.to_record
               join person_record fr on fr.id = pr.from_record
               join person f on f.id = fr.person_id and f.gender = 'm' and f.removed_at is null
               join membership fm on fm.person_id = f.id and fm.basis = 'lineage' and fm.status = 'active'
               join kin_group fg on fg.id = fm.group_id and fg.kind = 'family' and fg.archived_at is null and fg.merged_into is null
              where cr.person_id = m.person_id
                and pr.type = 'PARENT_OF'
                and pr.status = 'confirmed'
                and fg.id <> g.id
            )
          group by m.person_id
         having count(*) = 1
       ),
       anc as (
         select g.id, g.kind, g.name, g.parent_group_id, array[g.id] as path, false as cyclic, 0 as depth
           from base_fam bf
           join kin_group g on g.id = bf.family_id
         union all
         select pg.id, pg.kind, pg.name, pg.parent_group_id,
                anc.path || pg.id, pg.id = any(anc.path) as cyclic, anc.depth + 1 as depth
           from anc
           join kin_group pg on pg.id = anc.parent_group_id
          where not anc.cyclic
            and anc.depth < 10
            and anc.parent_group_id is not null
            and pg.kind in ('fakhdh', 'tribe')
            and pg.archived_at is null
            and pg.merged_into is null
       )
       select id, kind, name, cyclic, depth from anc`,
      [personId],
    );
    const corrupt = r.rows.some(x => x.cyclic);
    const groups = new Map<string, EligibleAppGroup>();
    for (const row of r.rows) {
      if (row.cyclic) continue;
      // When any hierarchy cycle exists above the family anchor, drop all depth > 0 ancestors (E3 v2).
      if (corrupt && row.depth > 0) continue;
      if (!groups.has(row.id)) groups.set(row.id, { id: row.id, kind: row.kind, name: row.name });
    }
    return { groups: [...groups.values()], hierarchy_corrupt: corrupt };
  }

  /** Batch E3 v2 eligibility check returning active recipient account IDs eligible for an announcement in `groupId`. */
  async appEligibleAccountsForGroup(groupId: string): Promise<string[]> {
    if (!UUID_RE.test(groupId)) return [];
    const r = await this.pool.query<{ account_id: string }>(
      `with recursive base_fam as (
         select m.person_id, acc.id as account_id, (array_agg(g.id))[1] as family_id
           from membership m
           join kin_group g on g.id = m.group_id
           join person p on p.id = m.person_id
           join account acc on acc.id = p.account_id
          where p.removed_at is null
            and acc.status = 'active'
            and m.basis = 'lineage'
            and m.status = 'active'
            and g.kind = 'family'
            and g.archived_at is null
            and g.merged_into is null
            and not exists (
              select 1 from verification_case vc
               where vc.target_person_id = m.person_id
                 and vc.state in ('open', 'paused', 'rejected')
            )
            and not exists (
              select 1 from relation pr
               join person_record cr on cr.id = pr.to_record
               join person_record fr on fr.id = pr.from_record
               join person f on f.id = fr.person_id and f.gender = 'm'
              where cr.person_id = m.person_id
                and pr.type = 'PARENT_OF'
                and pr.status in ('unconfirmed', 'disputed')
            )
            and not exists (
              select 1 from relation pr
               join person_record cr on cr.id = pr.to_record
               join person_record fr on fr.id = pr.from_record
               join person f on f.id = fr.person_id and f.gender = 'm' and f.removed_at is null
               join membership fm on fm.person_id = f.id and fm.basis = 'lineage' and fm.status = 'active'
               join kin_group fg on fg.id = fm.group_id and fg.kind = 'family' and fg.archived_at is null and fg.merged_into is null
              where cr.person_id = m.person_id
                and pr.type = 'PARENT_OF'
                and pr.status = 'confirmed'
                and fg.id <> g.id
            )
          group by m.person_id, acc.id
         having count(*) = 1
       ),
       anc as (
         select bf.person_id, bf.account_id, g.id as group_id, g.parent_group_id,
                array[g.id] as path, false as cyclic, 0 as depth
           from base_fam bf
           join kin_group g on g.id = bf.family_id
         union all
         select anc.person_id, anc.account_id, pg.id as group_id, pg.parent_group_id,
                anc.path || pg.id, pg.id = any(anc.path), anc.depth + 1
           from anc
           join kin_group pg on pg.id = anc.parent_group_id
          where not anc.cyclic
            and anc.depth < 10
            and anc.parent_group_id is not null
            and pg.kind in ('fakhdh', 'tribe')
            and pg.archived_at is null
            and pg.merged_into is null
       )
       select distinct a.account_id
         from anc a
        where a.group_id = $1::uuid
          and not a.cyclic
          and (a.depth = 0 or not exists (
            select 1 from anc c where c.person_id = a.person_id and c.cyclic
          ))`,
      [groupId],
    );
    return r.rows.map(x => x.account_id);
  }
}

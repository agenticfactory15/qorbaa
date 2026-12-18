import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { cityLabel } from '../locations/catalog';
import { requireAdminFamilyPerson } from '../persons/admin-scope';
import { RolesService } from '../roles/roles.service';

// D-310: the platform admin's family page names people by their four-part name (الاسم الرباعي) and opens a person's
// details. Admin console only, after step-up (FR-090, D-165); members see nothing new, and nothing private (news, messages,
// privacy settings, money) is read here (D-216).

/** Person + up to five fathers, the tree's confirmed father line first, then the names typed on the last one reached. */
const LINEAGE_MAX = 6;

export interface NameChain { fullName: string; lineage: string[]; familyName: string | null }

/**
 * «الاسم الرباعي» as written in Saudi documents: the name, the father, the grandfather and the family name. The line comes
 * from confirmed PARENT_OF links to a man in the tree; where the tree stops, the names typed in the last record's name
 * fields (`ancestor_names`, father first) continue it. Without a family name the fourth name of the line is used.
 */
export async function adminNameChains(pool: Pool, ids: string[]): Promise<Map<string, NameChain>> {
  const out = new Map<string, NameChain>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  const { rows } = await pool.query<{ root: string; depth: number; given: string; family: string | null; typed: string[] | null }>(
    `with recursive chain(root, pid, depth) as (
       select p.id, p.id, 0 from person p where p.id = any($1::uuid[])
       union all
       select c.root, f.id, c.depth + 1
         from chain c
         cross join lateral (
           select fp.id from person_record child
             join relation r on r.to_record = child.id and r.type = 'PARENT_OF' and r.status = 'confirmed'
             join person_record parent on parent.id = r.from_record
             join person fp on fp.id = parent.person_id and fp.gender = 'm' and fp.removed_at is null
            where child.person_id = c.pid and fp.id <> c.root
            order by r.created_at, r.id limit 1
         ) f
        where c.depth < ${LINEAGE_MAX - 1}
     )
     select c.root, c.depth, n.given, n.family, n.ancestor_names as typed
       from chain c join person_name n on n.person_id = c.pid
      order by c.root, c.depth`, [unique]);
  const families = new Map((await pool.query<{ id: string; name: string }>(
    `select distinct on (m.person_id) m.person_id as id, g.name from membership m
       join kin_group g on g.id = m.group_id and g.kind = 'family' and g.archived_at is null and g.merged_into is null
      where m.person_id = any($1::uuid[]) and m.basis = 'lineage' and m.status = 'active'
      order by m.person_id, g.name`, [unique])).rows.map(r => [r.id, r.name] as const));
  const byRoot = new Map<string, typeof rows>();
  for (const row of rows) byRoot.set(row.root, [...(byRoot.get(row.root) ?? []), row]);
  for (const [id, line] of byRoot) {
    const fromTree = line.map(r => r.given.trim()).filter(Boolean);
    const typed = (line.at(-1)?.typed ?? []).map(t => (t ?? '').trim()).filter(Boolean);
    const lineage = [...fromTree, ...typed].slice(0, LINEAGE_MAX);
    const familyName = line[0]?.family?.trim() || families.get(id) || null;
    const fullName = (familyName ? [...lineage.slice(0, 3), familyName] : lineage.slice(0, 4)).join(' ');
    out.set(id, { fullName, lineage, familyName });
  }
  return out;
}

export interface AdminFamilyApp {
  id: string; address: string; status: 'draft' | 'published' | 'suspended' | 'retired';
  entitlement: 'trial' | 'active' | 'grace' | 'expired'; published: boolean; unpublishedChanges: boolean; installed: boolean;
}

@Injectable()
export class AdminPeopleService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(RolesService) private readonly roles: RolesService) {}

  /** Adds `fullName` to each moderator, and the family app's state to each family (D-310). */
  async decorateFamilies<F extends { id: string; moderators: { personId: string; name: string }[] }>(families: F[]) {
    const names = await adminNameChains(this.pool, families.flatMap(f => f.moderators.map(m => m.personId)));
    const apps = new Map((await this.pool.query<AdminFamilyApp & { group: string }>(
      `select kin_group_id as "group", id, subdomain_label as address, status, entitlement_state as entitlement,
              published_revision_id is not null as published, draft is not null as "unpublishedChanges",
              (first_install_at is not null) as installed
         from family_app where kin_group_id = any($1::uuid[])`, [families.map(f => f.id)])).rows
      .map(({ group, ...app }) => [group, app] as const));
    const appsEnabled = process.env.FAMILY_APPS_ENABLED === '1';
    return families.map(f => ({
      ...f,
      moderators: f.moderators.map(m => ({ ...m, fullName: names.get(m.personId)?.fullName ?? m.name })),
      app: apps.get(f.id) ?? null,
      appsEnabled,
    }));
  }

  /** Adds `fullName` to each search result. */
  async decoratePeople<P extends { id: string; name: string }>(people: P[]) {
    const names = await adminNameChains(this.pool, people.map(p => p.id));
    return people.map(p => ({ ...p, fullName: names.get(p.id)?.fullName ?? p.name }));
  }

  /**
   * One person of the family (a lineage member or a person attached to it, as for the other admin person routes), as the
   * console shows him. Each opening is audited (`admin.person_view`) because it shows the phone.
   */
  async details(admin: string, familyId: string, personId: string) {
    await requireAdminFamilyPerson(this.pool, familyId, personId);
    const { rows: [p] } = await this.pool.query<{
      gender: 'm' | 'f'; life: string; birth_calendar: string | null; birth_year: number | null; death_calendar: string | null; death_year: number | null;
      kunya: string | null; nickname: string | null; city: string | null; city_id: number | null; phone: string | null;
      account_id: string | null; account_status: string | null; account_since: Date | null; moderator: boolean; platform_admin: boolean;
    }>(
      `select p.gender, p.life_status as life, p.birth_calendar, p.birth_year, p.death_calendar, p.death_year, n.kunya, n.nickname,
              p.city, p.city_id, p.phone_e164 as phone, p.account_id, a.status as account_status, a.created_at as account_since,
              exists (select 1 from role_assignment ra where ra.account_id = p.account_id and ra.role = 'family_moderator'
                         and ra.scope_id = $2 and ra.ends is null) as moderator,
              exists (select 1 from role_assignment ra where ra.account_id = p.account_id and ra.role = 'super_admin' and ra.ends is null) as platform_admin
         from person p join person_name n on n.person_id = p.id left join account a on a.id = p.account_id
        where p.id = $1`, [personId, familyId]);
    const chain = (await adminNameChains(this.pool, [personId])).get(personId);
    await this.roles.audit(this.pool, admin, 'admin.person_view', `person:${personId}`, { family: familyId });
    return {
      id: personId,
      fullName: chain?.fullName ?? '',
      lineage: chain?.lineage ?? [],
      familyName: chain?.familyName ?? null,
      gender: p!.gender,
      life: p!.life,
      birth: p!.birth_year && p!.birth_calendar ? { calendar: p!.birth_calendar, year: p!.birth_year } : null,
      death: p!.death_year && p!.death_calendar ? { calendar: p!.death_calendar, year: p!.death_year } : null,
      kunya: p!.kunya, nickname: p!.nickname,
      city: cityLabel(p!.city, p!.city_id),
      phone: p!.phone,
      account: p!.account_id ? { id: p!.account_id, status: p!.account_status as 'active' | 'suspended' | 'deleted', since: p!.account_since!.toISOString() } : null,
      moderator: p!.moderator,
      platformAdmin: p!.platform_admin,
    };
  }
}

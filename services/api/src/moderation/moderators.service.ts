import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { requireAdminFamilyPerson } from '../persons/admin-scope';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';
import { RolesService } from '../roles/roles.service';

// D-295 (5), D-299: a family may have several moderators (amends D-070, D-085). Any moderator of the family adds a
// verified member (active account, active lineage membership, no edit restriction in that family), up to MAX_MODERATORS;
// a moderator removes a co-moderator or steps down, never leaving the family without one (only the super admin may).
// Every change locks the family row first, so two concurrent step-downs or adds cannot break the rules, and is audited.
// The new or removed moderator and the other moderators are told in their inbox.

export const MAX_MODERATORS = 5;
type Db = Pool | PoolClient;
const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const bad = (error: string) => new BadRequestException({ error });
const notFound = () => new NotFoundException({ error: 'not_found' });

interface Holder { account_id: string; person_id: string | null; starts: Date }

@Injectable()
export class ModeratorsService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(KinshipService) private readonly kinship: KinshipService) {}

  /** The active moderators of a family, oldest first. */
  private async holders(c: Db, family: string): Promise<Holder[]> {
    return (await c.query<Holder>(
      `select ra.account_id, p.id as person_id, ra.starts from role_assignment ra
         left join person p on p.account_id = ra.account_id and p.removed_at is null
        where ra.role = 'family_moderator' and ra.scope_type = 'group' and ra.scope_id = $1 and ra.ends is null and ra.starts <= now()
        order by ra.starts, ra.id`, [family])).rows;
  }

  /** Serialises every change of a family's moderators (and refuses a family that is gone). */
  private async lockFamily(c: PoolClient, family: unknown): Promise<string> {
    if (typeof family !== 'string' || !ID.test(family)) throw notFound();
    const r = await c.query(`select 1 from kin_group where id = $1 and kind = 'family' and merged_into is null and archived_at is null for update`, [family]);
    if (!r.rowCount) throw notFound();
    return family;
  }

  private async requireModerator(c: Db, account: string, family: string) {
    if (!(await this.holders(c, family)).some(h => h.account_id === account)) throw new ForbiddenException({ error: 'not_moderator' });
  }

  /** A verified member of this family: active account, active lineage membership, no active edit restriction there. */
  private async eligible(c: Db, family: string, personId: unknown): Promise<string> {
    if (typeof personId !== 'string' || !ID.test(personId)) throw bad('person_invalid');
    const t = (await c.query<{ account_id: string; restricted: boolean }>(
      `select p.account_id,
              exists (select from edit_restriction r where r.account_id = p.account_id and r.family_id = $2 and r.lifted_at is null) as restricted
         from person p
         join account a on a.id = p.account_id and a.status = 'active'
         join membership m on m.person_id = p.id and m.group_id = $2 and m.basis = 'lineage' and m.status = 'active'
        where p.id = $1 and p.removed_at is null`, [personId, family])).rows[0];
    if (!t) throw bad('person_invalid');
    if (t.restricted) throw new ConflictException({ error: 'person_restricted' });
    return t.account_id;
  }

  private async tell(c: Db, accounts: string[], kind: string, family: string, key: string) {
    for (const a of new Set(accounts)) {
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, $2, $3, $4) on conflict do nothing`,
        [a, kind, `group:${family}`, `${kind}:${family}:${key}`]);
    }
  }

  private async grant(c: PoolClient, family: string, target: string, by: string, max: boolean) {
    const now = await this.holders(c, family);
    if (now.some(h => h.account_id === target)) throw new ConflictException({ error: 'already_moderator' });
    if (max && now.length >= MAX_MODERATORS) throw new ConflictException({ error: 'moderators_full', max: MAX_MODERATORS });
    const id = (await c.query<{ id: string }>(
      `insert into role_assignment (account_id, role, scope_type, scope_id, granted_by) values ($1, 'family_moderator', 'group', $2, $3) returning id`,
      [target, family, by])).rows[0]!.id;
    await this.tell(c, [target], 'moderator_granted', family, id);
    await this.tell(c, now.map(h => h.account_id).filter(a => a !== by), 'moderators_changed', family, `add:${id}`);
    return id;
  }

  /** Ends the target's role; refuses to leave the family without a moderator unless `allowNone` (super admin). */
  private async end(c: PoolClient, family: string, target: string, by: string, allowNone: boolean) {
    const now = await this.holders(c, family);
    if (!now.some(h => h.account_id === target)) throw notFound();
    if (!allowNone && now.length <= 1) throw new ConflictException({ error: 'last_moderator' });
    const id = (await c.query<{ id: string }>(
      `update role_assignment set ends = now() where account_id = $1 and role = 'family_moderator' and scope_type = 'group' and scope_id = $2 and ends is null returning id`,
      [target, family])).rows[0]!.id;
    if (target !== by) await this.tell(c, [target], 'moderator_removed', family, id);
    await this.tell(c, now.map(h => h.account_id).filter(a => a !== by && a !== target), 'moderators_changed', family, `end:${id}`);
  }

  /** «مشرفو العائلة»: who moderates the family, for its members, its moderators and the super admin. Names follow D-101. */
  async list(account: string, family: string) {
    if (!ID.test(family)) throw notFound();
    const g = (await this.pool.query<{ name: string }>(`select name from kin_group where id = $1 and kind = 'family' and merged_into is null and archived_at is null`, [family])).rows[0];
    if (!g) throw notFound();
    const holders = await this.holders(this.pool, family);
    const mine = holders.some(h => h.account_id === account);
    const member = mine || !!(await this.pool.query(
      `select 1 from membership m join person p on p.id = m.person_id where p.account_id = $1 and m.group_id = $2 and m.status = 'active'`, [account, family])).rowCount
      || await this.roles.has(account, 'super_admin');
    if (!member) throw notFound();
    const names = await this.names(account, holders.map(h => h.person_id).filter((x): x is string => !!x));
    return {
      family, name: g.name, max: MAX_MODERATORS, canManage: mine,
      moderators: holders.map(h => ({ personId: h.person_id, name: (h.person_id && names.get(h.person_id)) || 'مشرف', me: h.account_id === account, since: h.starts.toISOString() })),
    };
  }

  /** Names as this viewer may see them (a woman's name stays hidden from those she has not allowed, D-101, D-154). */
  private async names(viewer: string, ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const me = await personOfAccount(this.pool, viewer);
    const kin = me ? await this.kinship.engineFor(me.personId) : null;
    if (!me || !kin || !ids.length) return out;
    const hidden = await hiddenFrom(this.pool, kin, me.personId, ids);
    const r = await this.pool.query<{ person_id: string; given: string | null; family: string | null }>('select person_id, given, family from person_name where person_id = any($1::uuid[])', [ids]);
    for (const x of r.rows) if ((x.person_id === me.personId || (kin.has(x.person_id) && kin.connected(me.personId, x.person_id))) && !hidden.has(x.person_id)) out.set(x.person_id, [x.given, x.family].filter(Boolean).join(' '));
    return out;
  }

  async add(account: string, familyIn: unknown, personId: unknown) {
    return tx(this.pool, async c => {
      const family = await this.lockFamily(c, familyIn);
      await this.requireModerator(c, account, family);
      const target = await this.eligible(c, family, personId);
      await this.grant(c, family, target, account, true);
      await this.roles.audit(c, account, 'moderator.add', `group:${family}`, { to: target });
      return { ok: true };
    });
  }

  /** A moderator removes a co-moderator (D-299 default), never the last one. Removing oneself is stepping down. */
  async remove(account: string, familyIn: unknown, personId: unknown) {
    if (typeof personId !== 'string' || !ID.test(personId)) throw notFound();
    return tx(this.pool, async c => {
      const family = await this.lockFamily(c, familyIn);
      await this.requireModerator(c, account, family);
      const target = (await c.query<{ account_id: string | null }>('select account_id from person where id = $1', [personId])).rows[0]?.account_id;
      if (!target) throw notFound();
      await this.end(c, family, target, account, false);
      await this.roles.audit(c, account, target === account ? 'moderator.step_down' : 'moderator.remove', `group:${family}`, target === account ? {} : { target });
      return { ok: true };
    });
  }

  async stepDown(account: string, familyIn: unknown) {
    return tx(this.pool, async c => {
      const family = await this.lockFamily(c, familyIn);
      await this.requireModerator(c, account, family);
      await this.end(c, family, account, account, false);
      await this.roles.audit(c, account, 'moderator.step_down', `group:${family}`);
      return { ok: true };
    });
  }

  /** D-085 hand-over, kept: add the member, then step down, in one transaction (the count does not change). */
  async handover(account: string, personId: unknown, familyIn?: unknown) {
    if (typeof personId !== 'string' || !ID.test(personId)) throw bad('person_invalid');
    const fams = (await this.pool.query<{ scope_id: string }>(
      `select scope_id from role_assignment where account_id = $1 and role = 'family_moderator' and scope_type = 'group' and ends is null and starts <= now() order by starts, id`, [account])).rows.map(r => r.scope_id);
    if (!fams.length) throw new ForbiddenException({ error: 'not_moderator' });
    let family: string;
    if (familyIn === undefined || familyIn === null || familyIn === '') {
      if (fams.length > 1) throw bad('family_required');
      family = fams[0]!;
    } else if (typeof familyIn === 'string' && fams.includes(familyIn)) family = familyIn;
    else throw new ForbiddenException({ error: 'not_moderator' });
    return tx(this.pool, async c => {
      await this.lockFamily(c, family);
      await this.requireModerator(c, account, family);
      const target = await this.eligible(c, family, personId);
      if (target === account) throw bad('person_invalid');
      await this.grant(c, family, target, account, false);
      await this.end(c, family, account, account, false);
      await this.roles.audit(c, account, 'moderator.handover', `group:${family}`, { to: target });
      return { ok: true };
    });
  }

  // ---------- super admin (step-up checked by the controller) ----------
  /** D-085/D-299: the super admin adds a moderator (no longer replaces them all), within the maximum. */
  async adminAdd(admin: string, familyIn: unknown, personId: unknown) {
    if (typeof familyIn !== 'string' || typeof personId !== 'string') throw bad('invalid');
    return tx(this.pool, async c => {
      const family = await this.lockFamily(c, familyIn);
      const t = await requireAdminFamilyPerson(c, family, personId, true);
      if (!t.account_id) throw bad('person_invalid');
      const active = (await c.query(`select 1 from account where id = $1 and status = 'active'`, [t.account_id])).rowCount;
      if (!active) throw bad('person_invalid');
      await this.grant(c, family, t.account_id, admin, true);
      await this.roles.audit(c, admin, 'admin.moderator_add', `group:${family}`, { to: t.account_id });
      return { ok: true };
    });
  }

  /** The super admin may end any moderator, the last one included. */
  async adminRemove(admin: string, familyIn: unknown, personId: unknown) {
    if (typeof personId !== 'string' || !ID.test(personId)) throw notFound();
    return tx(this.pool, async c => {
      const family = await this.lockFamily(c, familyIn);
      const target = (await c.query<{ account_id: string | null }>('select account_id from person where id = $1', [personId])).rows[0]?.account_id;
      if (!target) throw notFound();
      await this.end(c, family, target, admin, true);
      await this.roles.audit(c, admin, 'admin.moderator_remove', `group:${family}`, { target });
      return { ok: true };
    });
  }
}

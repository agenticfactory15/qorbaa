import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AccessService, ATTACHED_FAMILY_PERSONS_SQL } from '../access/access.service';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { familyKey, normalizeName, splitLineageName } from '@qurba/arabic';
import { findOrCreateTribe, lockFamilyIdentity } from '../join/family';
import { archiveFamilyGraph, NO_FAMILY_SQL, requireAdminFamily, requireAdminFamilyPerson } from '../persons/admin-scope';
import { removePerson } from '../changes/changes.service';
import { changeSet, optionalNamePart, personOfAccount } from '../persons/persons';
import { announceJoin } from '../persons/cross-family-join';
import { open } from '../relatives/notes.crypto';
import { RolesService } from '../roles/roles.service';
import { FamilyLogService } from '../changes/family-log.service';
import { hiddenFrom } from '../policy/presence';

// Reports and moderation (FR-025, FR-095, D-070, D-085), the platform admin console (FR-090), feedback and data-rights
// requests (FR-096, FR-075), and the legal opening of a hidden donor by two people (D-082).
// The family moderator handles content only: he never approves posts or ordinary tree edits. Hidden content is hidden,
// never deleted, every action is audited, and the super admin can reverse it.

type ObjectType = 'post' | 'comment' | 'memory' | 'about' | 'account' | 'message' | 'change';
const TYPES: ObjectType[] = ['post', 'comment', 'memory', 'about', 'account', 'message', 'change'];
// Reports belong to the moderators of their family; escalated change reports leave moderator queues unless already handled.
const inScope = (fams: string) => `(family_id = any(${fams}::uuid[]) and (object_type <> 'change' or state <> 'escalated' or handled_by is not null))`;
const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);

export function requirePersonEditReason(value: unknown): string {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < 3 || reason.length > 300) throw bad('reason_invalid');
  return reason;
}

@Injectable()
export class ModerationService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(RolesService) private readonly roles: RolesService, @Inject(FamilyLogService) private readonly log: FamilyLogService, @Inject(AccessService) private readonly access: AccessService) {}

  async adminSearchFamily(familyId: string, query: unknown) {
    const raw = typeof query === 'string' ? query.trim() : '';
    if (raw.length > 120) throw bad('search_invalid');
    // Owner, 2026-12-17: «محمد بن عبدالله» and «محمد عبدالله» are the same search; the connectors are dropped.
    const name = splitLineageName(raw).join(' ');
    if (name.length < 2) throw bad('search_invalid');
    await requireAdminFamily(this.pool, familyId);
    const rows = (await this.pool.query<{ id: string; name: string; gender: 'm' | 'f'; father: string | null; accountId: string | null; outside: boolean; elsewhere: boolean; family: string | null }>(
      `with scope as (
         select id, bool_and(outside) as outside, bool_and(elsewhere) as elsewhere from (
           select m.person_id as id, false as outside, false as elsewhere from membership m
            where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active'
           union all
           select p.id, true, false from person p
            where p.removed_at is null and ${NO_FAMILY_SQL('p')} and p.id in (${ATTACHED_FAMILY_PERSONS_SQL('$1')})
           union all
           -- D-306 (owner report 2026-12-17: «لا يظهر حتى عندما ابحث عنه في صفحة المشرف العام»): a person joined to a
           -- member by a confirmed parent or marriage link, a link into another tree included, but kept in another
           -- family or tree. Found here, managed there.
           select o.person_id, true, true from membership m
             join person_record mr on mr.person_id = m.person_id
             join relation r on (r.from_record = mr.id or r.to_record = mr.id) and r.type in ('PARENT_OF', 'SPOUSE_OF') and r.status = 'confirmed'
             join person_record o on o.id = case when r.from_record = mr.id then r.to_record else r.from_record end
            where m.group_id = $1 and m.basis = 'lineage' and m.status = 'active'
         ) x group by id
       )
       select p.id, n.given as name, p.gender, coalesce(father.given, n.ancestor_names[1]) as father, p.account_id as "accountId", s.outside, s.elsewhere,
              (select g.name from membership om join kin_group g on g.id = om.group_id and g.kind = 'family' and g.archived_at is null and g.merged_into is null
                where om.person_id = p.id and om.basis = 'lineage' and om.status = 'active' limit 1) as family
         from scope s
         join person p on p.id = s.id and p.removed_at is null
         join person_name n on n.person_id = p.id
         left join lateral (
           select fn.given, fn.search_key
             from person_record child join relation r on r.to_record = child.id and r.type = 'PARENT_OF' and r.status = 'confirmed'
             join person_record parent on parent.id = r.from_record
             join person fp on fp.id = parent.person_id and fp.gender = 'm' and fp.removed_at is null
             join person_name fn on fn.person_id = fp.id
            where child.person_id = p.id order by r.created_at, r.id limit 1
         ) father on true
        where position($2 in concat_ws(' ', n.search_key, coalesce(father.search_key, n.ancestor_names[1]), n.family)) > 0
        order by (n.search_key = $2) desc, n.given, father.given, p.id limit 40`, [familyId, name])).rows;
    // Members keep the shape they always had; only people attached to the family carry `outside: true`, and those kept in
    // another family or tree also `elsewhere: true` with that family's name when they have one (D-306).
    return rows.map(({ outside, elsewhere, family, ...row }) => (!outside ? row
      : elsewhere ? { ...row, outside: true as const, elsewhere: true as const, ...(family ? { family } : {}) }
      : { ...row, outside: true as const }));
  }

  async adminManagePerson(actor: string, familyId: string, personId: string, b: Record<string, unknown>) {
    const reason = requirePersonEditReason(b.reason);
    if (b.action !== 'remove' && b.action !== 'reset_account') throw bad('action_invalid');
    return tx(this.pool, async c => {
      const person = await requireAdminFamilyPerson(c, familyId, personId, true);
      if (b.action === 'remove') {
        if (person.account_id) throw new ConflictException({ error: 'registered' });
        if ((await c.query(`select 1 from person_record pr join relation r on r.from_record = pr.id and r.type = 'PARENT_OF'
                             where pr.person_id = $1 limit 1`, [personId])).rowCount) throw new ConflictException({ error: 'has_children' });
        const change = await changeSet(c, actor, 'person.remove', { node: personId, reason }, 'normal', 'applied', familyId);
        await c.query('update change_set set target_person_id = $2 where id = $1', [change, personId]);
        await removePerson(c, personId, actor);
        await this.roles.audit(c, actor, 'admin.person_remove', `person:${personId}`, { family: familyId, reason });
        return { state: 'removed' };
      }
      const account = person.account_id;
      if (!account || b.accountId !== account) throw new ConflictException({ error: 'account_changed' });
      const protectedRole = await c.query(
        "select 1 from role_assignment where account_id = $1 and role = 'super_admin' and ends is null", [account]);
      if (account === actor || protectedRole.rowCount) throw new ForbiddenException({ error: 'protected_account' });
      await c.query('update person set account_id = null where id = $1', [personId]);
      await c.query(`update account set status = 'suspended', suspended_reason = 'reset by platform admin' where id = $1`, [account]);
      await c.query('update session set revoked_at = now() where account_id = $1 and revoked_at is null', [account]);
      await c.query('update credential set revoked_at = now() where account_id = $1 and revoked_at is null', [account]);
      await c.query('delete from oauth_flow where account_id = $1', [account]);
      await c.query('delete from oauth_android_result where account_id = $1', [account]);
      await c.query('update role_assignment set ends = now() where account_id = $1 and ends is null', [account]);
      // Close previous personal links, including used invitation-only links that could otherwise reopen a new account.
      await c.query(`update invite i set declined_at = now() from person_record pr
                       where pr.id = i.person_record_id and pr.person_id = $1 and i.kind = 'personal' and i.declined_at is null`, [personId]);
      await this.roles.audit(c, actor, 'admin.account_reset', `person:${personId}`, { family: familyId, account, reason });
      return { state: 'account_reset' };
    });
  }

  /** Family scope, target person, audience, excerpt and state of a reported object; null when it does not exist. */
  private async object(c: Pool | PoolClient, type: ObjectType, id: string): Promise<{
    familyId: string | null; personId: string | null; audience: string | null; excerpt: string; state: string;
  } | null> {
    const q = {
      post: `select coalesce(p.family_id, (
                      select m.group_id from membership m join kin_group g on g.id = m.group_id
                       where m.person_id = p.author_person_id and m.basis = 'lineage' and m.status = 'active'
                         and g.kind = 'family' and g.merged_into is null and g.archived_at is null
                       order by m.group_id limit 1
                    )) as "familyId",
                    p.author_person_id as "personId", p.audience, left(p.body, 140) as excerpt, p.state
               from post p where p.id = $1`,
      comment: `select coalesce(p.family_id, (
                         select m.group_id from membership m join kin_group g on g.id = m.group_id
                          where m.person_id = p.author_person_id and m.basis = 'lineage' and m.status = 'active'
                            and g.kind = 'family' and g.merged_into is null and g.archived_at is null
                          order by m.group_id limit 1
                       )) as "familyId",
                       p.author_person_id as "personId", p.audience, left(c.body, 140) as excerpt, c.state
                  from comment c join post p on p.id = c.post_id where c.id = $1`,
      memory: `select (select m.group_id from membership m join kin_group g on g.id = m.group_id
                         where m.person_id = pe.id and m.basis = 'lineage' and m.status = 'active'
                           and g.kind = 'family' and g.merged_into is null and g.archived_at is null
                         order by m.group_id limit 1) as "familyId",
                      pe.id as "personId", null::text as audience, left(m.body, 140) as excerpt, m.state
                 from memory_entry m join person pe on pe.id = m.person_id where m.id = $1`,
      about: `select case when kg.kind = 'family' then kg.id else (
                       select cg.id from kin_group cg where (cg.parent_group_id = kg.id or cg.id = kg.id) and cg.kind = 'family'
                          and cg.merged_into is null and cg.archived_at is null order by cg.id limit 1
                     ) end as "familyId",
                     null::uuid as "personId", null::text as audience, left(r.body, 140) as excerpt,
                     case when r.hidden_by is null then 'published' else 'hidden' end as state
                from knowledge_page k join revision r on r.id = k.current_revision_id join kin_group kg on kg.id = k.group_id where k.group_id = $1`,
      // D-092 «هذا الحساب ليس له»: the person (object id) and whether an account is attached.
      account: `select (select m.group_id from membership m join kin_group g on g.id = m.group_id
                          where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active'
                            and g.kind = 'family' and g.merged_into is null and g.archived_at is null
                          order by m.group_id limit 1) as "familyId",
                       p.id as "personId", null::text as audience, 'حساب: ' || pn.given as excerpt,
                       case when p.account_id is null then 'detached' else 'registered' end as state
                  from person p join person_name pn on pn.person_id = p.id where p.id = $1`,
      // A private message (owner, 2026-11-24): the moderator sees who sent it, also when he hid his name from the
      // recipient. Only the moderator's queue shows this excerpt, and each showing is audited (queueFor).
      message: `select (select m.group_id from membership m join kin_group g on g.id = m.group_id
                          where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active'
                            and g.kind = 'family' and g.merged_into is null and g.archived_at is null
                          order by m.group_id limit 1) as "familyId",
                       p.id as "personId", null::text as audience,
                       'من ' || pn.given || case when t.context = 'kin' and t.sender_anonymous and m.from_account_id = t.other_account_id then ' (أرسلها دون اسمه)' else '' end || ': ' || left(m.body, 120) as excerpt,
                       case when m.hidden then 'hidden' else 'published' end as state
                  from thread_message m join message_thread t on t.id = m.thread_id
                  join person p on p.account_id = m.from_account_id join person_name pn on pn.person_id = p.id where m.id = $1`,
      change: `select family_id as "familyId", null::uuid as "personId", null::text as audience, ''::text as excerpt, state from change_set where id = $1`,
    }[type];
    return (await c.query<{ familyId: string | null; personId: string | null; audience: string | null; excerpt: string; state: string }>(q, [id])).rows[0] ?? null;
  }

  async report(accountId: string, b: { objectType?: unknown; objectId?: unknown; reason?: unknown }) {
    if (!TYPES.includes(b.objectType as ObjectType) || !isId(b.objectId)) throw bad('object_invalid');
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) throw bad('reason_invalid');
    if (b.objectType === 'change') return this.reportChange(accountId, b.objectId, reason, (b as { kind?: unknown }).kind);
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const o = await this.object(this.pool, b.objectType as ObjectType, b.objectId);
    if (!o) throw new NotFoundException({ error: 'not_found' });
    const myFamilies = await this.access.activeLineageFamilyIds(me.personId);
    if (b.objectType === 'post' || b.objectType === 'comment') {
      if (!o.personId || !o.familyId) throw new NotFoundException({ error: 'not_found' });
      const canSee = await this.access.familyService(accountId, o.familyId, {
        authorPersonId: o.personId,
        audience: o.audience ?? 'verified',
        familyId: o.familyId,
      });
      if (!canSee) throw new NotFoundException({ error: 'not_found' });
    } else if (b.objectType === 'about') {
      const canSeeGroup = await this.access.inLineageGroup(me.personId, b.objectId);
      if (!canSeeGroup) throw new NotFoundException({ error: 'not_found' });
    } else if (b.objectType === 'memory' || b.objectType === 'account') {
      const sameFamily = !!o.familyId && myFamilies.includes(o.familyId);
      if (!sameFamily && (!o.personId || !(await this.access.inScope(me.personId, o.personId)))) {
        throw new NotFoundException({ error: 'not_found' });
      }
    }
    const account = b.objectType === 'account';
    if (account && (o.state !== 'registered' || b.objectId === me.personId)) throw bad('object_invalid');
    if (b.objectType === 'message') {
      // Only its recipient reports a message, and only one he was shown.
      const m = (await this.pool.query('select 1 from thread_message m join message_thread t on t.id = m.thread_id where m.id = $1 and m.from_account_id <> $2 and not m.withheld and $2 in (t.owner_account_id, t.other_account_id)', [b.objectId, accountId])).rowCount;
      if (!m) throw new NotFoundException({ error: 'not_found' });
    }
    // An account report goes straight to the super admin: only he can detach an account (D-092).
    await this.pool.query(
      `insert into content_report (reporter_account_id, object_type, object_id, family_id, reason, state) values ($1, $2, $3, $4, $5, $6) on conflict do nothing`,
      [accountId, b.objectType, b.objectId, o.familyId, reason, account ? 'escalated' : 'open']);
    if (account || !o.familyId) return { ok: true };
    for (const m of await this.moderatorsOfFamily(o.familyId)) {
      await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'report', 'moderation', $2) on conflict do nothing`, [m, `report:${b.objectType}:${b.objectId}`]);
    }
    return { ok: true };
  }

  /**
   * «اعتراض على التعديل» (ticket #147): the reporter must be able to read that event in the family log (else 404). It goes to the
   * moderators of the event's family; when the editor is himself a moderator of that family it goes straight to the platform
   * admin and is not shown to the family's moderators. A report never reverts, deletes or punishes anything.
   */
  private async reportChange(accountId: string, changeId: string, reason: string, kind: unknown) {
    if (kind !== 'correction' && kind !== 'abuse') throw bad('kind_invalid');
    const item = await this.log.find(accountId, changeId);
    if (!item) throw new NotFoundException({ error: 'not_found' });
    const editor = (await this.pool.query<{ author_account_id: string | null }>('select author_account_id from change_set where id = $1', [changeId])).rows[0]?.author_account_id ?? null;
    const mods = await this.moderatorsOfFamily(item.familyId);
    const escalate = !!editor && mods.includes(editor);
    await this.pool.query(
      `insert into content_report (reporter_account_id, object_type, object_id, reason, state, report_kind, family_id) values ($1, 'change', $2, $3, $4, $5, $6) on conflict do nothing`,
      [accountId, changeId, reason, escalate ? 'escalated' : 'open', kind, item.familyId]);
    if (!escalate) for (const m of mods) await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'report', 'moderation', $2) on conflict do nothing`, [m, `report:change:${changeId}`]);
    return { ok: true };
  }

  private async moderatorsOfFamily(family: string): Promise<string[]> {
    return (await this.pool.query<{ account_id: string }>(
      `select distinct account_id from role_assignment where role = 'family_moderator' and scope_type = 'group' and scope_id = $1 and ends is null`, [family])).rows.map(x => x.account_id);
  }
  /** The families this account moderates (role scope = the family). */
  private async moderatedFamilies(accountId: string, c: Pool | PoolClient = this.pool): Promise<string[]> {
    return (await c.query<{ id: string }>(
      `select g.id from role_assignment ra join kin_group g on g.id = ra.scope_id and g.kind = 'family'
        where ra.account_id = $1 and ra.role = 'family_moderator' and ra.scope_type = 'group' and ra.ends is null order by g.id`, [accountId])).rows.map(x => x.id);
  }

  async isModerator(accountId: string) { return (await this.moderatedFamilies(accountId)).length > 0; }

  private async queueFor(families: string[] | null, states: string[], viewer?: string) {
    const r = await this.pool.query<{ id: string; object_type: ObjectType; object_id: string; reason: string; state: string; created_at: Date; report_kind: string | null }>(
      `select id, object_type, object_id, reason, state, created_at, report_kind from content_report
        where state = any($2::text[]) and ($1::uuid[] is null or ${inScope('$1')}) order by created_at`, [families, states]);
    const out = [];
    for (const x of r.rows) {
      const o = await this.object(this.pool, x.object_type, x.object_id);
      if (x.object_type === 'message' && viewer && o) await this.roles.audit(this.pool, viewer, 'moderation.message_sender_seen', `message:${x.object_id}`, { report: x.id });
      // An edit report is shown through the family-log read service, as the viewer may read that event: nothing hidden leaks.
      const change = x.object_type === 'change' && viewer ? await this.log.find(viewer, x.object_id) : null;
      const excerpt = x.object_type === 'change' ? change ? `${change.label}${change.person ? ` — ${change.person.name}` : ''}` : 'تعديل في الشجرة' : o?.excerpt ?? '';
      out.push({ id: x.id, objectType: x.object_type, objectId: x.object_id, reason: x.reason, state: x.state, excerpt, objectState: o?.state ?? 'missing', createdAt: x.created_at.toISOString(),
        ...(x.object_type === 'change' ? { reportKind: x.report_kind, change } : {}) });
    }
    return out;
  }

  /**
   * #88 (owner, 2026-11-18): the family moderator's work at a glance: open reports, memory objections, reports handled
   * (hidden or dismissed, last 90 days) and those passed to the super admin. Counts of his families only; each opens
   * its list here (`view`). No new role and no new powers: lineage edits are never his to approve.
   */
  async queue(accountId: string, view: unknown = 'open') {
    const fams = await this.moderatedFamilies(accountId);
    if (!fams.length) throw new ForbiddenException({ error: 'not_moderator' });
    const v = view === 'handled' || view === 'escalated' ? view : 'open';
    const n = (await this.pool.query<{ open: number; handled: number; escalated: number; objections: number }>(
      `select count(*) filter (where state = 'open')::int as open,
              count(*) filter (where state in ('hidden', 'dismissed') and handled_at > now() - interval '90 days')::int as handled,
              count(*) filter (where state = 'escalated')::int as escalated,
              (select count(*)::int from memory_entry m join membership mm on mm.person_id = m.person_id and mm.basis = 'lineage' and mm.status = 'active' where m.state = 'objected' and mm.group_id = any($1::uuid[])) as objections
         from content_report where ${inScope('$1')}`, [fams])).rows[0]!;
    const counts = { open: n.open, objections: n.objections, handled: n.handled, escalated: n.escalated };
    if (v !== 'open') {
      const reports = (await this.queueFor(fams, v === 'handled' ? ['hidden', 'dismissed'] : ['escalated'], accountId));
      return { view: v, counts, reports: v === 'handled' ? reports.slice(-100).reverse() : reports, objections: [] };
    }
    const objections = await this.pool.query<{ id: string; body: string; reasons: string[] }>(
      `select m.id, left(m.body, 140) as body, array_agg(o.reason) as reasons from memory_entry m
         join membership mm on mm.person_id = m.person_id and mm.basis = 'lineage' and mm.status = 'active'
         join memory_objection o on o.entry_id = m.id where m.state = 'objected' and mm.group_id = any($1::uuid[]) group by m.id, m.body`, [fams]);
    return { view: v, counts, reports: await this.queueFor(fams, ['open'], accountId), objections: objections.rows.map(x => ({ id: x.id, excerpt: x.body, reasons: x.reasons })) };
  }

  /** Hide (reversible), dismiss, or pass to the super admin. */
  private async apply(c: PoolClient, actor: string, type: ObjectType, id: string, hide: boolean) {
    if (type === 'post') await c.query(`update post set state = $2, hidden_by = case when $2 = 'hidden' then $3::uuid else null end where id = $1 and state in ('published', 'hidden')`, [id, hide ? 'hidden' : 'published', actor]);
    if (type === 'comment') await c.query(`update comment set state = $2 where id = $1 and state in ('published', 'hidden')`, [id, hide ? 'hidden' : 'published']);
    if (type === 'message') await c.query('update thread_message set hidden = $2 where id = $1', [id, hide]);
    if (type === 'memory') await c.query(`update memory_entry set state = $2 where id = $1 and state in ('published', 'objected', 'hidden')`, [id, hide ? 'hidden' : 'published']);
    if (type === 'about') {
      const k = (await c.query<{ id: string; current_revision_id: string }>('select id, current_revision_id from knowledge_page where group_id = $1 for update', [id])).rows[0];
      if (!k) return;
      if (hide) {
        // Hide the current text and go back to the previous visible revision (append-only history, nothing deleted).
        await c.query(`update revision set hidden_by = $2, hidden_reason = 'report' where id = $1`, [k.current_revision_id, actor]);
        const prev = (await c.query<{ id: string }>(`select id from revision where page_id = $1 and hidden_by is null order by created_at desc limit 1`, [k.id])).rows[0];
        await c.query('update knowledge_page set current_revision_id = $2 where id = $1', [k.id, prev?.id ?? null]);
      } else {
        const last = (await c.query<{ id: string }>(`select id from revision where page_id = $1 order by created_at desc limit 1`, [k.id])).rows[0];
        if (last) { await c.query('update revision set hidden_by = null, hidden_reason = null where id = $1', [last.id]); await c.query('update knowledge_page set current_revision_id = $2 where id = $1', [k.id, last.id]); }
      }
    }
  }

  async act(accountId: string, reportId: string, action: unknown, asAdmin = false) {
    if (!['hide', 'dismiss', 'escalate', 'restore', 'detach'].includes(action as string)) throw bad('action_invalid');
    if (!isId(reportId)) throw new NotFoundException({ error: 'not_found' });
    const fams = asAdmin ? null : await this.moderatedFamilies(accountId);
    return tx(this.pool, async c => {
      const r = (await c.query<{ object_type: ObjectType; object_id: string; state: string; family_id: string | null; handled_by: string | null }>('select object_type, object_id, state, family_id, handled_by from content_report where id = $1 for update', [reportId])).rows[0];
      const mine = !!r && !!r.family_id && !!fams?.includes(r.family_id) && (r.object_type !== 'change' || r.state !== 'escalated' || !!r.handled_by);
      if (!r || (fams && !mine)) throw new NotFoundException({ error: 'not_found' });
      // D-299: with several moderators the first decision wins (the row is locked above); the others see it handled.
      // Moderators act on open reports only (D-143); the platform admin may still revise any of them.
      if (!asAdmin && r.state !== 'open') throw new ConflictException({ error: 'already_handled', state: r.state });
      // A report on an edit is dismissed or passed to the admin; it never hides, reverts or punishes (the restriction is its own, explicit act).
      if (r.object_type === 'change' && action !== 'dismiss' && action !== 'escalate') throw bad('action_invalid');
      if ((action === 'restore' || action === 'detach') && !asAdmin) throw new ForbiddenException({ error: 'admin_only' });
      // An account report is only detached or dismissed; detaching applies only to account reports.
      if (r.object_type === 'account' ? action !== 'detach' && action !== 'dismiss' : action === 'detach') throw bad('action_invalid');
      if (action === 'detach') {
        // D-092: the account was not his. It is detached from the person and suspended, its sessions end, and the real
        // person can now be invited. The audit log keeps who opened it.
        const p = (await c.query<{ account_id: string | null }>('select account_id from person where id = $1 for update', [r.object_id])).rows[0];
        if (!p?.account_id || p.account_id === accountId) throw bad('person_invalid');
        await c.query('update person set account_id = null where id = $1', [r.object_id]);
        await c.query(`update account set status = 'suspended', suspended_reason = 'detached: not his account' where id = $1`, [p.account_id]);
        await c.query('update session set revoked_at = now() where account_id = $1 and revoked_at is null', [p.account_id]);
        await c.query(`update content_report set state = 'hidden', handled_by = $2, handled_at = now() where object_type = 'account' and object_id = $1 and state in ('open', 'escalated')`, [r.object_id, accountId]);
        await c.query(`delete from inbox_item where kind = 'report' and dedupe_key = $1`, [`report:account:${r.object_id}`]);
        await this.roles.audit(c, accountId, 'admin.account_detach', `person:${r.object_id}`, { account: p.account_id });
        return { state: 'hidden' };
      }
      const state = action === 'hide' ? 'hidden' : action === 'dismiss' ? 'dismissed' : action === 'escalate' ? 'escalated' : 'dismissed';
      if (action === 'hide' || action === 'restore') await this.apply(c, accountId, r.object_type, r.object_id, action === 'hide');
      await c.query(`update content_report set state = $2, handled_by = $3, handled_at = now() where (id = $1 or (object_type = $4 and object_id = $5)) and state in ('open', 'escalated', 'hidden')`,
        [reportId, state, accountId, r.object_type, r.object_id]);
      // Every moderator was told of the report; once it is handled, nobody keeps a stale item.
      await c.query(`delete from inbox_item where kind = 'report' and dedupe_key = $1`, [`report:${r.object_type}:${r.object_id}`]);
      await this.roles.audit(c, accountId, `${asAdmin ? 'admin' : 'moderator'}.report_${action}`, `${r.object_type}:${r.object_id}`);
      return { state };
    });
  }

  async memoryDecision(accountId: string, entryId: string, decision: unknown) {
    if (decision !== 'restore' && decision !== 'hide') throw bad('decision_invalid');
    const fams = await this.moderatedFamilies(accountId);
    if (!isId(entryId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const m = (await c.query<{ ok: boolean }>(
        `select exists (
           select 1 from membership mm join kin_group g on g.id = mm.group_id
            where mm.person_id = e.person_id and mm.basis = 'lineage' and mm.status = 'active'
              and g.kind = 'family' and g.merged_into is null and g.archived_at is null
              and mm.group_id = any($3::uuid[])
         ) as ok from memory_entry e where e.id = $1 and e.state = $2`, [entryId, 'objected', fams])).rows[0];
      if (!m?.ok) throw new NotFoundException({ error: 'not_found' });
      await c.query('update memory_entry set state = $2 where id = $1', [entryId, decision === 'restore' ? 'published' : 'hidden']);
      await this.roles.audit(c, accountId, `moderator.memory_${decision}`, `memory:${entryId}`);
      return { state: decision === 'restore' ? 'published' : 'hidden' };
    });
  }

  // The hand-over (D-085) and adding or removing moderators (D-299) live in ModeratorsService.

  // ---------- feedback and data-rights requests (FR-096, FR-075) ----------
  async feedback(accountId: string, b: { kind?: unknown; text?: unknown }) {
    if (!['problem', 'idea', 'data_request'].includes(b.kind as string)) throw bad('kind_invalid');
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (text.length < 5 || text.length > 3000) throw bad('text_invalid');
    const r = await this.pool.query<{ id: string }>('insert into feedback (account_id, kind, text) values ($1, $2, $3) returning id', [accountId, b.kind, text]);
    return { id: r.rows[0]!.id };
  }
  async myFeedback(accountId: string) {
    const r = await this.pool.query<{ id: string; kind: string; text: string; state: string; answer: string | null; created_at: Date }>(
      'select id, kind, text, state, answer, created_at from feedback where account_id = $1 order by created_at desc', [accountId]);
    return r.rows.map(x => ({ id: x.id, kind: x.kind, text: x.text, state: x.state, answer: x.answer, createdAt: x.created_at.toISOString() }));
  }

  // ---------- edit restrictions (ticket #147): only an active moderator of family F, for F's data, never shown to the member ----------
  private async restrictionFamily(accountId: string, familyIn: unknown, c: Pool | PoolClient = this.pool): Promise<string> {
    const fams = await this.moderatedFamilies(accountId, c);
    if (!fams.length) throw new ForbiddenException({ error: 'not_moderator' });
    if (familyIn === undefined || familyIn === null || familyIn === '') { if (fams.length > 1) throw bad('family_required'); return fams[0]!; }
    if (!isId(familyIn) || !fams.includes(familyIn)) throw new ForbiddenException({ error: 'not_moderator' });
    return familyIn;
  }

  async restrictions(accountId: string) {
    const fams = await this.moderatedFamilies(accountId);
    if (!fams.length) throw new ForbiddenException({ error: 'not_moderator' });
    const rows = (await this.pool.query<{ id: string; family_id: string; level: string; reason: string; imposed_at: Date; person_id: string | null }>(
      `select r.id, r.family_id, r.level, r.reason, r.imposed_at, p.id as person_id from edit_restriction r left join person p on p.account_id = r.account_id
        where r.family_id = any($1::uuid[]) and r.lifted_at is null order by r.imposed_at desc, r.id`, [fams])).rows;
    const names = await this.namesFor(accountId, rows.map(x => x.person_id).filter((x): x is string => !!x));
    return { restrictions: rows.map(x => ({ id: x.id, familyId: x.family_id, level: x.level, reason: x.reason, at: x.imposed_at.toISOString(), person: { personId: x.person_id, name: (x.person_id && names.get(x.person_id)) || 'عضو' } })) };
  }

  /** Names as the moderator may see them (women's names and anyone outside his tree stay hidden, D-101, D-154). */
  private async namesFor(viewerAccount: string, ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const me = await personOfAccount(this.pool, viewerAccount);
    const kin = me ? await this.kinship.engineFor(me.personId) : null;
    if (!me || !kin || !ids.length) return out;
    const hidden = await hiddenFrom(this.pool, kin, me.personId, ids);
    const r = await this.pool.query<{ person_id: string; given: string | null; family: string | null }>('select person_id, given, family from person_name where person_id = any($1::uuid[])', [ids]);
    for (const x of r.rows) if ((x.person_id === me.personId || (kin.has(x.person_id) && kin.connected(me.personId, x.person_id))) && !hidden.has(x.person_id)) out.set(x.person_id, [x.given, x.family].filter(Boolean).join(' '));
    return out;
  }

  async imposeRestriction(accountId: string, b: Record<string, unknown>) {
    const level = b.level;
    if (level !== 'family' && level !== 'self') throw bad('level_invalid');
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) throw bad('reason_invalid');
    return tx(this.pool, async c => {
      const family = await this.restrictionFamily(accountId, b.familyId, c);
      let target: string | null = null;
      let targetPersonId: string | null = null;
      if (isId(b.accountPersonId)) {
        const row = (await c.query<{ id: string; account_id: string | null }>('select id, account_id from person where id = $1 and removed_at is null', [b.accountPersonId])).rows[0];
        target = row?.account_id ?? null;
        targetPersonId = row?.id ?? null;
      } else if (isId(b.accountId)) {
        const row = (await c.query<{ id: string; account_id: string }>('select id, account_id from person where account_id = $1 and removed_at is null', [b.accountId])).rows[0];
        target = row?.account_id ?? null;
        targetPersonId = row?.id ?? null;
      }
      if (!target || !targetPersonId) throw new NotFoundException({ error: 'not_found' });
      const inFamily = await this.access.lineageMember(targetPersonId, family);
      if (!inFamily) {
        const attached = (await c.query(`select 1 from person p where p.id = $2 and ${NO_FAMILY_SQL('p')} and p.id in (${ATTACHED_FAMILY_PERSONS_SQL('$1')}) limit 1`, [family, targetPersonId])).rowCount;
        if (!attached) throw new NotFoundException({ error: 'not_found' });
      }
      if (target === accountId) throw bad('object_invalid');
      // D-299: co-moderators of this family never restrict each other; a dispute between them goes to the super admin.
      const coModerator = (await c.query(`select 1 from role_assignment where account_id = $1 and role = 'family_moderator' and scope_id = $2 and ends is null`, [target, family])).rowCount;
      if (coModerator) throw new ForbiddenException({ error: 'co_moderator' });
      const current = (await c.query<{ id: string; level: string }>('select id, level from edit_restriction where account_id = $1 and family_id = $2 and lifted_at is null for update', [target, family])).rows[0];
      if (current?.level === level) return { id: current.id, level };
      if (current) await c.query('update edit_restriction set lifted_by = $2, lifted_at = now() where id = $1', [current.id, accountId]); // a new level = lift the old, insert the new
      const id = (await c.query<{ id: string }>('insert into edit_restriction (account_id, family_id, level, reason, imposed_by) values ($1, $2, $3, $4, $5) returning id', [target, family, level, reason, accountId])).rows[0]!.id;
      await this.roles.audit(c, accountId, 'moderator.edit_restrict', `account:${target}`, { family, level, restriction: id, replaced: current?.id ?? null });
      return { id, level };
    });
  }

  async liftRestriction(accountId: string, id: string) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const fams = await this.moderatedFamilies(accountId, c);
      const r = (await c.query<{ account_id: string; family_id: string }>('select account_id, family_id from edit_restriction where id = $1 and lifted_at is null for update', [id])).rows[0];
      if (!r || !fams.includes(r.family_id)) throw new NotFoundException({ error: 'not_found' });
      await c.query('update edit_restriction set lifted_by = $2, lifted_at = now() where id = $1', [id, accountId]);
      await this.roles.audit(c, accountId, 'moderator.edit_restriction_lift', `account:${r.account_id}`, { family: r.family_id, restriction: id });
      return { ok: true };
    });
  }

  // ---------- super admin console (FR-090): callers pass the account from requireAdmin ----------
  async adminReports(admin?: string) {
    const noMod = await this.pool.query<{ family_id: string }>(
      `select distinct r.family_id from content_report r where r.state = 'open' and r.object_type <> 'change' and r.family_id is not null and not exists (
         select 1 from role_assignment ra where ra.role = 'family_moderator' and ra.ends is null and ra.scope_id = r.family_id)`);
    const escalated = await this.queueFor(null, ['escalated', 'hidden'], admin);
    const orphan = noMod.rows.length ? await this.queueFor(noMod.rows.map(x => x.family_id), ['open'], admin) : [];
    return [...escalated, ...orphan];
  }

  async adminSuspend(admin: string, personId: unknown, suspend: boolean, reason: unknown) {
    if (!isId(personId)) throw bad('person_invalid');
    const why = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
    if (suspend && why.length < 3) throw bad('reason_invalid');
    return tx(this.pool, async c => {
      const a = (await c.query<{ account_id: string | null }>('select account_id from person where id = $1 for update', [personId])).rows[0];
      if (!a?.account_id || a.account_id === admin) throw bad('person_invalid');
      await c.query(`update account set status = $2, suspended_reason = $3 where id = $1`, [a.account_id, suspend ? 'suspended' : 'active', suspend ? why : null]);
      if (suspend) await c.query('update session set revoked_at = now() where account_id = $1 and revoked_at is null', [a.account_id]);
      await this.roles.audit(c, admin, suspend ? 'admin.suspend' : 'admin.unsuspend', `account:${a.account_id}`, { reason: why });
      return { status: suspend ? 'suspended' : 'active' };
    });
  }

  /**
   * D-299: a family may have several moderators; `moderators` lists them (person and first name, oldest first) and
   * `moderator` keeps the first one's name for older clients.
   */
  async adminFamilies() {
    const r = await this.pool.query<{ id: string; name: string; parentId: string | null; tribe: string | null; members: number; moderators: { personId: string; name: string }[]; moderator?: string | null }>(
      `select g.id, g.name, g.parent_group_id as "parentId", tribe.name as tribe, count(m.person_id)::int as members,
              coalesce((select jsonb_agg(jsonb_build_object('personId', p.id, 'name', pn.given) order by ra.starts, ra.id)
                 from role_assignment ra join person p on p.account_id = ra.account_id and p.removed_at is null join person_name pn on pn.person_id = p.id
                where ra.role = 'family_moderator' and ra.scope_id = g.id and ra.ends is null), '[]'::jsonb) as moderators
         from kin_group g left join membership m on m.group_id = g.id
         left join lateral (
           with recursive parents(id, kind, name, parent_group_id) as (
             select id, kind, name, parent_group_id from kin_group where id = g.parent_group_id
             union
             select k.id, k.kind, k.name, k.parent_group_id from kin_group k join parents p on p.parent_group_id = k.id
           )
           select name from parents where kind = 'tribe' order by id limit 1
         ) tribe on true
        where g.kind = 'family' and g.merged_into is null and g.archived_at is null group by g.id, tribe.name order by g.name, g.id`);
    return r.rows.map(x => ({ ...x, moderator: x.moderators[0]?.name ?? null }));
  }

  private async lockFamily(c: PoolClient, id: string, expectedName: unknown, expectedParentId: unknown) {
    // Validate the UUID before querying it and serialize edits and deletion of the same group.
    await requireAdminFamily(c, id);
    const { rows: [family] } = await c.query<{ name: string; parentId: string | null }>(
      `select name, parent_group_id as "parentId" from kin_group
        where id = $1 and kind = 'family' and merged_into is null and archived_at is null for update`, [id]);
    if (!family) throw new NotFoundException({ error: 'not_found' });
    if (family.name !== expectedName || family.parentId !== expectedParentId) throw new ConflictException({ error: 'family_changed' });
    return family;
  }

  async adminEditFamily(actor: string, id: string, b: Record<string, unknown>) {
    const name = optionalNamePart(b.name);
    const tribe = optionalNamePart(b.tribe);
    const reason = requirePersonEditReason(b.reason);
    if (!name || familyKey(name).length < 2 || (tribe !== undefined && tribe !== null && normalizeName(tribe).length < 2)) throw bad('name_invalid');
    return tx(this.pool, async c => {
      const before = await this.lockFamily(c, id, b.expectedName, b.expectedParentId);
      const parentId = tribe === undefined ? before.parentId : tribe === null ? null : await findOrCreateTribe(c, tribe);
      if (parentId !== before.parentId || familyKey(name) !== familyKey(before.name)) await lockFamilyIdentity(c, name, parentId, true, id);
      if (name !== before.name || parentId !== before.parentId) {
        await c.query('update kin_group set name = $2, parent_group_id = $3 where id = $1', [id, name, parentId]);
        await this.roles.audit(c, actor, 'admin.family_edit', `group:${id}`, { reason, before, after: { name, parentId } });
      }
      return { ok: true };
    });
  }

  async adminDeleteFamily(actor: string, id: string, b: Record<string, unknown>) {
    const reason = requirePersonEditReason(b.reason);
    return tx(this.pool, async c => {
      const family = await this.lockFamily(c, id, b.expectedName, b.expectedParentId);
      if (b.confirmName !== family.name) throw bad('family_confirmation');
      // Lock the people before deciding whether they still belong to another active family.
      await c.query(`select p.id from person p join membership m on m.person_id = p.id
                      where m.group_id = $1 order by p.id for update of p`, [id]);
      const { rows: exclusive } = await c.query<{ id: string }>(
        `select p.id from membership m join person p on p.id = m.person_id and p.removed_at is null
          where m.group_id = $1 and not exists (
            select from membership other join kin_group g on g.id = other.group_id
             where other.person_id = p.id and other.group_id <> $1 and other.status = 'active'
               and g.kind = 'family' and g.archived_at is null and g.merged_into is null
          )`, [id]);
      const people = exclusive.map(p => p.id);
      const removedCount = await archiveFamilyGraph(c, id, people, actor);
      await this.roles.audit(c, actor, 'admin.family_archive', `group:${id}`, {
        reason, ...family, removedPeople: people.length, removedMemberships: removedCount,
      });
      return { ok: true, removedPeople: people.length };
    });
  }

  /** Claims paused by «ليس هو» or a record that already had an account (FR-006). */
  async adminPausedClaims() {
    const r = await this.pool.query<{ id: string; claimed_name: { given: string; father: string; grandfather?: string }; paused_reason: string | null; target: string; opened_at: Date }>(
      `select c.id, c.claimed_name, c.paused_reason, pn.given as target, c.opened_at from verification_case c
        join person p on p.id = c.target_person_id and p.removed_at is null join person_name pn on pn.person_id = p.id
        where c.state = 'paused' order by c.opened_at`);
    return r.rows.map(x => ({ id: x.id, claimed: [x.claimed_name?.given, x.claimed_name?.father, x.claimed_name?.grandfather].filter(Boolean).join(' بن '), target: x.target, reason: x.paused_reason, openedAt: x.opened_at.toISOString() }));
  }
  async adminDecideClaim(admin: string, caseId: string, decision: unknown) {
    if (decision !== 'verify' && decision !== 'reject') throw bad('decision_invalid');
    if (!isId(caseId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const v = (await c.query<{ subject_account_id: string; target_person_id: string; state: string }>('select * from verification_case where id = $1 for update', [caseId])).rows[0];
      if (!v || v.state !== 'paused') throw new NotFoundException({ error: 'not_found' });
      if (decision === 'verify') {
        const t = (await c.query<{ account_id: string | null }>(
          'select account_id from person where id = $1 and removed_at is null for update', [v.target_person_id])).rows[0];
        if (!t) throw new NotFoundException({ error: 'not_found' });
        const active = await c.query("select 1 from account where id = $1 and status = 'active'", [v.subject_account_id]);
        if (!active.rowCount) throw new ConflictException({ error: 'account_changed' });
        if (t.account_id) throw new ConflictException({ error: 'record_has_account' });
        await c.query(`update person set account_id = $1, life_status = 'alive' where id = $2`, [v.subject_account_id, v.target_person_id]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'claim_verified', $2, $3) on conflict do nothing`, [v.subject_account_id, `case:${caseId}`, `verified:${caseId}`]);
        await announceJoin(c, v.target_person_id);
      }
      await c.query(`update verification_case set state = $2, closed_at = now() where id = $1`, [caseId, decision === 'verify' ? 'verified' : 'rejected']);
      await this.roles.audit(c, admin, `admin.claim_${decision}`, `case:${caseId}`);
      return { state: decision === 'verify' ? 'verified' : 'rejected' };
    });
  }

  async adminFeedback() {
    const r = await this.pool.query<{ id: string; kind: string; text: string; state: string; answer: string | null; created_at: Date; given: string | null }>(
      `select f.id, f.kind, f.text, f.state, f.answer, f.created_at, (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = f.account_id) as given
         from feedback f order by (f.state = 'open') desc, f.created_at desc limit 200`);
    return r.rows.map(x => ({ id: x.id, kind: x.kind, text: x.text, state: x.state, answer: x.answer, from: x.given, createdAt: x.created_at.toISOString() }));
  }
  async adminAnswer(admin: string, id: string, answer: unknown) {
    const a = typeof answer === 'string' ? answer.trim() : '';
    if (a.length < 2 || !isId(id)) throw bad('answer_invalid');
    const r = await this.pool.query<{ account_id: string }>(`update feedback set state = 'answered', answer = $2, answered_by = $3, answered_at = now() where id = $1 returning account_id`, [id, a.slice(0, 3000), admin]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
    await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'feedback_answered', $2, $3) on conflict do nothing`, [r.rows[0]!.account_id, `feedback:${id}`, `fb:${id}`]);
    await this.roles.audit(this.pool, admin, 'admin.feedback_answer', `feedback:${id}`);
    return { state: 'answered' };
  }

  /** D-082: a hidden donor is revealed only on a formal legal request, by two different super admins, audited. */
  async requestDisclosure(admin: string, b: { code?: unknown; reason?: unknown }) {
    const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
    if (reason.length < 10) throw bad('reason_invalid');
    const k = (await this.pool.query<{ id: string }>(`select id from contribution where anonymous_code = $1 and visibility = 'hidden'`, [b.code])).rows[0];
    if (!k) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query<{ id: string }>('insert into legal_disclosure (contribution_id, reason, requested_by) values ($1, $2, $3) returning id', [k.id, reason, admin]);
    await this.roles.audit(this.pool, admin, 'admin.disclosure_request', `contribution:${k.id}`, { reason });
    return { id: r.rows[0]!.id, state: 'awaiting_second' };
  }
  async approveDisclosure(admin: string, id: string) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const d = (await c.query<{ requested_by: string; approved_by: string | null; contribution_id: string }>('select * from legal_disclosure where id = $1 for update', [id])).rows[0];
      if (!d) throw new NotFoundException({ error: 'not_found' });
      if (d.requested_by === admin) throw new ForbiddenException({ error: 'second_person_required' });
      const k = (await c.query<{ account_ct: Buffer; account_iv: Buffer; account_tag: Buffer }>('select account_ct, account_iv, account_tag from contribution where id = $1', [d.contribution_id])).rows[0]!;
      const acc = open({ ciphertext: k.account_ct, iv: k.account_iv, tag: k.account_tag });
      const who = (await c.query<{ given: string; person_id: string }>('select pn.given, p.id as person_id from person p join person_name pn on pn.person_id = p.id where p.account_id = $1', [acc])).rows[0];
      await c.query('update legal_disclosure set approved_by = $2, opened_at = now() where id = $1', [id, admin]);
      await this.roles.audit(c, admin, 'admin.disclosure_opened', `contribution:${d.contribution_id}`, { requestedBy: d.requested_by });
      return { donor: who?.given ?? null, personId: who?.person_id ?? null };
    });
  }

  async adminAudit() {
    const r = await this.pool.query<{ id: string; action: string; object_ref: string | null; at: Date; given: string | null }>(
      `select a.id::text, a.action, a.object_ref, a.at, (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = a.actor_account_id) as given
         from audit_log a order by a.id desc limit 200`);
    return r.rows.map(x => ({ id: x.id, action: x.action, object: x.object_ref, at: x.at.toISOString(), by: x.given }));
  }
}

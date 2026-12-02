import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { GovernanceService } from '../governance/governance.service';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';
import { TimelineService, shareAudience } from '../timeline/timeline.service';

// Family history (D-118 §5): dated, sourced events on a family or branch page. Not a calendar of occasions and not a
// memory: text with a date (exact or approximate), a source, and optionally the person it is about. Any verified member
// of the family adds or corrects (with a reason, kept); the author or the family moderator removes (with a reason).

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const txt = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
interface Row { id: string; group_id: string; author_account_id: string; title: string; body: string | null; calendar: 'hijri_umq' | 'greg'; year: number; month: number | null; day: number | null; approx: boolean; source: string; url: string | null; person_id: string | null; created_at: Date; updated_at: Date }

@Injectable()
export class FamilyHistoryService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(TimelineService) private readonly timeline: TimelineService,
    @Inject(GovernanceService) private readonly gov: GovernanceService) {
    gov.register('history.add', (a, x) => this.add(a, x[0] as string, x[1] as Record<string, unknown>));
    gov.register('history.edit', (a, x) => this.edit(a, x[0] as string, x[1] as string, x[2] as Record<string, unknown>));
  }

  /** The viewer, and the group as the family page resolves it (a merged family opens as the one it joined). */
  private async access(accountId: string, groupIn: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me || !isId(groupIn)) throw new NotFoundException({ error: 'not_found' });
    const g = (await this.pool.query<{ id: string }>(
      'select k.id from kin_group g join kin_group k on k.id = coalesce(g.merged_into, g.id) where g.id = $1 and k.archived_at is null', [groupIn])).rows[0];
    const comp = (await this.kinship.componentOf(me.personId)).component;
    if (!g || !comp) throw new NotFoundException({ error: 'not_found' });
    const ok = await this.pool.query(`select 1 from membership m join person p on p.id = m.person_id join kin_group k on k.id = m.group_id
      where (k.id = $1 or k.parent_group_id = $1) and p.component_id = $2 limit 1`, [g.id, comp]);
    if (!ok.rowCount) throw new NotFoundException({ error: 'not_found' });
    const kin = (await this.kinship.engineFor(me.personId))!;
    return { me, kin, groupId: g.id };
  }

  private check(b: Record<string, unknown>) {
    const title = txt(b.title), body = txt(b.body) || null, source = txt(b.source), url = txt(b.url) || null;
    if (title.length < 3 || title.length > 120) throw bad('title_invalid');
    if (body && body.length > 2000) throw bad('body_invalid');
    if (source.length < 3 || source.length > 300) throw bad('source_required'); // every event carries its source
    if (url && (url.length > 300 || !/^https?:\/\/\S+$/.test(url))) throw bad('url_invalid');
    const calendar = b.calendar === 'greg' ? 'greg' : b.calendar === 'hijri_umq' ? 'hijri_umq' : null;
    if (!calendar) throw bad('date_invalid');
    const now = new Date().getUTCFullYear(), maxH = Math.floor((now - 622) * 33 / 32) + 1;
    const year = Number(b.year), month = b.month == null || b.month === '' ? null : Number(b.month), day = b.day == null || b.day === '' ? null : Number(b.day);
    if (!Number.isInteger(year) || year < 1 || year > (calendar === 'greg' ? now : maxH)) throw bad('date_invalid');
    if (month !== null && (!Number.isInteger(month) || month < 1 || month > 12)) throw bad('date_invalid');
    if (day !== null && (month === null || !Number.isInteger(day) || day < 1 || day > 30)) throw bad('date_invalid');
    return { title, body, source, url, calendar, year, month, day, approx: b.approx === true };
  }

  async list(accountId: string, groupIn: string) {
    const { me, kin, groupId } = await this.access(accountId, groupIn);
    const r = (await this.pool.query<Row & { author: string | null }>(
      `select e.*, (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = e.author_account_id) as author
         from family_event e where e.group_id = $1 and e.removed_at is null`, [groupId])).rows;
    const linked = r.map(x => x.person_id).filter((x): x is string => !!x);
    const hidden = await hiddenFrom(this.pool, kin, me.personId, linked); // D-101: the link to a hidden woman is not shown
    const names = new Map((await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])', [linked])).rows.map(x => [x.person_id, x.given]));
    const greg = (x: Row) => (x.calendar === 'greg' ? x.year : x.year * 32 / 33 + 622) + ((x.month ?? 6) - 1) / 12 + ((x.day ?? 15) - 1) / 365;
    const shares = await this.timeline.mine(accountId, 'family_event', r.map(x => x.id));
    return r.sort((a, b) => greg(a) - greg(b)).map(x => ({
      id: x.id, title: x.title, body: x.body, date: { calendar: x.calendar, year: x.year, month: x.month, day: x.day, approx: x.approx }, source: x.source, url: x.url,
      person: x.person_id && kin.connected(me.personId, x.person_id) && !hidden.has(x.person_id) ? { id: x.person_id, name: names.get(x.person_id) ?? '' } : null,
      author: x.author, mine: x.author_account_id === accountId, share: shares.get(x.id) ?? null,
    }));
  }

  private async linkable(me: { personId: string }, kin: { connected(a: string, b: string): boolean }, id: unknown): Promise<string | null> {
    if (id === undefined || id === null || id === '') return null;
    if (!isId(id) || !kin.connected(me.personId, id) || (await hiddenFrom(this.pool, (await this.kinship.engineFor(me.personId))!, me.personId, [id])).size) throw bad('person_invalid');
    return id;
  }

  async add(accountId: string, groupIn: string, b: Record<string, unknown>) {
    const { me, kin, groupId } = await this.access(accountId, groupIn);
    const v = this.check(b);
    const person = await this.linkable(me, kin, b.personId);
    const audience = shareAudience(b.share); // #32: on the page only unless the author chose to share
    const gated = await this.gov.gateContent(accountId, 'history.add', [groupIn, b], { family: groupId }, { action: 'event', title: v.title }); // #152 D-219
    if (gated) return gated as never;
    const id = await tx(this.pool, async c => {
      const r = await c.query<{ id: string }>(
        `insert into family_event (group_id, author_account_id, title, body, calendar, year, month, day, approx, source, url, person_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
        [groupId, accountId, v.title, v.body, v.calendar, v.year, v.month, v.day, v.approx, v.source, v.url, person]);
      if (audience) await this.timeline.share(c, 'family_event', r.rows[0]!.id, accountId, audience);
      return r.rows[0]!.id;
    });
    return { id };
  }

  /** A correction by any member of the family, with a reason; the previous version is kept. */
  async edit(accountId: string, groupIn: string, eventId: string, b: Record<string, unknown>) {
    const { me, kin, groupId } = await this.access(accountId, groupIn);
    const reason = txt(b.reason);
    if (reason.length < 3) throw bad('reason_required');
    const v = this.check(b);
    const person = await this.linkable(me, kin, b.personId);
    const gated = await this.gov.gateContent(accountId, 'history.edit', [groupIn, eventId, b], { family: groupId }, { action: 'event_edit', title: v.title, reason }); // #152 D-219
    if (gated) return gated as never;
    await tx(this.pool, async c => {
      const old = (await c.query<Row>('select * from family_event where id = $1 and group_id = $2 and removed_at is null for update', [isId(eventId) ? eventId : null, groupId])).rows[0];
      if (!old) throw new NotFoundException({ error: 'not_found' });
      const { id: _i, group_id: _g, created_at: _c, updated_at: _u, ...before } = old;
      await c.query('insert into family_event_version (event_id, author_account_id, reason, before) values ($1, $2, $3, $4)', [old.id, accountId, reason, JSON.stringify(before)]);
      await c.query(`update family_event set title = $2, body = $3, calendar = $4, year = $5, month = $6, day = $7, approx = $8, source = $9, url = $10, person_id = $11, updated_at = now() where id = $1`,
        [old.id, v.title, v.body, v.calendar, v.year, v.month, v.day, v.approx, v.source, v.url, person]);
    });
    return { ok: true };
  }

  async versions(accountId: string, groupIn: string, eventId: string) {
    const { groupId } = await this.access(accountId, groupIn);
    const r = await this.pool.query<{ reason: string; created_at: Date; before: Record<string, unknown>; author: string | null }>(
      `select v.reason, v.created_at, v.before, (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = v.author_account_id) as author
         from family_event_version v join family_event e on e.id = v.event_id where e.id = $1 and e.group_id = $2 order by v.created_at desc`, [isId(eventId) ? eventId : null, groupId]);
    return r.rows.map(x => ({ reason: x.reason, at: x.created_at.toISOString(), author: x.author, before: { title: x.before.title, year: x.before.year, calendar: x.before.calendar, source: x.before.source } }));
  }

  /** Removed by its author or the family's moderator, with a reason; the row and its versions stay. */
  async remove(accountId: string, groupIn: string, eventId: string, reasonIn: unknown) {
    const { groupId } = await this.access(accountId, groupIn);
    const reason = txt(reasonIn);
    if (reason.length < 3) throw bad('reason_required');
    const e = (await this.pool.query<{ author_account_id: string }>('select author_account_id from family_event where id = $1 and group_id = $2 and removed_at is null', [isId(eventId) ? eventId : null, groupId])).rows[0];
    if (!e) throw new NotFoundException({ error: 'not_found' });
    const mod = (await this.pool.query(`select 1 from role_assignment where account_id = $1 and role = 'family_moderator' and scope_id = $2 and ends is null`, [accountId, groupId])).rowCount;
    if (e.author_account_id !== accountId && !mod) throw new ForbiddenException({ error: 'not_allowed' });
    await this.pool.query('update family_event set removed_at = now(), removed_by = $2, removed_reason = $3 where id = $1', [eventId, accountId, reason]);
    return { ok: true };
  }
}

import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { AccessService, kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { PG } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { titled } from '../kinship/address';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';
import { PolicyService } from '../policy/policy.service';
import { RolesService } from '../roles/roles.service';
import { normalizeName } from '@qurba/arabic';

// D-124 (owner, 2026-11-17): messages only where two sides need to talk about one thing, never a mailbox between
// members (WhatsApp stays the chat, D-009):
//   - a help request (a bill) or a general need: the person in need and whoever offers to help;
//   - a gathering: an invitee and the organiser.
// Each side chooses whether the other sees his name; until then he is «فاعل خير من أقاربك», «صاحب الحاجة»,
// «أحد المدعوين» or «منظّم اللقاء». General needs (a job, a qard hasan, a lift…) connect the two sides only: Qurba
// records no amounts and no repayments.
// Owner, 2026-11-24: private messages between relatives come back («الرسائل», context 'kin'), within each person's
// messaging audience, blocks and D-101/D-154 for women. A sender may hide his name; a conversation with his name is a
// separate conversation, and nothing the recipient receives ties the two together.

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
type Context = 'direct' | 'need' | 'gathering' | 'kin';
const KINDS = ['job', 'loan', 'transport', 'other'] as const;
export const NEED_KIND: Record<(typeof KINDS)[number], string> = { job: 'وظيفة', loan: 'قرض حسن', transport: 'توصيل', other: 'حاجة' };
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

interface Me { personId: string; kin: NonNullable<Awaited<ReturnType<KinshipService['engineFor']>>>; familyId: string | null; familyIds: string[] }
interface Subject { owner: string; ownerPerson: string; title: string; ownerNamed: boolean; sees: boolean }

@Injectable()
export class MessagesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(PolicyService) private readonly policy: PolicyService, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(AccessService) private readonly access: AccessService) {}

  private async me(accountId: string): Promise<Me> {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const kin = (await this.kinship.engineFor(p.personId))!;
    const familyId = await this.access.activeLineageFamilyId(p.personId);
    const familyIds = await this.access.activeLineageFamilyIds(p.personId);
    return { personId: p.personId, kin, familyId, familyIds };
  }
  private async reaches(me: Me, audience: string, requesterPerson: string, itemFamilyId: string | null) {
    if (audience === 'verified') {
      if (itemFamilyId) {
        if (!me.familyIds.includes(itemFamilyId)) return false;
      } else {
        const reqFams = await this.access.activeLineageFamilyIds(requesterPerson);
        if (!reqFams.some(fid => me.familyIds.includes(fid))) return false;
      }
      return me.kin.connected(me.personId, requesterPerson);
    }
    const sameFam = itemFamilyId ? me.familyIds.includes(itemFamilyId) : false;
    if (!sameFam && !(await this.access.inScope(me.personId, requesterPerson))) return false;
    return me.kin.close(me.personId, requesterPerson);
  }

  // ───────── general needs ─────────
  async createNeed(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const kind = KINDS.find(k => k === b.kind); if (!kind) throw bad('kind_invalid');
    const title = clean(b.title, 120); if (title.length < 3) throw bad('title_invalid');
    const note = clean(b.note, 500) || null;
    if (b.audience !== 'close' && b.audience !== 'verified') throw bad('audience_invalid');
    const open = (await this.pool.query<{ n: number }>(`select count(*)::int as n from need_request where requester_account_id = $1 and state = 'open'`, [accountId])).rows[0]!.n;
    if (open >= 5) throw bad('too_many_open');
    const r = await this.pool.query<{ id: string }>(
      `insert into need_request (family_id, requester_account_id, requester_person_id, kind, title, note, audience, show_name) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [me.familyId, accountId, me.personId, kind, title, note, b.audience, b.showName === true]);
    return { id: r.rows[0]!.id };
  }

  async needs(accountId: string) {
    const me = await this.me(accountId);
    const r = await this.pool.query<{ id: string; family_id: string | null; requester_account_id: string; requester_person_id: string; kind: keyof typeof NEED_KIND; title: string; note: string | null; audience: string; show_name: boolean; state: string; created_at: Date; given: string }>(
      `select n.*, pn.given from need_request n join person_name pn on pn.person_id = n.requester_person_id
        where (n.state = 'open' or n.requester_account_id = $2)
          and (n.requester_account_id = $2
               or n.family_id = any($1::uuid[])
               or (n.audience = 'close' and n.requester_person_id = any($3::uuid[]))
               or (n.family_id is null and ${SAME_LINEAGE_FAMILY_SQL('n.requester_person_id', '$4::uuid')}))
        order by n.created_at desc limit 50`, [me.familyIds, accountId, kinNodes(me.kin, me.personId), me.personId]);
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, r.rows.map(x => x.requester_person_id)); // D-101
    const threads = (await this.pool.query<{ context_id: string; n: number }>(
      `select context_id, count(*)::int as n from message_thread where context = 'need' and owner_account_id = $1 group by context_id`, [accountId])).rows;
    const visibleRows: typeof r.rows = [];
    for (const x of r.rows) {
      if (x.requester_account_id === accountId || (!hidden.has(x.requester_person_id) && (await this.reaches(me, x.audience, x.requester_person_id, x.family_id)))) {
        visibleRows.push(x);
      }
    }
    return visibleRows.map(x => {
      const mine = x.requester_account_id === accountId;
      return {
        id: x.id, kind: x.kind, kindName: NEED_KIND[x.kind], title: x.title, note: x.note, state: x.state, audience: x.audience, showName: x.show_name, mine, createdAt: x.created_at.toISOString(),
        requester: mine ? 'أنت' : x.show_name ? titled(me.kin, me.personId, x.requester_person_id, x.given) : x.audience === 'close' ? 'أحد أقاربك المقرّبين' : 'أحد أقاربك',
        offers: mine ? threads.find(t => t.context_id === x.id)?.n ?? 0 : undefined,
      };
    });
  }

  async closeNeed(accountId: string, id: string, state: unknown) {
    if (!isId(id) || (state !== 'met' && state !== 'closed')) throw bad('invalid');
    const r = await this.pool.query(`update need_request set state = $3, closed_at = now() where id = $1 and requester_account_id = $2 and state = 'open'`, [id, accountId, state]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
    return { state };
  }

  // ───────── threads ─────────
  /** Who owns the subject, how it is called, and whether this viewer may write about it. */
  private async subject(me: Me, accountId: string, context: Exclude<Context, 'kin'>, id: string): Promise<Subject | null> {
    if (context === 'need') {
      const x = (await this.pool.query<{ requester_account_id: string; requester_person_id: string; title: string; audience: string; show_name: boolean; state: string; family_id: string | null }>(
        'select requester_account_id, requester_person_id, title, audience, show_name, state, family_id from need_request where id = $1', [id])).rows[0];
      if (!x) return null;
      const hidden = await hiddenFrom(this.pool, me.kin, me.personId, [x.requester_person_id]);
      const sees = x.requester_account_id === accountId || (x.state === 'open' && !hidden.has(x.requester_person_id) && (await this.reaches(me, x.audience, x.requester_person_id, x.family_id)));
      return { owner: x.requester_account_id, ownerPerson: x.requester_person_id, title: x.title, ownerNamed: x.show_name, sees };
    }
    if (context === 'direct') {
      const x = (await this.pool.query<{ requester_account_id: string; requester_person_id: string; biller: string; audience: string; show_name: boolean; state: string; family_id: string | null; helper_account_id: string | null }>(
        'select requester_account_id, requester_person_id, biller, audience, show_name, state, family_id, helper_account_id from direct_help where id = $1', [id])).rows[0];
      if (!x) return null;
      const hidden = await hiddenFrom(this.pool, me.kin, me.personId, [x.requester_person_id]);
      const sees = x.requester_account_id === accountId || x.helper_account_id === accountId
        || (x.state === 'open' && !hidden.has(x.requester_person_id) && (await this.reaches(me, x.audience, x.requester_person_id, x.family_id)));
      return { owner: x.requester_account_id, ownerPerson: x.requester_person_id, title: `فاتورة ${x.biller}`, ownerNamed: x.show_name, sees };
    }
    const g = (await this.pool.query<{ organizer_account_id: string; organizer_person_id: string; title: string; hide_organizer: boolean; invited: string[]; family_id: string | null }>(
      'select organizer_account_id, organizer_person_id, title, hide_organizer, invited, family_id from gathering where id = $1', [id])).rows[0];
    if (!g) return null;
    const inFamilyOrInvited = g.organizer_account_id === accountId || g.invited.includes(accountId);
    const sameFam = !g.family_id || me.familyIds.includes(g.family_id) || g.organizer_account_id === accountId || g.invited.includes(accountId);
    return { owner: g.organizer_account_id, ownerPerson: g.organizer_person_id, title: g.title, ownerNamed: !g.hide_organizer, sees: inFamilyOrInvited && sameFam };
  }

  /** Opens (or returns) my conversation about a subject, or with a relative. Only the side that does not own a subject starts one. */
  async open(accountId: string, b: Record<string, unknown>) {
    if (b.context === 'kin') return this.openKin(accountId, b.personId, b.named === true);
    const context = (['direct', 'need', 'gathering'] as const).find(c => c === b.context);
    if (!context || !isId(b.id)) throw bad('invalid');
    const me = await this.me(accountId);
    const s = await this.subject(me, accountId, context, b.id);
    if (!s || !s.sees) throw new NotFoundException({ error: 'not_found' });
    if (s.owner === accountId) throw bad('own_subject');
    const r = await this.pool.query<{ id: string }>(
      `insert into message_thread (context, context_id, owner_account_id, other_account_id, owner_named, other_named) values ($1, $2, $3, $4, $5, $6)
       on conflict (context, context_id, other_account_id) do update set other_named = message_thread.other_named or excluded.other_named returning id`,
      [context, b.id, s.owner, accountId, s.ownerNamed, b.named === true]);
    return { id: r.rows[0]!.id };
  }

  // ───────── private messages between relatives (owner, 2026-11-24) ─────────
  /**
   * May I write to this relative? His (or her) messaging audience decides on the server (FR-077, D-147: a woman's
   * default is her mahrams and the women of the family), a block either way refuses, and a woman whose name I may not
   * see (D-154) cannot be chosen. Every refusal is the same 404, so a block stays silent.
   */
  private async mayWrite(me: Me, personId: string): Promise<string | null> {
    return (await this.policy.messageable(me.personId, [personId])).get(personId) ?? null;
  }

  /**
   * Relatives I may write to: a name search (closest first, at most 20), or the closest ones when nothing is typed.
   * Owner, 2026-11-25: it listed only the close circle and read an arbitrary 300 rows, so a relative who meets me at the
   * 6th grandfather was missing. Every registered relative of the family is a candidate now, ranked by kinship, and each
   * is checked against the policy (presence, messaging audience, blocks) before it is listed. Named by kinship (D-121).
   */
  async recipients(accountId: string, qIn: unknown) {
    const me = await this.me(accountId);
    // Owner report 2026-12-14: typing the full name («محمد بن صالح») found nobody; the first name is what is matched.
    const q = normalizeName((typeof qIn === 'string' ? qIn.slice(0, 40) : '').trim().split(/\s+/)[0] ?? '');
    const r = await this.pool.query<{ id: string; given: string }>(
      `select p.id, pn.given from person p join person_name pn on pn.person_id = p.id join account a on a.id = p.account_id and a.status = 'active'
        where p.id <> $1 and p.removed_at is null
          and (p.id = any($2::uuid[]) or ${SAME_LINEAGE_FAMILY_SQL('p.id', '$1::uuid')})
          and ($3 = '' or pn.search_key like $3 || '%') limit 5000`,
      [me.personId, kinNodes(me.kin, me.personId), q.replace(/[\\%_]/g, c => `\\${c}`)]);
    const rows = r.rows.filter(x => me.kin.has(x.id));
    rows.sort((a, b) => (me.kin.degree(me.personId, a.id) ?? 99) - (me.kin.degree(me.personId, b.id) ?? 99));
    const out: { personId: string; name: string }[] = [];
    for (const x of rows) {
      if (out.length >= 20) break;
      if (await this.mayWrite(me, x.id)) out.push({ personId: x.id, name: titled(me.kin, me.personId, x.id, x.given) });
    }
    return out;
  }

  /**
   * A conversation with a relative, with my name or without it. The two are separate conversations: the one without a
   * name is never joined to, grouped with, or revealed by the one with it (owner, 2026-11-24). Writing again without a
   * name to the same relative continues the same unnamed conversation; with the name, the one named conversation of the
   * pair, whoever started it.
   */
  private async openKin(accountId: string, personId: unknown, named: boolean) {
    if (!isId(personId)) throw bad('invalid');
    const me = await this.me(accountId);
    const to = await this.mayWrite(me, personId);
    if (!to || to === accountId) throw new NotFoundException({ error: 'not_found' });
    const existing = async () => (await this.pool.query<{ id: string }>(named
      ? `select id from message_thread where context = 'kin' and sender_anonymous = false
           and least(owner_account_id, other_account_id) = least($1::uuid, $2::uuid) and greatest(owner_account_id, other_account_id) = greatest($1::uuid, $2::uuid)`
      : `select id from message_thread where context = 'kin' and sender_anonymous = true and other_account_id = $1 and owner_account_id = $2`, [accountId, to])).rows[0];
    const found = await existing();
    if (found) return { id: found.id };
    const today = (await this.pool.query<{ n: number }>(
      `select count(*)::int as n from message_thread where context = 'kin' and other_account_id = $1 and created_at > now() - interval '1 day'`, [accountId])).rows[0]!.n;
    if (today >= 20) throw bad('too_many');
    await this.pool.query(
      `insert into message_thread (context, context_id, owner_account_id, other_account_id, owner_named, other_named, sender_anonymous)
       values ('kin', gen_random_uuid(), $1, $2, true, $3, $4) on conflict do nothing`, [to, accountId, named, !named]);
    return { id: (await existing())!.id };
  }

  private async thread(accountId: string, id: string) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const t = (await this.pool.query<Thread>('select * from message_thread where id = $1', [id])).rows[0];
    if (!t || (t.owner_account_id !== accountId && t.other_account_id !== accountId)) throw new NotFoundException({ error: 'not_found' });
    if (await this.refuses(accountId, t)) throw new NotFoundException({ error: 'not_found' });
    return t;
  }

  /** The other side of a conversation. */
  private them(t: Thread, accountId: string) { return t.owner_account_id === accountId ? t.other_account_id : t.owner_account_id; }
  /** Whether the other side is named to me in this conversation. */
  private named(t: Thread, accountId: string) { return t.owner_account_id === accountId ? t.other_named : t.owner_named; }

  /**
   * This reader blocked the conversation, or the other side's account. Then the conversation leaves his list, and what
   * the other side sends is kept but withheld from him; the sender is not told (FR-076).
   */
  private async refuses(reader: string, t: Thread): Promise<boolean> {
    if (t.owner_account_id === reader ? t.owner_blocked : t.other_blocked) return true;
    return !!(await this.pool.query('select 1 from block where blocker_account_id = $1 and blocked_account_id = $2', [reader, this.them(t, reader)])).rowCount;
  }

  private async label(me: Me, t: Thread, accountId: string): Promise<{ with: string; personId: string | null }> {
    const iOwn = t.owner_account_id === accountId;
    if (!this.named(t, accountId)) {
      // A hidden side gets the same words in every conversation: nothing tells two of them apart.
      const anon = t.context === 'kin' ? 'قريب لم يذكر اسمه' : iOwn ? (t.context === 'gathering' ? 'أحد المدعوين' : 'فاعل خير من أقاربك') : t.context === 'gathering' ? 'منظّم اللقاء' : 'صاحب الحاجة';
      return { with: anon, personId: null };
    }
    const p = (await this.pool.query<{ id: string; given: string }>('select p.id, pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = $1', [this.them(t, accountId)])).rows[0];
    if (!p) return { with: 'قريبك', personId: null };
    const masked = (await hiddenFrom(this.pool, me.kin, me.personId, [p.id])).has(p.id); // D-154: her name only to her audience
    return { with: titled(me.kin, me.personId, p.id, masked ? '' : p.given), personId: t.context === 'kin' && !masked ? p.id : null };
  }

  /** Messages this reader may see ($1): never one hidden by a moderator, never one withheld from him by his own block. */
  private static readonly VISIBLE = `not m.hidden and (not m.withheld or m.from_account_id = $1)`;

  /** scope: 'kin' (relatives), 'subjects' (bills, needs, gatherings) or everything. */
  async list(accountId: string, scope?: unknown) {
    const me = await this.me(accountId);
    const r = await this.pool.query<Thread & { last_body: string | null; last_at: Date | null; last_from: string | null; read_at: Date | null }>(
      `select t.*, m.body as last_body, m.created_at as last_at, m.from_account_id as last_from, r.read_at
         from message_thread t
         left join lateral (select body, created_at, from_account_id from thread_message m where m.thread_id = t.id and ${MessagesService.VISIBLE} order by created_at desc limit 1) m on true
         left join thread_read r on r.thread_id = t.id and r.account_id = $1
        where (t.owner_account_id = $1 or t.other_account_id = $1) and ($2::text is null or ($2 = 'kin') = (t.context = 'kin'))
          and not (case when t.owner_account_id = $1 then t.owner_blocked else t.other_blocked end)
          and not exists (select 1 from block b where b.blocker_account_id = $1 and b.blocked_account_id = case when t.owner_account_id = $1 then t.other_account_id else t.owner_account_id end)
        order by coalesce(m.created_at, t.created_at) desc limit 100`, [accountId, scope === 'kin' || scope === 'subjects' ? scope : null]);
    const out = [];
    for (const t of r.rows) {
      // A conversation with a relative is listed once it has a message the reader may see.
      if (t.context === 'kin' && !t.last_at) continue;
      const s = t.context === 'kin' ? null : await this.subject(me, accountId, t.context, t.context_id);
      out.push({
        id: t.id, ...this.shape(t, accountId, s?.title), ...(await this.label(me, t, accountId)),
        last: t.last_body ? { body: t.last_body, mine: t.last_from === accountId, at: t.last_at!.toISOString() } : null,
        unread: !!t.last_at && t.last_from !== accountId && (!t.read_at || t.read_at < t.last_at),
      });
    }
    return out;
  }

  /** Fields every reader gets. A conversation with a relative carries no subject id: nothing ties two of them. */
  private shape(t: Thread, accountId: string, title?: string) {
    const kin = t.context === 'kin';
    return {
      context: t.context, contextId: kin ? null : t.context_id, title: kin ? 'رسالة خاصة' : title ?? 'طلب أُغلق',
      meNamed: t.owner_account_id === accountId ? t.owner_named : t.other_named,
      withNamed: this.named(t, accountId),
    };
  }

  async messages(accountId: string, id: string) {
    const t = await this.thread(accountId, id);
    const me = await this.me(accountId);
    const s = t.context === 'kin' ? null : await this.subject(me, accountId, t.context, t.context_id);
    const m = await this.pool.query<{ id: string; from_account_id: string; body: string; created_at: Date }>(
      `select id, from_account_id, body, created_at from thread_message m where thread_id = $2 and ${MessagesService.VISIBLE} order by created_at limit 500`, [accountId, id]);
    await this.pool.query('insert into thread_read (thread_id, account_id) values ($1, $2) on conflict (thread_id, account_id) do update set read_at = now()', [id, accountId]);
    return {
      id, ...this.shape(t, accountId, s?.title), ...(await this.label(me, t, accountId)),
      messages: m.rows.map(x => ({ id: x.id, mine: x.from_account_id === accountId, body: x.body, at: x.created_at.toISOString() })),
    };
  }

  async send(accountId: string, id: string, bodyIn: unknown) {
    const t = await this.thread(accountId, id);
    const body = typeof bodyIn === 'string' ? bodyIn.trim().slice(0, 1000) : '';
    if (!body) throw bad('body_invalid');
    const recent = (await this.pool.query<{ n: number }>(`select count(*)::int as n from thread_message where from_account_id = $1 and created_at > now() - interval '1 hour'`, [accountId])).rows[0]!.n;
    if (recent >= 60) throw bad('too_many');
    const to = this.them(t, accountId);
    const withheld = await this.refuses(to, t);
    const m = await this.pool.query<{ id: string }>('insert into thread_message (thread_id, from_account_id, body, withheld) values ($1, $2, $3, $4) returning id', [id, accountId, body, withheld]);
    await this.pool.query('insert into thread_read (thread_id, account_id) values ($1, $2) on conflict (thread_id, account_id) do update set read_at = now()', [id, accountId]);
    // Every message queues a content-free push at once (owner, 2026-11-24: no ten-minute window). Messages are counted
    // in their own tab, so they no longer add an item to the notifications list.
    if (!withheld) await this.pool.query(`insert into push_outbox (account_id, kind) values ($1, 'message')`, [to]);
    return { id: m.rows[0]!.id };
  }

  /** Either side of a subject conversation may choose, later, to show his name. A conversation with a relative keeps
   *  the choice it began with: to be known, he writes in a separate conversation with his name. */
  async reveal(accountId: string, id: string) {
    const t = await this.thread(accountId, id);
    if (t.context === 'kin') throw bad('kin_fixed');
    await this.pool.query(`update message_thread set ${t.owner_account_id === accountId ? 'owner_named' : 'other_named'} = true where id = $1`, [id]);
    return { named: true };
  }

  /**
   * «حظر» from a conversation, silent like every block (FR-076). When the other side is named to me it is the usual
   * account block. When his name is hidden it blocks this conversation only (his name stays hidden, also from me); his
   * later messages here are kept but never reach me. Audited either way.
   */
  async block(accountId: string, id: string) {
    const t = await this.thread(accountId, id);
    const them = this.them(t, accountId);
    if (this.named(t, accountId)) {
      const ins = await this.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2) on conflict do nothing', [accountId, them]);
      if (ins.rowCount) await this.pool.query(`insert into block_audit (blocker_account_id, blocked_account_id, action) values ($1, $2, 'block')`, [accountId, them]);
    } else {
      await this.pool.query(`update message_thread set ${t.owner_account_id === accountId ? 'owner_blocked' : 'other_blocked'} = true where id = $1`, [id]);
      await this.roles.audit(this.pool, accountId, 'member.thread_block', `thread:${id}`);
    }
    return { blocked: true };
  }

  async unread(accountId: string) {
    return { unread: (await this.list(accountId)).filter(t => t.unread).length };
  }
}

interface Thread { id: string; context: Context; context_id: string; owner_account_id: string; other_account_id: string; owner_named: boolean; other_named: boolean; sender_anonymous: boolean | null; owner_blocked: boolean; other_blocked: boolean; created_at: Date }

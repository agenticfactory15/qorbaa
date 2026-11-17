import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { titled } from '../kinship/address';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';

// D-124 (owner, 2026-11-17): messages only where two sides need to talk about one thing, never a mailbox between
// members (WhatsApp stays the chat, D-009):
//   - a help request (a bill) or a general need: the person in need and whoever offers to help;
//   - a gathering: an invitee and the organiser.
// Each side chooses whether the other sees his name; until then he is «فاعل خير من أقاربك», «صاحب الحاجة»,
// «أحد المدعوين» or «منظّم اللقاء». General needs (a job, a qard hasan, a lift…) connect the two sides only: Qurba
// records no amounts and no repayments.

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
type Context = 'direct' | 'need' | 'gathering';
const KINDS = ['job', 'loan', 'transport', 'other'] as const;
export const NEED_KIND: Record<(typeof KINDS)[number], string> = { job: 'وظيفة', loan: 'قرض حسن', transport: 'توصيل', other: 'حاجة' };
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

interface Me { personId: string; kin: NonNullable<Awaited<ReturnType<KinshipService['engineFor']>>>; comp: string | null }
interface Subject { owner: string; ownerPerson: string; title: string; ownerNamed: boolean; sees: boolean }

@Injectable()
export class MessagesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  private async me(accountId: string): Promise<Me> {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const kin = (await this.kinship.engineFor(p.personId))!;
    return { personId: p.personId, kin, comp: (await this.kinship.componentOf(p.personId)).component };
  }
  private reaches(me: Me, audience: string, person: string) {
    return audience === 'verified' ? me.kin.connected(me.personId, person) : me.kin.close(me.personId, person);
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
      `insert into need_request (component_id, requester_account_id, requester_person_id, kind, title, note, audience, show_name) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [me.comp, accountId, me.personId, kind, title, note, b.audience, b.showName === true]);
    return { id: r.rows[0]!.id };
  }

  async needs(accountId: string) {
    const me = await this.me(accountId);
    const r = await this.pool.query<{ id: string; requester_account_id: string; requester_person_id: string; kind: keyof typeof NEED_KIND; title: string; note: string | null; audience: string; show_name: boolean; state: string; created_at: Date; given: string }>(
      `select n.*, pn.given from need_request n join person_name pn on pn.person_id = n.requester_person_id
        where n.component_id = $1 and (n.state = 'open' or n.requester_account_id = $2) order by n.created_at desc limit 50`, [me.comp, accountId]);
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, r.rows.map(x => x.requester_person_id)); // D-101
    const threads = (await this.pool.query<{ context_id: string; n: number }>(
      `select context_id, count(*)::int as n from message_thread where context = 'need' and owner_account_id = $1 group by context_id`, [accountId])).rows;
    return r.rows.filter(x => x.requester_account_id === accountId || (!hidden.has(x.requester_person_id) && this.reaches(me, x.audience, x.requester_person_id))).map(x => {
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
  private async subject(me: Me, accountId: string, context: Context, id: string): Promise<Subject | null> {
    if (context === 'need') {
      const x = (await this.pool.query<{ requester_account_id: string; requester_person_id: string; title: string; audience: string; show_name: boolean; state: string; component_id: string }>(
        'select requester_account_id, requester_person_id, title, audience, show_name, state, component_id from need_request where id = $1', [id])).rows[0];
      if (!x || x.component_id !== me.comp) return null;
      const hidden = await hiddenFrom(this.pool, me.kin, me.personId, [x.requester_person_id]);
      const sees = x.requester_account_id === accountId || (x.state === 'open' && !hidden.has(x.requester_person_id) && this.reaches(me, x.audience, x.requester_person_id));
      return { owner: x.requester_account_id, ownerPerson: x.requester_person_id, title: x.title, ownerNamed: x.show_name, sees };
    }
    if (context === 'direct') {
      const x = (await this.pool.query<{ requester_account_id: string; requester_person_id: string; biller: string; audience: string; show_name: boolean; state: string; component_id: string; helper_account_id: string | null }>(
        'select requester_account_id, requester_person_id, biller, audience, show_name, state, component_id, helper_account_id from direct_help where id = $1', [id])).rows[0];
      if (!x || x.component_id !== me.comp) return null;
      const hidden = await hiddenFrom(this.pool, me.kin, me.personId, [x.requester_person_id]);
      const sees = x.requester_account_id === accountId || x.helper_account_id === accountId
        || (x.state === 'open' && !hidden.has(x.requester_person_id) && this.reaches(me, x.audience, x.requester_person_id));
      return { owner: x.requester_account_id, ownerPerson: x.requester_person_id, title: `فاتورة ${x.biller}`, ownerNamed: x.show_name, sees };
    }
    const g = (await this.pool.query<{ organizer_account_id: string; organizer_person_id: string; title: string; hide_organizer: boolean; invited: string[]; component_id: string }>(
      'select organizer_account_id, organizer_person_id, title, hide_organizer, invited, component_id from gathering where id = $1', [id])).rows[0];
    if (!g || g.component_id !== me.comp) return null;
    return { owner: g.organizer_account_id, ownerPerson: g.organizer_person_id, title: g.title, ownerNamed: !g.hide_organizer, sees: g.organizer_account_id === accountId || g.invited.includes(accountId) };
  }

  /** Opens (or returns) my conversation about a subject. Only the side that does not own it starts one. */
  async open(accountId: string, b: Record<string, unknown>) {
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

  private async thread(accountId: string, id: string) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const t = (await this.pool.query<{ id: string; context: Context; context_id: string; owner_account_id: string; other_account_id: string; owner_named: boolean; other_named: boolean }>(
      'select * from message_thread where id = $1', [id])).rows[0];
    if (!t || (t.owner_account_id !== accountId && t.other_account_id !== accountId)) throw new NotFoundException({ error: 'not_found' });
    return t;
  }

  private async label(me: Me, t: { context: Context; owner_account_id: string; other_account_id: string; owner_named: boolean; other_named: boolean }, accountId: string) {
    const iOwn = t.owner_account_id === accountId;
    const them = iOwn ? t.other_account_id : t.owner_account_id;
    const named = iOwn ? t.other_named : t.owner_named;
    const anon = iOwn ? (t.context === 'gathering' ? 'أحد المدعوين' : 'فاعل خير من أقاربك') : t.context === 'gathering' ? 'منظّم اللقاء' : 'صاحب الحاجة';
    if (!named) return anon;
    const p = (await this.pool.query<{ id: string; given: string }>('select p.id, pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = $1', [them])).rows[0];
    return p ? titled(me.kin, me.personId, p.id, p.given) : anon;
  }

  async list(accountId: string) {
    const me = await this.me(accountId);
    const r = await this.pool.query<{ id: string; context: Context; context_id: string; owner_account_id: string; other_account_id: string; owner_named: boolean; other_named: boolean; last_body: string | null; last_at: Date | null; last_from: string | null; read_at: Date | null }>(
      `select t.*, m.body as last_body, m.created_at as last_at, m.from_account_id as last_from, r.read_at
         from message_thread t
         left join lateral (select body, created_at, from_account_id from thread_message where thread_id = t.id order by created_at desc limit 1) m on true
         left join thread_read r on r.thread_id = t.id and r.account_id = $1
        where t.owner_account_id = $1 or t.other_account_id = $1
        order by coalesce(m.created_at, t.created_at) desc limit 100`, [accountId]);
    const out = [];
    for (const t of r.rows) {
      const s = await this.subject(me, accountId, t.context, t.context_id);
      out.push({
        id: t.id, context: t.context, contextId: t.context_id, title: s?.title ?? 'طلب أُغلق', with: await this.label(me, t, accountId),
        meNamed: t.owner_account_id === accountId ? t.owner_named : t.other_named,
        last: t.last_body ? { body: t.last_body, mine: t.last_from === accountId, at: t.last_at!.toISOString() } : null,
        unread: !!t.last_at && t.last_from !== accountId && (!t.read_at || t.read_at < t.last_at),
      });
    }
    return out;
  }

  async messages(accountId: string, id: string) {
    const t = await this.thread(accountId, id);
    const me = await this.me(accountId);
    const s = await this.subject(me, accountId, t.context, t.context_id);
    const m = await this.pool.query<{ id: string; from_account_id: string; body: string; created_at: Date }>(
      'select id, from_account_id, body, created_at from thread_message where thread_id = $1 order by created_at limit 500', [id]);
    await this.pool.query('insert into thread_read (thread_id, account_id) values ($1, $2) on conflict (thread_id, account_id) do update set read_at = now()', [id, accountId]);
    return {
      id, context: t.context, contextId: t.context_id, title: s?.title ?? 'طلب أُغلق', with: await this.label(me, t, accountId),
      meNamed: t.owner_account_id === accountId ? t.owner_named : t.other_named,
      messages: m.rows.map(x => ({ id: x.id, mine: x.from_account_id === accountId, body: x.body, at: x.created_at.toISOString() })),
    };
  }

  async send(accountId: string, id: string, bodyIn: unknown) {
    const t = await this.thread(accountId, id);
    const body = typeof bodyIn === 'string' ? bodyIn.trim().slice(0, 1000) : '';
    if (!body) throw bad('body_invalid');
    const recent = (await this.pool.query<{ n: number }>(`select count(*)::int as n from thread_message where from_account_id = $1 and created_at > now() - interval '1 hour'`, [accountId])).rows[0]!.n;
    if (recent >= 60) throw bad('too_many');
    const m = await this.pool.query<{ id: string }>('insert into thread_message (thread_id, from_account_id, body) values ($1, $2, $3) returning id', [id, accountId, body]);
    await this.pool.query('insert into thread_read (thread_id, account_id) values ($1, $2) on conflict (thread_id, account_id) do update set read_at = now()', [id, accountId]);
    // One notice a day per conversation, without names (the other side may not have chosen to show his).
    const to = t.owner_account_id === accountId ? t.other_account_id : t.owner_account_id;
    await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'message', $2, $3) on conflict do nothing`,
      [to, `thread:${id}`, `thread:${id}:${new Date().toISOString().slice(0, 10)}`]);
    return { id: m.rows[0]!.id };
  }

  /** Either side may choose, later, to show his name to the other. */
  async reveal(accountId: string, id: string) {
    const t = await this.thread(accountId, id);
    await this.pool.query(`update message_thread set ${t.owner_account_id === accountId ? 'owner_named' : 'other_named'} = true where id = $1`, [id]);
    return { named: true };
  }

  async unread(accountId: string) {
    return { unread: (await this.list(accountId)).filter(t => t.unread).length };
  }
}

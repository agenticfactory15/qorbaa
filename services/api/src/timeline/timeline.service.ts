import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AccessService, kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { PG } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';
const toArabicDigits = (n: number) => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);

// Sharing in the timeline with the author's consent (#32). Off by default: the author chooses at save time. A card has
// one source (a memory on a وفاء page, or a family or tribe «نبذة») and reads its text from it, so an edit shows at once,
// and a removed, objected or hidden source, or a withdrawn share, shows nothing. Viewers are the intersection of the
// share's audience and the people who may see the source. Nothing from إحسان is ever a source.

export type ShareAudience = 'verified' | 'close';
export type SourceKind = 'memory' | 'group_about' | 'family_event' | 'gathering';
export interface ShareCard {
  id: string; sourceKind: SourceKind; href: string; title: string; body: string;
  author: { name: string; title: string | null }; audience: ShareAudience; createdAt: string; mine: boolean; likes: number; liked: boolean; comments: number;
}
const PAGE = 30;

export function shareAudience(x: unknown): ShareAudience | null {
  if (x === undefined || x === null || x === false || x === 'none') return null;
  if (x === 'verified' || x === 'close') return x;
  throw new BadRequestException({ error: 'audience_invalid' });
}

@Injectable()
export class TimelineService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(AccessService) private readonly access: AccessService) {}

  /** Called by the source's save, in its transaction: the author consented, with this audience. One card per source. */
  async share(c: PoolClient | Pool, kind: SourceKind, sourceId: string, accountId: string, audience: ShareAudience) {
    const me = await personOfAccount(this.pool, accountId);
    const familyId = me ? await this.access.activeLineageFamilyId(me.personId) : null;
    // Re-sharing an edited «نبذة» moves the same card up instead of adding another (no noise from small edits).
    await c.query(
      `insert into timeline_share (source_kind, source_id, author_account_id, family_id, audience) values ($1, $2, $3, $4, $5)
       on conflict (source_kind, source_id) do update set author_account_id = excluded.author_account_id, family_id = excluded.family_id,
              audience = excluded.audience, shared_at = now(), withdrawn_at = null`, [kind, sourceId, accountId, familyId, audience]);
  }

  /** The author's own share of a source, for its page («منشورة في خط الزمن»). */
  async mine(accountId: string, kind: SourceKind, sourceIds: string[]): Promise<Map<string, { id: string; audience: ShareAudience }>> {
    if (!sourceIds.length) return new Map();
    const r = await this.pool.query<{ id: string; source_id: string; audience: ShareAudience }>(
      `select id, source_id, audience from timeline_share where source_kind = $1 and source_id = any($2::uuid[]) and author_account_id = $3 and withdrawn_at is null`, [kind, sourceIds, accountId]);
    return new Map(r.rows.map(x => [x.source_id, { id: x.id, audience: x.audience }]));
  }

  private async own(accountId: string, id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    const s = (await this.pool.query<{ author_account_id: string; withdrawn_at: Date | null }>('select author_account_id, withdrawn_at from timeline_share where id = $1', [id])).rows[0];
    if (!s || s.withdrawn_at) throw new NotFoundException({ error: 'not_found' });
    if (s.author_account_id !== accountId) throw new ForbiddenException({ error: 'author_only' });
  }
  async setAudience(accountId: string, id: string, audience: unknown) {
    await this.own(accountId, id);
    const a = shareAudience(audience);
    if (!a) throw new BadRequestException({ error: 'audience_invalid' });
    await this.pool.query('update timeline_share set audience = $2 where id = $1', [id, a]);
    return { id, audience: a };
  }
  async withdraw(accountId: string, id: string) {
    await this.own(accountId, id);
    await this.pool.query('update timeline_share set withdrawn_at = now() where id = $1', [id]);
    return { withdrawn: true };
  }

  /** The cards this viewer may see, newest first, before a time (the same cursor as the feed). */
  async cards(accountId: string, before: unknown, onlyId: string | null = null): Promise<ShareCard[]> {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new NotFoundException({ error: 'no_person' });
    const kin = (await this.kinship.engineFor(p.personId))!;
    const familyIds = await this.access.activeLineageFamilyIds(p.personId);
    const familySet = new Set(familyIds);
    const cursor = typeof before === 'string' && !Number.isNaN(Date.parse(before)) ? new Date(before) : new Date(Date.now() + 60_000);
    const r = await this.pool.query<{
      id: string; source_kind: SourceKind; source_id: string; author_account_id: string; family_id: string | null; audience: ShareAudience; shared_at: Date;
      author_person: string; author_name: string;
      m_body: string | null; m_state: string | null; m_person: string | null; m_name: string | null; m_gender: 'm' | 'f' | null;
      g_body: string | null; g_hidden: boolean | null; g_kind: string | null; g_name: string | null;
      e_title: string | null; e_body: string | null; e_group: string | null; e_removed: boolean | null; e_year: number | null; e_cal: string | null; e_approx: boolean | null; e_gname: string | null; ga_title: string | null; ga_state: string | null; ga_kind: string | null; ga_attended: number | null;
    }>(
      `select s.id, s.source_kind, s.source_id, s.author_account_id, s.family_id, s.audience, s.shared_at, ap.id as author_person, apn.given as author_name,
              m.body as m_body, m.state as m_state, m.person_id as m_person, mpn.given as m_name, mp.gender as m_gender,
              rv.body as g_body, rv.hidden_by is not null as g_hidden, g.kind as g_kind, g.name as g_name,
              fe.title as e_title, fe.body as e_body, fe.group_id as e_group, fe.removed_at is not null as e_removed, fe.year as e_year, fe.calendar as e_cal, fe.approx as e_approx, eg.name as e_gname,
              ga.title as ga_title, ga.state as ga_state, ga.kind as ga_kind, ga.attended as ga_attended
         from timeline_share s
         join person ap on ap.account_id = s.author_account_id join person_name apn on apn.person_id = ap.id
         left join memory_entry m on s.source_kind = 'memory' and m.id = s.source_id
         left join person mp on mp.id = m.person_id left join person_name mpn on mpn.person_id = m.person_id
         left join kin_group g on s.source_kind = 'group_about' and g.id = s.source_id
         left join knowledge_page k on k.group_id = g.id left join revision rv on rv.id = k.current_revision_id
         left join family_event fe on s.source_kind = 'family_event' and fe.id = s.source_id left join kin_group eg on eg.id = fe.group_id
         left join gathering ga on s.source_kind = 'gathering' and ga.id = s.source_id
        where s.withdrawn_at is null and s.shared_at < $1 and ($3::uuid is null or s.id = $3)
          and (s.author_account_id = $2 or s.family_id = any($4::uuid[]) or (s.audience = 'close' and ap.id = any($5::uuid[]))
               or (s.family_id is null and ${SAME_LINEAGE_FAMILY_SQL('ap.id', '$6::uuid')}))
          and not exists (select 1 from block b where (b.blocker_account_id = $2 and b.blocked_account_id = s.author_account_id) or (b.blocked_account_id = $2 and b.blocker_account_id = s.author_account_id))
        order by s.shared_at desc limit 200`, [cursor, accountId, onlyId, familyIds, kinNodes(kin, p.personId), p.personId]);
    const hidden = await hiddenFrom(this.pool, kin, p.personId, r.rows.map(x => x.m_person).filter((x): x is string => !!x)); // D-101
    const out: ShareCard[] = [];
    for (const x of r.rows) {
      if (out.length >= PAGE) break;
      const mine = x.author_account_id === accountId;
      // The share's audience + family boundary…
      if (!mine) {
        if (x.audience === 'verified') {
          const sameFam = x.family_id ? familySet.has(x.family_id) : (await this.access.activeLineageFamilyIds(x.author_person)).some(f => familySet.has(f));
          if (!sameFam || !kin.connected(p.personId, x.author_person)) continue;
        } else {
          const sameFam = x.family_id ? familySet.has(x.family_id) : false;
          if (!sameFam && !(await this.access.inScope(p.personId, x.author_person))) continue;
          if (!kin.close(x.author_person, p.personId)) continue;
        }
      }
      // …and who may see the source.
      let title: string, body: string, href: string;
      if (x.source_kind === 'memory') {
        if (!x.m_person || x.m_state !== 'published' || !kin.connected(p.personId, x.m_person) || hidden.has(x.m_person)) continue;
        title = `ذكرى عن ${x.m_name}، ${x.m_gender === 'f' ? 'رحمها' : 'رحمه'} الله`; body = x.m_body!; href = `/wafa/${x.m_person}`;
      } else if (x.source_kind === 'gathering') {
        // #30: a gathering that took place, shared by its organiser: the title and how many came; no place, no names.
        if (!x.ga_title || x.ga_state !== 'done') continue;
        title = `أُقيم لقاء: ${x.ga_title}`; body = x.ga_attended ? `اجتمع ${toArabicDigits(x.ga_attended)} من الأقارب.` : 'اجتمع الأقارب، والحمد لله.'; href = '/gatherings';
      } else if (x.source_kind === 'family_event') {
        // D-118 §5: an event of the family's history, shared by its author; gone if removed.
        if (!x.e_title || x.e_removed || !(await this.groupVisible(x.e_group!, p.personId))) continue;
        title = `من تاريخ عائلة ${x.e_gname}: ${x.e_title}`;
        body = `${x.e_approx ? 'نحو ' : ''}سنة ${x.e_year} ${x.e_cal === 'greg' ? 'م' : 'هـ'}${x.e_body ? ` · ${x.e_body}` : ''}`; href = `/family/${x.e_group}#event-${x.source_id}`;
      } else {
        if (!x.g_body || x.g_hidden || !(await this.groupVisible(x.source_id, p.personId))) continue;
        title = `نبذة ${x.g_kind === 'tribe' ? '' : x.g_kind === 'fakhdh' ? 'فخذ ' : 'عائلة '}${x.g_name}`; body = x.g_body; href = `/family/${x.source_id}`;
      }
      out.push({
        id: x.id, sourceKind: x.source_kind, href, title, body: body.length > 600 ? `${body.slice(0, 600)}…` : body,
        author: { name: x.author_name, title: x.author_person === p.personId ? 'أنت' : kin.title(p.personId, x.author_person) },
        audience: x.audience, createdAt: x.shared_at.toISOString(), mine, likes: 0, liked: false, comments: 0,
      });
    }
    // Owner's note 16: «أعجبني» and comments on every card.
    if (out.length) {
      const st = new Map((await this.pool.query<{ id: string; likes: number; liked: boolean; comments: number }>(
        `select s.id, (select count(*)::int from timeline_reaction r where r.share_id = s.id) as likes,
                exists (select 1 from timeline_reaction r where r.share_id = s.id and r.account_id = $2) as liked,
                (select count(*)::int from timeline_comment c where c.share_id = s.id and c.state = 'published') as comments
           from timeline_share s where s.id = any($1::uuid[])`, [out.map(x => x.id), accountId])).rows.map(r => [r.id, r]));
      for (const c of out) { const x = st.get(c.id); if (x) { c.likes = x.likes; c.liked = x.liked; c.comments = x.comments; } }
    }
    return out;
  }

  private async visibleCard(accountId: string, id: string): Promise<ShareCard> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException({ error: 'not_found' });
    const c = (await this.cards(accountId, undefined, id))[0];
    if (!c) throw new NotFoundException({ error: 'not_found' });
    return c;
  }
  async like(accountId: string, id: string, on: unknown) {
    await this.visibleCard(accountId, id);
    if (on === false) await this.pool.query('delete from timeline_reaction where share_id = $1 and account_id = $2', [id, accountId]);
    else await this.pool.query('insert into timeline_reaction (share_id, account_id) values ($1, $2) on conflict do nothing', [id, accountId]);
    return { on: on !== false };
  }
  async comments(accountId: string, id: string) {
    const card = await this.visibleCard(accountId, id);
    const p = (await personOfAccount(this.pool, accountId))!;
    const kin = (await this.kinship.engineFor(p.personId))!;
    const r = await this.pool.query<{ id: string; body: string; created_at: Date; author_account_id: string; person: string | null; given: string | null }>(
      `select c.id, c.body, c.created_at, c.author_account_id, ap.id as person, pn.given from timeline_comment c
         left join person ap on ap.account_id = c.author_account_id left join person_name pn on pn.person_id = ap.id
        where c.share_id = $1 and c.state = 'published'
          and not exists (select 1 from block b where (b.blocker_account_id = $2 and b.blocked_account_id = c.author_account_id) or (b.blocked_account_id = $2 and b.blocker_account_id = c.author_account_id))
        order by c.created_at limit 200`, [card.id, accountId]);
    return r.rows.map(x => ({ id: x.id, body: x.body, createdAt: x.created_at.toISOString(), mine: x.author_account_id === accountId,
      author: { name: x.given ?? '', title: x.person === p.personId ? 'أنت' : x.person ? kin.title(p.personId, x.person) : null } }));
  }
  async comment(accountId: string, id: string, bodyIn: unknown) {
    await this.visibleCard(accountId, id);
    const body = typeof bodyIn === 'string' ? bodyIn.replace(/\s+/g, ' ').trim() : '';
    if (!body || body.length > 500) throw new BadRequestException({ error: 'body_invalid' });
    await this.pool.query('insert into timeline_comment (share_id, author_account_id, body) values ($1, $2, $3)', [id, accountId, body]);
    return this.comments(accountId, id);
  }
  async removeComment(accountId: string, commentId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(commentId)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(`update timeline_comment set state = 'removed' where id = $1 and author_account_id = $2 and state = 'published'`, [commentId, accountId]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
    return { removed: true };
  }

  /** Same rule as the family page: viewer holds active lineage membership in this group or under it. */
  private async groupVisible(groupId: string, personId: string): Promise<boolean> {
    return this.access.inLineageGroup(personId, groupId);
  }
}

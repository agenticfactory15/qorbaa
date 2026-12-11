import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AccessService, kinNodes } from '../access/access.service';
import { inScopeIds } from '../access/scope-check';
import { GovernanceService } from '../governance/governance.service';
import { hiddenFrom } from '../policy/presence';
import { track } from '../analytics/analytics';
import type { Pool } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from '../persons/persons';
import { limitedRelatives } from '../persons/limited-relatives';
import { allowed, PolicyService, type Audience } from '../policy/policy.service';

// Family news feed (FR-030–034, FR-097, D-074). Text posts, news about a relative, and occasions (a dated, located post
// with no invitations or RSVP). Every read goes through the policy (NFR-020): a post is visible to the viewer only if its
// audience allows it and no block stands between them. News about a person waits for consent (FR-031).

export type PostKind = 'text' | 'news' | 'occasion';
export type Subtype = 'graduation' | 'birth' | 'marriage' | 'job' | 'illness' | 'recovery' | 'death' | 'other';
const SUBTYPES: Subtype[] = ['graduation', 'birth', 'marriage', 'job', 'illness', 'recovery', 'death', 'other'];
const POST_AUDIENCES: Audience[] = ['verified', 'close', 'mahrams_women'];
const PAGE = 30;
const bad = (error: string) => new BadRequestException({ error });

/**
 * The viewer, his family's kinship engine and, for relatives in another family linked to him by a confirmed
 * cross-family link (a spouse who joined through her own family, her parents…), the engine that joins both families.
 * Owner's report (2026-11-24): «نشرت زوجتي ومع ذلك لم يظهر لدي في الخط الزمني». A linked relative's post reaches the
 * viewer only when he is in her restricted circle (D-047 close relatives across the link, blocks excluded) and her
 * post's audience admits him under the same policy rule as in one family.
 */
interface Viewer { personId: string; gender: 'm' | 'f'; accountId: string; kin: Kinship; linked: Map<string, Kinship> }
const kinOf = (v: Viewer, person: string) => v.linked.get(person) ?? v.kin;

export interface PostView {
  id: string; kind: PostKind; subtype: Subtype | null; body: string;
  /** canMessage: the server's answer to «may I write to the author?» (messaging audience, blocks); never true for my own post. */
  author: { personId: string; name: string; title: string | null; gender: 'm' | 'f'; canMessage: boolean };
  about: { personId: string; name: string; title: string | null } | null;
  occurs: { calendar: 'hijri_umq' | 'greg'; y: number; m: number | null; d: number | null } | null;
  place: string | null; audience: Audience; state: string; createdAt: string;
  likes: number; liked: boolean; saved: boolean; comments: number; mine: boolean;
}

interface Row {
  id: string; author_account_id: string; author_person_id: string; family_id: string | null; kind: PostKind; subtype: Subtype | null; body: string; about_person_id: string | null;
  occurs_calendar: 'hijri_umq' | 'greg' | null; occurs_y: number | null; occurs_m: number | null; occurs_d: number | null; place_text: string | null;
  audience: Audience; state: string; created_at: Date; published_at: Date | null; author_gender: 'm' | 'f'; about_account_id: string | null;
}

@Injectable()
export class FeedService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(GovernanceService) private readonly gov: GovernanceService, @Inject(AccessService) private readonly access: AccessService) {
    gov.register('feed.create', (a, x) => this.create(a, x[0] as Record<string, unknown>)); // #152: run again once approved
  }

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new NotFoundException({ error: 'no_person' });
    const kin = (await this.kinship.engineFor(p.personId))!;
    return { ...p, accountId, kin };
  }

  /** The viewer with his linked relatives in other families (reading posts only; posting stays in his family). */
  private async viewer(accountId: string): Promise<Viewer> {
    const me = await this.me(accountId);
    const { engines } = await limitedRelatives(this.pool, me.personId, accountId);
    return { ...me, linked: engines };
  }

  private async blockedWith(accountId: string): Promise<Set<string>> {
    const r = await this.pool.query<{ other: string }>(
      `select case when blocker_account_id = $1 then blocked_account_id else blocker_account_id end as other from block where blocker_account_id = $1 or blocked_account_id = $1`, [accountId]);
    return new Set(r.rows.map(x => x.other));
  }

  /** May this viewer see this post? Enforces C0.2 / FB-AC01 family boundary, close/mahram scope, blocks, and consent state. */
  private async canSeePost(me: Viewer, row: Row, blocked: Set<string>, viewerFamilies: Set<string>): Promise<boolean> {
    if (row.author_account_id === me.accountId) return row.state !== 'removed';
    if (row.state !== 'published') return false;
    if (row.about_account_id && blocked.has(row.about_account_id)) return false;
    if (blocked.has(row.author_account_id)) return false;
    if (row.audience === 'verified') {
      if (row.family_id) {
        if (!viewerFamilies.has(row.family_id)) return false;
      } else {
        const authorFams = await this.access.activeLineageFamilyIds(row.author_person_id);
        if (!authorFams.some(fid => viewerFamilies.has(fid))) return false;
      }
      return kinOf(me, row.author_person_id).connected(me.personId, row.author_person_id);
    }
    const kin = kinOf(me, row.author_person_id);
    const sameFamily = row.family_id ? viewerFamilies.has(row.family_id) : false;
    if (!sameFamily && !(await this.access.inScope(me.personId, row.author_person_id))) return false;
    return allowed(kin, me.personId, me.gender, {
      personId: row.author_person_id, accountId: row.author_account_id, gender: row.author_gender,
      audiences: { profile: 'verified', media: row.audience, messaging: 'verified', phone: 'verified', city: 'verified' },
    }, 'media', false);
  }

  private async views(rows: Row[], me: Viewer): Promise<PostView[]> {
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    const names = await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])',
      [[...new Set(rows.flatMap(r => [r.author_person_id, r.about_person_id].filter((x): x is string => !!x)))]]);
    const nm = new Map(names.rows.map(x => [x.person_id, x.given]));
    const stats = await this.pool.query<{ id: string; likes: number; liked: boolean; saved: boolean; comments: number }>(
      `select p.id,
              (select count(*)::int from reaction r where r.post_id = p.id) as likes,
              exists (select 1 from reaction r where r.post_id = p.id and r.account_id = $2) as liked,
              exists (select 1 from saved_post s where s.post_id = p.id and s.account_id = $2) as saved,
              (select count(*)::int from comment c where c.post_id = p.id and c.state = 'published'
                 and not exists (select 1 from block b where (b.blocker_account_id = $2 and b.blocked_account_id = c.author_account_id) or (b.blocked_account_id = $2 and b.blocker_account_id = c.author_account_id))) as comments
         from post p where p.id = any($1::uuid[])`, [ids, me.accountId]);
    const st = new Map(stats.rows.map(x => [x.id, x]));
    const title = (id: string) => (id === me.personId ? 'أنت' : kinOf(me, id).title(me.personId, id));
    // D-101: a woman this viewer may not see is not named as the subject of the news.
    const hidden = new Set<string>();
    for (const about of new Set(rows.map(r => r.about_person_id).filter((x): x is string => !!x))) {
      for (const x of await hiddenFrom(this.pool, kinOf(me, about), me.personId, [about])) hidden.add(x);
    }
    const writable = await this.policy.messageable(me.personId, rows.filter(r => r.author_account_id !== me.accountId).map(r => r.author_person_id));
    const shownAbout = (id: string) => kinOf(me, id).connected(me.personId, id) && !hidden.has(id);
    return rows.map(r => ({
      id: r.id, kind: r.kind, subtype: r.subtype, body: r.body,
      author: { personId: r.author_person_id, name: nm.get(r.author_person_id) ?? '', title: title(r.author_person_id), gender: r.author_gender, canMessage: writable.has(r.author_person_id) },
      about: r.about_person_id && shownAbout(r.about_person_id) ? { personId: r.about_person_id, name: nm.get(r.about_person_id) ?? '', title: title(r.about_person_id) } : null,
      occurs: r.occurs_calendar && r.occurs_y ? { calendar: r.occurs_calendar, y: r.occurs_y, m: r.occurs_m, d: r.occurs_d } : null,
      place: r.place_text, audience: r.audience, state: r.state, createdAt: (r.published_at ?? r.created_at).toISOString(),
      likes: st.get(r.id)?.likes ?? 0, liked: !!st.get(r.id)?.liked, saved: !!st.get(r.id)?.saved, comments: st.get(r.id)?.comments ?? 0,
      mine: r.author_account_id === me.accountId,
    }));
  }

  private readonly SELECT = `select p.*, ap.gender as author_gender, (select account_id from person ab where ab.id = p.about_person_id) as about_account_id from post p join person ap on ap.id = p.author_person_id`;

  /** Scope filters (FR-030): all, close relatives, my family, and «المحارم والنساء» offered to women only (D-060). */
  async scopes(accountId: string): Promise<string[]> {
    const me = await this.me(accountId);
    return me.gender === 'f' ? ['all', 'close', 'family', 'women'] : ['all', 'close', 'family'];
  }

  async feed(accountId: string, tab: unknown, before: unknown, scopeIn: unknown = 'all'): Promise<PostView[]> {
    const me = await this.viewer(accountId);
    const scope = scopeIn === 'close' || scopeIn === 'family' || (scopeIn === 'women' && me.gender === 'f') ? scopeIn : 'all';
    const myGroups = scope === 'family' ? new Set((await this.pool.query<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage' and status = 'active'`, [me.personId])).rows.map(r => r.group_id)) : null;
    const familyOf = new Map<string, boolean>();
    const inScope = async (author: string): Promise<boolean> => {
      if (scope === 'all' || author === me.personId) return true;
      const kin = kinOf(me, author);
      if (scope === 'close') return kin.close(me.personId, author);
      if (scope === 'women') { if (!kin.male(author)) return true; const m = kin.mahram(me.personId, author); return m === 'mahram' || m === 'spouse'; }
      if (!familyOf.has(author)) familyOf.set(author, (await this.pool.query<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage' and status = 'active'`, [author])).rows.some(r => myGroups!.has(r.group_id)));
      return familyOf.get(author)!;
    };
    const kinds: PostKind[] = tab === 'news' ? ['news'] : tab === 'occasion' ? ['occasion'] : tab === 'text' ? ['text'] : ['text', 'news', 'occasion'];
    const cursor = typeof before === 'string' && !Number.isNaN(Date.parse(before)) ? new Date(before) : new Date(Date.now() + 60_000);
    const viewerFamiliesList = await this.access.activeLineageFamilyIds(me.personId);
    const viewerFamilies = new Set(viewerFamiliesList);
    const reachableAuthors = [...new Set([...kinNodes(me.kin, me.personId), ...me.linked.keys()])];
    const blocked = await this.blockedWith(accountId);
    const out: Row[] = [];
    let until = cursor;
    // Read in pages and filter by policy until a page is full (posts the viewer may not see are skipped, never shown).
    for (let round = 0; round < 10 && out.length < PAGE; round++) {
      const r = await this.pool.query<Row>(
        `${this.SELECT} where (p.family_id = any($1::uuid[]) or p.author_person_id = any($5::uuid[]) or p.author_account_id = $4)
            and p.kind = any($2::text[]) and coalesce(p.published_at, p.created_at) < $3
            and (p.state = 'published' or (p.author_account_id = $4 and p.state <> 'removed'))
          order by coalesce(p.published_at, p.created_at) desc limit 100`, [viewerFamiliesList, kinds, until, accountId, reachableAuthors]);
      if (!r.rows.length) break;
      for (const row of r.rows) {
        if (out.length < PAGE && (await this.canSeePost(me, row, blocked, viewerFamilies)) && (await inScope(row.author_person_id))) {
          out.push(row);
        }
      }
      until = r.rows.at(-1)!.published_at ?? r.rows.at(-1)!.created_at;
      if (r.rows.length < 100) break;
    }
    return this.views(out, me);
  }

  async get(accountId: string, id: string): Promise<PostView & { commentList: { id: string; author: string; authorTitle: string | null; body: string; mine: boolean; createdAt: string }[] }> {
    const me = await this.viewer(accountId);
    const row = await this.row(id);
    const viewerFamilies = new Set(await this.access.activeLineageFamilyIds(me.personId));
    const blocked = await this.blockedWith(accountId);
    if (!row || !(await this.canSeePost(me, row, blocked, viewerFamilies))) throw new NotFoundException({ error: 'not_found' });
    const [view] = await this.views([row], me);
    const cs = await this.pool.query<{ id: string; author_account_id: string; body: string; created_at: Date; person_id: string; given: string }>(
      `select c.id, c.author_account_id, c.body, c.created_at, p.id as person_id, pn.given from comment c join person p on p.account_id = c.author_account_id
         join person_name pn on pn.person_id = p.id where c.post_id = $1 and c.state = 'published' order by c.created_at`, [id]);
    const nonBlocked = cs.rows.filter(c => !blocked.has(c.author_account_id) && (me.kin.has(c.person_id) || me.linked.has(c.person_id)));
    const localIds = nonBlocked.filter(c => me.kin.has(c.person_id)).map(c => c.person_id);
    const localScoped = await inScopeIds(this.pool, me.kin, me.personId, localIds);
    const localHidden = await hiddenFrom(this.pool, me.kin, me.personId, [...localScoped]);
    const linkedHidden = new Set<string>();
    for (const pid of new Set(nonBlocked.filter(c => !me.kin.has(c.person_id) && me.linked.has(c.person_id)).map(c => c.person_id))) {
      const k = me.linked.get(pid);
      if (k && (await hiddenFrom(this.pool, k, me.personId, [pid])).has(pid)) linkedHidden.add(pid);
    }
    const visibleComments = nonBlocked.filter(c => {
      if (c.person_id === me.personId) return true;
      if (me.kin.has(c.person_id)) return localScoped.has(c.person_id) && !localHidden.has(c.person_id);
      return me.linked.has(c.person_id) && !linkedHidden.has(c.person_id);
    });
    return {
      ...view!,
      // Across linked families and merged components, comments only surface for visible in-scope relatives (D-101, U-5).
      commentList: visibleComments.map(c => ({
        id: c.id, author: c.given, authorTitle: c.person_id === me.personId ? 'أنت' : kinOf(me, c.person_id).title(me.personId, c.person_id), body: c.body, mine: c.author_account_id === accountId, createdAt: c.created_at.toISOString(),
      })),
    };
  }

  private async row(id: string): Promise<Row | null> {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    return (await this.pool.query<Row>(`${this.SELECT} where p.id = $1`, [id])).rows[0] ?? null;
  }

  /** Accounts that may give consent for news about a person (FR-031). Empty means no consent is needed. */
  private async consenters(me: { personId: string; accountId: string; kin: Kinship }, about: string, subtype: Subtype | null): Promise<string[]> {
    if (about === me.personId && subtype !== 'death') return [];
    const p = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [about])).rows[0];
    if (p?.account_id && subtype !== 'death') return [p.account_id];
    // Unregistered person, or illness/death: a close verified relative of that person (not the author) confirms.
    const candidates = kinNodes(me.kin, me.personId).filter(id => id !== about && me.kin.close(about, id));
    if (!candidates.length) return [];
    const r = await this.pool.query<{ id: string; account_id: string }>(
      `select p.id, p.account_id from person p join account a on a.id = p.account_id and a.status = 'active'
        where p.id = any($1::uuid[]) and p.account_id <> $2 and p.removed_at is null`, [candidates, me.accountId]);
    return r.rows.map(x => x.account_id).slice(0, 10);
  }

  async create(accountId: string, b: Record<string, unknown>): Promise<PostView> {
    const me = await this.me(accountId);
    const kind = b.kind as PostKind;
    if (!['text', 'news', 'occasion'].includes(kind)) throw bad('kind_invalid');
    const body = typeof b.body === 'string' ? b.body.trim() : '';
    if (body.length < 2 || body.length > 2000) throw bad('body_invalid');
    const subtype = kind === 'news' ? (SUBTYPES.includes(b.subtype as Subtype) ? (b.subtype as Subtype) : null) : null;
    if (kind === 'news' && !subtype) throw bad('subtype_invalid');
    const about = kind === 'news' && typeof b.aboutPersonId === 'string' ? b.aboutPersonId : null;
    if (kind === 'news' && !about) throw bad('about_required');
    if (about && (!/^[0-9a-f-]{36}$/.test(about) || !me.kin.connected(me.personId, about))) throw bad('about_invalid');
    let occurs: { calendar: 'hijri_umq' | 'greg'; y: number; m: number | null; d: number | null } | null = null;
    if (kind === 'occasion') {
      const o = b.occurs as { calendar?: unknown; y?: unknown; m?: unknown; d?: unknown } | undefined;
      const y = Number(o?.y), m = o?.m == null ? null : Number(o.m), d = o?.d == null ? null : Number(o.d);
      if ((o?.calendar !== 'hijri_umq' && o?.calendar !== 'greg') || !Number.isInteger(y) || y < 1300 || y > 2200 || (m !== null && !(m >= 1 && m <= 12)) || (d !== null && !(d >= 1 && d <= 31))) throw bad('date_invalid');
      occurs = { calendar: o.calendar, y, m, d };
    }
    const place = typeof b.place === 'string' && b.place.trim() ? b.place.trim().slice(0, 120) : null;
    if (kind === 'occasion' && !place) throw bad('place_required');
    const settings = (await this.policy.subject(me.personId))!;
    let audience = (b.audience ?? settings.audiences.media) as Audience;
    if (audience === 'self') audience = 'close';
    if (!POST_AUDIENCES.includes(audience) || (audience === 'mahrams_women' && me.gender !== 'f')) throw bad('audience_invalid');
    const consent = about ? await this.consenters(me, about, subtype) : [];
    const needs = !!about && (consent.length > 0 || about !== me.personId || subtype === 'death');
    if (needs && consent.length === 0) throw new ConflictException({ error: 'no_consenter' }); // never a post waiting for nobody
    // #152 D-219: in «متوازنة» and «محافظة» a post waits for the moderator and is published only when approved.
    const gated = await this.gov.gateContent(accountId, 'feed.create', [b], {}, { action: 'post', kind, excerpt: body.slice(0, 120) });
    if (gated) return gated as never;
    const familyId = await this.access.activeLineageFamilyId(me.personId);
    const id = await tx(this.pool, async c => {
      const r = await c.query<{ id: string }>(
        `insert into post (author_account_id, author_person_id, family_id, kind, subtype, body, about_person_id, occurs_calendar, occurs_y, occurs_m, occurs_d, place_text, audience, state, published_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
        [accountId, me.personId, familyId, kind, subtype, body, about, occurs?.calendar ?? null, occurs?.y ?? null, occurs?.m ?? null, occurs?.d ?? null, place, audience,
          needs ? 'pending_subject_consent' : 'published', needs ? null : new Date()]);
      const pid = r.rows[0]!.id;
      for (const a of consent) {
        await c.query('insert into post_consent (post_id, account_id) values ($1, $2)', [pid, a]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'post_consent', $2, $3) on conflict do nothing`, [a, `post:${pid}`, `consent:${pid}`]);
      }
      return pid;
    });
    track(accountId, 'post_published', { kind });
    return (await this.views([(await this.row(id))!], { ...me, linked: new Map() }))[0]!;
  }

  /** Posts waiting for this member's consent: he sees the text to decide. */
  async consentsFor(accountId: string): Promise<PostView[]> {
    const me = await this.me(accountId);
    const r = await this.pool.query<Row>(
      `${this.SELECT} join post_consent pc on pc.post_id = p.id and pc.account_id = $1 and pc.answer is null where p.state = 'pending_subject_consent' order by p.created_at`, [accountId]);
    return this.views(r.rows, { ...me, linked: new Map() });
  }

  async consent(accountId: string, id: string, answer: unknown): Promise<{ state: string }> {
    if (answer !== 'yes' && answer !== 'no') throw bad('answer_invalid');
    return tx(this.pool, async c => {
      const pc = await c.query('select 1 from post_consent where post_id = $1 and account_id = $2', [id, accountId]);
      if (!pc.rowCount) throw new ForbiddenException({ error: 'not_asked' });
      const p = (await c.query<{ state: string; author_account_id: string }>('select state, author_account_id from post where id = $1 for update', [id])).rows[0]!;
      if (p.state !== 'pending_subject_consent') return { state: p.state };
      await c.query('update post_consent set answer = $3, answered_at = now() where post_id = $1 and account_id = $2', [id, accountId, answer]);
      if (answer === 'no') {
        await c.query(`update post set state = 'removed' where id = $1`, [id]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'post_declined', $2, $3) on conflict do nothing`, [p.author_account_id, `post:${id}`, `declined:${id}`]);
        return { state: 'removed' };
      }
      await c.query(`update post set state = 'published', published_at = now() where id = $1`, [id]);
      return { state: 'published' };
    });
  }

  async comment(accountId: string, id: string, bodyIn: unknown): Promise<{ id: string }> {
    const body = typeof bodyIn === 'string' ? bodyIn.trim() : '';
    if (!body || body.length > 500) throw bad('body_invalid');
    const me = await this.viewer(accountId);
    const row = await this.row(id);
    const viewerFamilies = new Set(await this.access.activeLineageFamilyIds(me.personId));
    if (!row || row.state !== 'published' || !(await this.canSeePost(me, row, await this.blockedWith(accountId), viewerFamilies))) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query<{ id: string }>('insert into comment (post_id, author_account_id, body) values ($1, $2, $3) returning id', [id, accountId, body]);
    if (row.author_account_id !== accountId) {
      // Few by design: at most one comment notice per post per day for its author (D-025, FR-035).
      await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'comment', $2, $3) on conflict do nothing`,
        [row.author_account_id, `post:${id}`, `comment:${id}:${new Date().toISOString().slice(0, 10)}`]);
    }
    return { id: r.rows[0]!.id };
  }

  async deleteComment(accountId: string, commentId: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(commentId)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(`update comment set state = 'removed' where id = $1 and author_account_id = $2 and state = 'published'`, [commentId, accountId]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
  }

  async toggle(accountId: string, id: string, what: 'like' | 'save', on: boolean): Promise<{ on: boolean }> {
    const me = await this.viewer(accountId);
    const row = await this.row(id);
    const viewerFamilies = new Set(await this.access.activeLineageFamilyIds(me.personId));
    if (!row || row.state !== 'published' || !(await this.canSeePost(me, row, await this.blockedWith(accountId), viewerFamilies))) throw new NotFoundException({ error: 'not_found' });
    const table = what === 'like' ? 'reaction' : 'saved_post';
    if (on) await this.pool.query(`insert into ${table} (post_id, account_id) values ($1, $2) on conflict do nothing`, [id, accountId]);
    else await this.pool.query(`delete from ${table} where post_id = $1 and account_id = $2`, [id, accountId]);
    return { on };
  }

  async remove(accountId: string, id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(`update post set state = 'removed' where id = $1 and author_account_id = $2 and state <> 'removed'`, [id, accountId]);
    if (!r.rowCount) throw new ConflictException({ error: 'not_yours' });
  }

  async reach(accountId: string): Promise<Record<Audience, number>> {
    const me = await this.me(accountId);
    return this.policy.reach(me.personId);
  }
}

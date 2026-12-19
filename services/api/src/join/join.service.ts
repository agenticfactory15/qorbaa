import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import type { Kinship } from '@qurba/kinship';
import { normalizeName, sameName, suggestFamilySlug, validFamilySlug } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { RateLimiter, type Limit } from '../identity/rate-limit';
import { SessionsService } from '../identity/sessions.service';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { KinshipService } from '../kinship/kinship.service';
import { refreshComponents } from '../kinship/graph';
import { addRelation, changeSet, cleanName, createPerson, lineageGroup, personOfAccount } from '../persons/persons';
import { announceJoin } from '../persons/cross-family-join';
import { appOrigin } from '../identity/mail';
import { publishedHost } from '../family-apps/host';
import { familyPreviewTitle, GENERAL_PREVIEW, type LinkPreview } from './link-preview';
import { createFamilyGroup, familyInviteUrl, familySlugAvailable, readFamilySlug, reserveFamilySlug } from './family';
import { inviteGuide, prompts, questionRelatives, type JoinChallenge, type Question } from './relatives';
import { GovernanceService } from '../governance/governance.service';
import { InvitesService } from '../invites/invites.service';
import { iconPath, iconVersionSql } from '../family-apps/icon-version';
import { askWave, claimPolicy, PENDING_LABEL, seesClaimant, WAVE_DAYS, type ClaimPolicy, type WavePlan } from './claims';
import { hiddenFrom, PRESENCE_DEFAULT_WOMEN, type Presence } from '../policy/presence';
import { log } from '../observability/log';

// Public invitation and «هذا أنا» (FR-006, FR-008). New claims use family questions.
// Existing cases can still be answered from the inbox.

// Owner report 2026-12-19 («محاولات كثيرة» on joining): looking up public family and tribe names (no members) shared the
// 20-an-hour guess limit with the name match, and the tribe box looks up on each typing pause, so one join used it up, and
// everyone on the same home network shared it. Lookups now have their own wide limit; the name match keeps its own.
const MATCH_LIMIT: Limit = { bucket: 'join:match:ip', max: 40, windowMinutes: 60 };
const LOOKUP_LIMIT: Limit = { bucket: 'join:lookup:ip', max: 200, windowMinutes: 60 };
const START_TREE_LIMIT: Limit = { bucket: 'join:claim:ip', max: 5, windowMinutes: 24 * 60 };
const ANSWER_LIMIT: Limit = { bucket: 'join:answer:person', max: 12, windowMinutes: 24 * 60 };
const ANSWER_IP_LIMIT: Limit = { bucket: 'join:answer:ip', max: 30, windowMinutes: 24 * 60 };
const ATTEMPTS_PER_QUESTION = 2;
const MAX_QUESTIONS = 3;
/** D-296: the relation kind of each question; a public claim's questions are all of different kinds. */
const QUESTION_KIND: Record<Question, string> = {
  mother: 'parent', grandmother: 'grandparent', brother: 'sibling', sister: 'sibling', uncle: 'paternal', aunt: 'paternal',
  maternalUncle: 'maternal', maternalAunt: 'maternal', son: 'child', daughter: 'child',
};
/** D-296: correct answers needed: two for a public claim (link or search), one for a child's claim (relatives confirm it). */
const requiredAnswers = (asChild: boolean) => (asChild ? 1 : 2);
const bad = (error: string) => new BadRequestException({ error });

export interface ClaimName { given: string; father: string; grandfather?: string; family?: string; ancestors?: string[] }
/** The 4th, 5th… names (above the grandfather) a visitor may be asked for, one at a time (owner's rule, D-094). */
export const MAX_ANCESTORS = 8;
export interface InviteContext { via: 'family_link' | 'personal_invite'; inviterRelation: string | null }
export interface JoinStatus {
  state: 'none' | 'open' | 'verified' | 'paused' | 'expired' | 'rejected' | 'pending_confirm' | 'disputed' | 'expired_unlinked';
  name: string | null; yes: number; required: number; asked: boolean; canRetry: boolean; hasPerson: boolean;
  /** WP3 (GAP-R2): the wave and when it ends, while a new lineage claim waits; the label «علاقتك بالعائلة تحت التأكيد». */
  wave?: 1 | 2; waveExpiresAt?: string; label?: string; inviteContext?: InviteContext;
}
const PENDING_STATES = ['pending_confirm', 'disputed', 'expired_unlinked'];
const FAMILY_LINK_RELATION = 'أحد أفراد العائلة';
const HIDDEN_NAME = 'كريمة';
const DEFAULT_POLICY: ClaimPolicy = { required: 1, moderatorsOnly: false, mode: 'flexible' };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type FamilyResult = { name: string; tribe: string | null; trees: number; suggested?: true };
interface InviteFamily {
  id: string;
  name: string;
  invite_slug: string | null;
  invite_created_by: string | null;
  invite_about_revision_id: string | null;
}
interface FamilyInviteOverview {
  tribe: string | null;
  about: string | null;
  stats: { total: number; men: number; women: number; alive: number; deceased: number; registered: number };
}
const inviteColumns = 'g.id, g.name, g.invite_slug, g.invite_created_by, g.invite_about_revision_id';

interface ClaimBody { token?: unknown; family?: unknown; familyRef?: unknown; tribe?: unknown; exactTribe?: unknown; name?: unknown; gender?: unknown; ownFamily?: unknown }
interface MatchScope { token?: string; family?: string; familyRef?: string; tribe?: string; exactTribe?: boolean }
type ClaimedName = ClaimName & { gender?: 'm' | 'f'; returningAccount?: string; returningViaSearch?: boolean; ownFamily?: boolean; inviteContext?: InviteContext };
interface ChallengeRow {
  target_person_id: string;
  subject_account_id: string | null;
  claimed_name: ClaimedName;
  questions: Question[];
  attempts: number;
  /** D-296: correct answers so far. */
  passed: number;
}

function questionView(token: string, questions: Question[], attempts: number, passed: number): JoinChallenge {
  const index = Math.floor(attempts / ATTEMPTS_PER_QUESTION);
  return { state: 'question', token, attempt: attempts, question: index + 1, total: questions.length, passed, prompt: prompts[questions[index]!] };
}

function readName(n: unknown): ClaimName {
  const c = cleanName(n as Record<string, unknown>);
  // Owner's study (D-295, item 4): when only the family name is wrong («الوادي2»), say so, not «اكتب اسمك واسم أبيك».
  if (!c && cleanName({ ...(n as Record<string, unknown>), family: undefined })) throw bad('family_name_invalid');
  if (!c || !c.father) throw bad('name_invalid');
  const raw = (n as { ancestors?: unknown })?.ancestors;
  const ancestors: string[] = [];
  if (Array.isArray(raw)) {
    if (raw.length > MAX_ANCESTORS) throw bad('name_invalid');
    for (const a of raw) {
      const x = typeof a === 'string' ? cleanName({ given: a })?.given ?? null : null;
      if (!x) break; // names are asked in order; an empty one ends the list
      ancestors.push(x);
    }
  }
  if (ancestors.length && !c.grandfather) throw bad('name_invalid');
  return { given: c.given, father: c.father, grandfather: c.grandfather || undefined, family: c.family || undefined, ancestors: ancestors.length ? ancestors : undefined };
}
const nasabOf = (n: ClaimName & { gender?: string }) => { const [g, ...up] = [n.given, n.father, n.grandfather, ...(n.ancestors ?? [])].filter(Boolean); return g + (up.length ? (n.gender === 'f' ? ' بنت ' : ' بن ') + up.join(' بن ') : ''); };

@Injectable()
export class JoinService {
  private readonly logger = new Logger(JoinService.name);
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(GovernanceService) private readonly governance: GovernanceService,
    @Inject(InvitesService) private readonly invites: InvitesService,
  ) {}

  private async inviteFamily(c: Pool | PoolClient, accountId: string, adminGroup?: string) {
    if (adminGroup !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(adminGroup)) throw new NotFoundException({ error: 'family_share_unavailable' });
    const { rows } = adminGroup
      ? await c.query<InviteFamily>(`select ${inviteColumns} from kin_group g where g.id = $1 and g.kind = 'family' and g.merged_into is null and g.archived_at is null`, [adminGroup])
      : await c.query<InviteFamily>(
      `select distinct ${inviteColumns} from person p join membership m on m.person_id = p.id
         join kin_group g on g.id = m.group_id
        where p.account_id = $1 and p.removed_at is null and m.basis = 'lineage' and m.status = 'active'
          and g.kind = 'family' and g.merged_into is null and g.archived_at is null limit 2`, [accountId]);
    if (rows.length !== 1) throw new ForbiddenException({ error: 'family_share_unavailable' });
    return rows[0]!;
  }

  private async familyMessage(c: Pool | PoolClient, family: InviteFamily, slug: string) {
    const linkUrl = new URL(familyInviteUrl(slug));
    let appName: string | null = null;
    let appIcon: string | null = null;
    if (process.env.FAMILY_APPS_ENABLED === '1') {
      const { rows: [app] } = await c.query<{ id: string; subdomain_label: string; app_name: string | null; icon_v: string }>(
        `update family_app set first_exposed_at = coalesce(first_exposed_at, now())
          where kin_group_id = $1 and status = 'published' and entitlement_state in ('trial','active','grace')
          returning id, subdomain_label, branding->>'name' as app_name, ${iconVersionSql('family_app')} as icon_v`, [family.id]);
      // D-292: a family with a published app is invited by the app's own address, nothing after it.
      if (app) { linkUrl.hostname = `${app.subdomain_label}.${linkUrl.hostname}`; linkUrl.pathname = '/'; appName = app.app_name?.trim().slice(0, 60) || null; appIcon = iconPath(app.id, '192.png', app.icon_v); } // same-origin path: the page's CSP allows only its own images
    }
    const link = linkUrl.toString();
    // #260 REC-06: a name already written as «عائلة …» is not prefixed twice.
    const name = family.name.replace(/^(عائلة|العائلة)\s+/, '');
    // D-290: the same preview a link crawler gets for this link (see linkPreview), so the share screen shows it truthfully.
    // Owner report 2026-12-13: the share screen shows the family app's icon, as WhatsApp does (GET /api/og/app).
    const preview = { title: appName ?? familyPreviewTitle(family.name), description: 'انضم إلى شجرة عائلتك ومجتمعها', ...(appIcon ? { image: appIcon } : {}) };
    return { slug, link, preview, text: `ندعوك للانضمام إلى عائلة ${name} في قُربى. افتح الرابط وابحث عن اسمك في الشجرة: ${link}` };
  }

  async familyInvite(accountId: string, adminGroup?: string) {
    const family = await this.inviteFamily(this.pool, accountId, adminGroup);
    const canEdit = !!adminGroup || !family.invite_slug || family.invite_created_by === accountId;
    const about = canEdit ? (await this.pool.query<{ id: string; body: string }>(
      `select r.id, r.body from knowledge_page k join revision r on r.id = k.current_revision_id
        where k.group_id = $1 and r.hidden_by is null and btrim(r.body) <> ''`, [family.id])).rows[0] ?? null : null;
    // D-291: the link's creator, the family moderator or an admin may revoke the current link.
    const canRevoke = !!family.invite_slug && (canEdit || !!(await this.pool.query(
      "select 1 from role_assignment where account_id = $1 and role = 'family_moderator' and scope_type = 'group' and scope_id = $2 and ends is null and starts <= now()", [accountId, family.id])).rowCount);
    return { suggestedSlug: suggestFamilySlug(family.name), invite: family.invite_slug ? await this.familyMessage(this.pool, family, family.invite_slug) : null,
      canEdit, canRevoke, about, publishedAbout: family.invite_about_revision_id !== null,
      aboutUpToDate: !!about && about.id === family.invite_about_revision_id };
  }

  /** D-291: revoke every name of the family link and issue a new one. The link's creator, the family moderator, or an admin. */
  async revokeFamilyInvite(accountId: string, adminGroup?: string) {
    return tx(this.pool, async c => {
      const family = await this.inviteFamily(c, accountId, adminGroup);
      const { rows: [current] } = await c.query<{ invite_slug: string | null; invite_created_by: string | null }>(
        'select invite_slug, invite_created_by from kin_group where id = $1 for update', [family.id]);
      if (!current?.invite_slug) throw new ConflictException({ error: 'family_link_missing' });
      const moderator = !adminGroup && current.invite_created_by !== accountId && (await c.query(
        "select 1 from role_assignment where account_id = $1 and role = 'family_moderator' and scope_type = 'group' and scope_id = $2 and ends is null and starts <= now()", [accountId, family.id])).rowCount;
      if (!adminGroup && current.invite_created_by !== accountId && !moderator) throw new ForbiddenException({ error: 'family_link_edit_forbidden' });
      await c.query('update family_invite_name set revoked_at = now() where group_id = $1 and revoked_at is null', [family.id]);
      const stem = suggestFamilySlug(family.name).slice(0, 20).replace(/-+$/, '');
      let fresh: string | null = null;
      for (let attempt = 0; attempt < 5 && !fresh; attempt++) {
        const candidate = `${stem}-${randomBytes(3).toString('hex')}`;
        if (!validFamilySlug(candidate)) continue;
        const { rowCount } = await c.query('insert into family_invite_name(slug, group_id) values (lower($1), $2) on conflict (slug) do nothing', [candidate, family.id]);
        if (rowCount) fresh = candidate;
      }
      if (!fresh) throw new ConflictException({ error: 'family_slug_taken' });
      await c.query('update kin_group set invite_slug = $2, invite_created_by = $3 where id = $1', [family.id, fresh, accountId]);
      await c.query("insert into audit_log(actor_account_id, action, object_ref) values ($1, 'family.invite_revoke', $2)", [accountId, `family:${family.id}`]);
      return this.familyMessage(c, { ...family, invite_slug: fresh, invite_created_by: accountId }, fresh);
    });
  }

  async familyInviteAvailability(accountId: string, value: unknown, adminGroup?: string) {
    const family = await this.inviteFamily(this.pool, accountId, adminGroup);
    return { available: await familySlugAvailable(this.pool, readFamilySlug(value), family.id) };
  }

  async newFamilyInviteAvailability(value: unknown) {
    return { available: await familySlugAvailable(this.pool, readFamilySlug(value)) };
  }

  async saveFamilyInvite(accountId: string, value: unknown, aboutRevision?: unknown, adminGroup?: string) {
    return tx(this.pool, async c => {
      const family = await this.inviteFamily(c, accountId, adminGroup);
      const slug = value === undefined && family.invite_slug ? family.invite_slug : readFamilySlug(value);
      const saved = await reserveFamilySlug(c, family.id, accountId, slug, !!adminGroup);
      if (aboutRevision !== undefined) {
        const { rows: [owner] } = await c.query<{ invite_created_by: string | null }>('select invite_created_by from kin_group where id = $1', [family.id]);
        if (!adminGroup && owner?.invite_created_by !== accountId) throw new ForbiddenException({ error: 'family_link_edit_forbidden' });
        if (aboutRevision !== null) {
          const choice = await c.query(
            `select 1 from knowledge_page k join revision r on r.id = k.current_revision_id
              where k.group_id = $1 and r.id::text = $2 and r.hidden_by is null and btrim(r.body) <> ''`, [family.id, typeof aboutRevision === 'string' ? aboutRevision : '']);
          if (!choice.rowCount) throw new ConflictException({ error: 'family_about_changed' });
        }
        await c.query('update kin_group set invite_about_revision_id = $2 where id = $1', [family.id, aboutRevision]);
        await c.query("insert into audit_log(actor_account_id, action, object_ref) values ($1, 'family.invite_about_set', $2)", [accountId, `family:${family.id}`]);
      }
      return this.familyMessage(c, family, saved);
    });
  }

  private async publicLink(token: string): Promise<{ group_id: string | null; component_id: string | null } | null> {
    if (token.startsWith('family:')) {
      const slug = token.slice('family:'.length);
      if (!validFamilySlug(slug)) return null;
      const { rows } = await this.pool.query<{ group_id: string }>(
        `with recursive groups(id, merged_into, archived_at) as (
           select g.id, g.merged_into, g.archived_at from family_invite_name n join kin_group g on g.id = n.group_id where n.slug = lower($1) and n.revoked_at is null
           union
           select g.id, g.merged_into, g.archived_at from groups p join kin_group g on g.id = p.merged_into
         ) select id as group_id from groups where merged_into is null and archived_at is null`, [slug]);
      return rows[0] ? { group_id: rows[0].group_id, component_id: null } : null;
    }
    if (!looksLikeToken(token)) return null;
    const r = await this.pool.query<{ group_id: string | null; component_id: string | null; expires_at: Date }>(
      `select i.group_id, i.component_id, i.expires_at from invite i left join kin_group g on g.id = i.group_id
        where i.token_hash = $1 and i.kind = 'public' and i.declined_at is null and g.archived_at is null
          and i.expires_at > now()
          and (i.group_id is not null or exists (select from person p where p.component_id = i.component_id and p.removed_at is null))`, [hashToken(token)]);
    return r.rows[0] ?? null;
  }

  /** D-290: the crawler preview of /f/:slug. `origin` is the request's verified origin (general or a family app host). */
  /** Owner decision 2026-12-13: the published app's own address is the invitation; its crawler preview names the app. */
  async appPreview(origin: string | null): Promise<LinkPreview> {
    const central = appOrigin();
    const app = await publishedHost(this.pool, origin);
    const base = app && origin ? origin : central;
    if (app) {
      const { rows: [row] } = await this.pool.query<{ name: string | null; icon_v: string }>(`select branding->>'name' as name, ${iconVersionSql('family_app')} as icon_v from family_app where id = $1`, [app.id]);
      const name = row?.name?.trim().slice(0, 60);
      if (row && name) return { title: name, description: 'انضم إلى شجرة عائلتك ومجتمعها', image: `${base}${iconPath(app.id, '512.png', row.icon_v)}`, url: base + '/' };
    }
    return { ...GENERAL_PREVIEW, image: `${base}/og-image.png`, url: base + '/' };
  }

  async linkPreview(slug: string, origin: string | null): Promise<LinkPreview> {
    const central = appOrigin();
    const generic = (base: string): LinkPreview => ({ ...GENERAL_PREVIEW, image: `${base}/og-image.png`, url: base + '/' });
    const link = validFamilySlug(slug) ? await this.publicLink(`family:${slug}`) : null;
    const app = await publishedHost(this.pool, origin);
    const base = app && origin ? origin : central;
    if (!link?.group_id) return generic(base);
    const url = `${base}/f/${encodeURIComponent(slug)}`;
    if (app && app.kin_group_id === link.group_id) {
      const { rows: [row] } = await this.pool.query<{ name: string | null; icon_v: string }>(`select branding->>'name' as name, ${iconVersionSql('family_app')} as icon_v from family_app where id = $1`, [app.id]);
      const name = row?.name?.trim().slice(0, 60);
      if (row && name) return { title: name, description: 'انضم إلى شجرة عائلتك ومجتمعها', image: `${base}${iconPath(app.id, '512.png', row.icon_v)}`, url };
    }
    if (app) return generic(base); // another family's link on this app's host never borrows its identity
    const { rows: [family] } = await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [link.group_id]);
    if (!family) return generic(base);
    return { title: familyPreviewTitle(family.name), description: 'انضم إلى شجرة عائلتك ومجتمعها', image: `${central}/og-image.png`, url };
  }

  /** What a public link shows before anything else: the family's name and size. Nothing personal. */
  async linkInfo(token: string): Promise<{ family: string | null; count: number; overview?: FamilyInviteOverview }> {
    const i = await this.publicLink(token);
    if (!i) throw new NotFoundException({ error: 'link_invalid' });
    const family = i.group_id ? (await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [i.group_id])).rows[0]?.name ?? null : null;
    if (token.startsWith('family:') && i.group_id) {
      const overview = await this.familyInviteOverview(i.group_id);
      return { family, count: overview.stats.total, overview };
    }
    return { family, count: await this.inviteCount(i.component_id, i.group_id) };
  }

  private async familyInviteOverview(group: string): Promise<FamilyInviteOverview> {
    const { rows: [details] } = await this.pool.query<{ tribe: string | null; about: string | null }>(
      `with recursive parents as (
         select id, name, kind, parent_group_id from kin_group where id = $1
         union select g.id, g.name, g.kind, g.parent_group_id from parents p join kin_group g on g.id = p.parent_group_id
          where p.kind <> 'tribe'
       ) select (select name from parents where kind = 'tribe' limit 1) as tribe, r.body as about
           from kin_group g left join revision r on r.id = g.invite_about_revision_id and r.hidden_by is null where g.id = $1`, [group]);
    const { rows: [stats] } = await this.pool.query<FamilyInviteOverview['stats']>(
      `select count(*)::int as total, count(*) filter (where p.gender = 'm')::int as men,
              count(*) filter (where p.gender = 'f')::int as women, count(*) filter (where p.life_status = 'alive')::int as alive,
              count(*) filter (where p.life_status = 'deceased')::int as deceased, count(*) filter (where p.account_id is not null)::int as registered
         from membership m join person p on p.id = m.person_id
        where m.group_id = $1 and m.status = 'active' and m.basis = 'lineage' and p.removed_at is null`, [group]);
    return { ...details!, stats: stats! };
  }

  private async inviteCount(component: string | null, group: string | null): Promise<number> {
    return (await this.pool.query<{ n: number }>(`
      select count(*)::int as n from person p where p.removed_at is null and
        (p.component_id = $1 or ($1::uuid is null and exists (
          select 1 from membership m where m.person_id = p.id and m.group_id = $2 and m.status = 'active' and m.basis = 'lineage'
        )))`, [component, group])).rows[0]!.n;
  }

  /**
   * Owner's note of 2026-11-17: families of this name already in Qurba, each with the tribe it is registered under, so
   * that a newcomer picks the right one (the same name can be different families) or says his family is another one.
   * Names, tribes and the number of separate trees only; no members. Rate-limited like the search.
   */
  async families(ip: string, q: unknown, suggestTribe = false): Promise<FamilyResult[]> {
    await this.limits.consume(LOOKUP_LIMIT, ip);
    const name = typeof q === 'string' ? q.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (name.length < 2) return [];
    const r = await this.pool.query<{ component_id: string; name: string; tribe: string | null }>(
      `select distinct p.component_id, g.name, t.name as tribe from kin_group g left join kin_group t on t.id = g.parent_group_id
         join membership m on m.group_id = g.id join person p on p.id = m.person_id
        where g.kind = 'family' and g.merged_into is null and g.archived_at is null and p.component_id is not null and family_key(g.name) = family_key($1)`, [name]);
    const by = new Map<string, { name: string; tribe: string | null; trees: Set<string> }>();
    for (const x of r.rows) {
      const k = x.tribe ? normalizeName(x.tribe) : '';
      const e = by.get(k) ?? { name: x.name, tribe: x.tribe, trees: new Set<string>() }; e.trees.add(x.component_id); by.set(k, e);
    }
    if (!by.size && suggestTribe) return this.familyTribeSuggestions(name);
    return [...by.values()].map(e => ({ name: e.name, tribe: e.tribe, trees: e.trees.size })).sort((a, b) => (a.tribe === null ? 1 : 0) - (b.tribe === null ? 1 : 0) || b.trees - a.trees);
  }

  /** D-161: expose only the two names, through approved descent links all the way to a tribe. */
  private async familyTribeSuggestions(name: string): Promise<FamilyResult[]> {
    const { rows } = await this.pool.query<{ name: string; tribe: string }>(
      `with recursive ancestry(family, id, kind, name) as (
         select e.name_ar, e.id, e.kind, e.name_ar
           from lineage_entity e
          where e.kind = 'family'
            and family_key(regexp_replace(e.name_ar, '^[[:space:]]*(آل|ال)[[:space:]]+', ''))
              = family_key(regexp_replace($1, '^[[:space:]]*(آل|ال)[[:space:]]+', ''))
            and e.visibility <> 'withdrawn' and e.verification_status not in ('rejected', 'disputed')
         union
         select a.family, p.id, p.kind, p.name_ar
           from ancestry a join lineage_assertion l on l.subject_entity_id = a.id
           join lineage_entity p on p.id = l.object_entity_id
          where a.kind <> 'tribe' and l.status = 'approved' and l.predicate in ('subgroup_of', 'family_branch_of')
            and p.visibility <> 'withdrawn' and p.verification_status not in ('rejected', 'disputed')
       )
       select distinct family as name, name as tribe from ancestry
        where kind = 'tribe' and char_length(family) <= 40 and char_length(name) <= 40
        order by 1, 2 limit 20`, [name]);
    return rows.map(row => ({ ...row, trees: 0, suggested: true }));
  }

  /**
   * Saved tribes for «القبيلة» when a family is named (owner's review, D-102): a family is defined by its name AND its
   * tribe (الدخيل من بني خالد ≠ الدخيل من تميم). Names only, no members, so it is safe before sign-in.
   */
  async tribes(ip: string, q: unknown): Promise<string[]> {
    await this.limits.consume(LOOKUP_LIMIT, ip);
    const k = normalizeName(typeof q === 'string' ? q : '');
    const r = await this.pool.query<{ name: string }>(`select distinct name from kin_group where kind = 'tribe' and merged_into is null order by name`);
    return r.rows.map(x => x.name).filter(n => !k || normalizeName(n).includes(k)).slice(0, 20);
  }

  private async candidates(scope: MatchScope, n: ClaimName, asParent = false): Promise<string[]> {
    let components: string[] = [];
    let groups: string[] = [];
    if (scope.token) {
      const i = await this.publicLink(scope.token);
      if (!i || (!i.component_id && !i.group_id)) throw new NotFoundException({ error: 'link_invalid' });
      if (i.component_id) components = [i.component_id];
      else groups = [i.group_id!];
    } else if (scope.familyRef !== undefined) {
      groups = [await this.familyOfRef(scope.familyRef)];
    } else {
      const fam = (scope.family ?? n.family ?? '').trim();
      if (!fam) throw bad('family_required');
      // Families of this name (compared normalised); with a tribe, only the families of that tribe (D-102).
      const r = await this.pool.query<{ component_id: string; group_id: string; tribe: string | null }>(
        `select distinct p.component_id, g.id as group_id, t.name as tribe from kin_group g left join kin_group t on t.id = g.parent_group_id
           join membership m on m.group_id = g.id join person p on p.id = m.person_id
          where g.kind = 'family' and g.merged_into is null and g.archived_at is null and p.component_id is not null and family_key(g.name) = family_key($1)`, [fam]);
      const tribe = (scope.tribe ?? '').trim();
      if (scope.exactTribe) {
        groups = [...new Set(r.rows.filter(x => normalizeName(x.tribe ?? '') === normalizeName(tribe)).map(x => x.group_id))];
      } else {
        components = [...new Set(r.rows.filter(x => !tribe || !x.tribe || normalizeName(x.tribe) === normalizeName(tribe)).map(x => x.component_id))];
      }
    }
    if (!components.length && !groups.length) return [];
    const r = await this.pool.query<{ id: string }>(
      `select p.id from person p join person_name pn on pn.person_id = p.id
        where (p.component_id = any($1::uuid[]) or exists (
          select 1 from membership m where m.person_id = p.id and m.group_id = any($3::uuid[]) and m.status = 'active' and m.basis = 'lineage'
        )) and p.removed_at is null and ($4 or p.life_status <> 'deceased')
          and pn.search_key = $2 limit 200`,
      [components, normalizeName(n.given), groups, asParent]);
    const typed = [n.father, n.grandfather, ...(n.ancestors ?? [])].filter((x): x is string => !!x);
    const out: string[] = [];
    for (const { id } of r.rows) {
      const kin = await this.kinship.engineFor(id);
      if (!kin) continue;
      // His fathers upwards, as far as he typed: father, grandfather, then the 4th, 5th… names.
      const chain: string[] = [];
      for (let cur = kin.parents(id).find(p => kin.male(p)); cur && chain.length < typed.length; cur = kin.parents(cur).find(p => kin.male(p))) chain.push(cur);
      if (chain.length < typed.length) continue;
      const names = await this.pool.query<{ id: string; given: string }>('select person_id as id, given from person_name where person_id = any($1::uuid[])', [chain]);
      const nm = new Map(names.rows.map(x => [x.id, x.given]));
      if (!typed.every((t, i) => sameName(nm.get(chain[i]!) ?? '', t))) continue;
      out.push(id);
    }
    return out;
  }

  /**
   * Owner's report: she is not in the tree (the family file listed men only), but her father is. Her father is the person
   * named by her typed father, grandfather and the names above, registered or not, living or not.
   */
  private async parents(scope: MatchScope, n: ClaimName): Promise<string[]> {
    if (!n.grandfather) return []; // at least the father and grandfather, to find him
    const [gf, ...up] = [n.grandfather, ...(n.ancestors ?? [])];
    return this.candidates(scope, { given: n.father, father: gf!, grandfather: up[0], ancestors: up.length > 1 ? up.slice(1) : undefined, family: n.family }, true);
  }
  private scopeOf(body: ClaimBody): MatchScope {
    return {
      token: typeof body?.token === 'string' ? body.token : undefined,
      family: typeof body?.family === 'string' ? body.family : undefined,
      familyRef: typeof body?.familyRef === 'string' ? body.familyRef : undefined,
      tribe: typeof body?.tribe === 'string' ? body.tribe : undefined,
      exactTribe: body?.exactTribe === true || body?.ownFamily === true,
    };
  }

  /** Step 2: «وجدنا مكانًا محتملًا لك» or not. Says only whether his own typed name matches one place. */
  async match(ip: string, body: ClaimBody): Promise<{ match: 'one' | 'many' | 'none' | 'parent'; tier: 'exact' | 'possible' | 'none'; ask?: number | null }> {
    await this.limits.consume(MATCH_LIMIT, ip);
    const n = readName(body?.name);
    const scope = this.scopeOf(body);
    const c = await this.candidates(scope, n);
    // WP3: «exact» only when the given name, the father and the grandfather (at least) fit one record; a «possible» match
    // is never attached without the family question (beginClaim → answerClaim).
    if (c.length === 1) return { match: 'one', tier: n.grandfather ? 'exact' : 'possible' };
    // Not in the tree himself, but his father is: «هل أنت ابن/ابنة فلان؟» (only the names he typed are echoed back).
    if (c.length === 0) return { match: (await this.parents(scope, n)).length === 1 ? 'parent' : 'none', tier: 'none' };
    // D-094: several people share the names he typed. Ask for the next name up (3 = grandfather, 4 = the fourth name…),
    // as long as at least two of them have that ancestor recorded; otherwise the names cannot tell them apart.
    const typed = 2 + (n.grandfather ? 1 : 0) + (n.ancestors?.length ?? 0);
    if (typed - 2 >= MAX_ANCESTORS + 1) return { match: 'many', tier: 'possible', ask: null };
    let deeper = 0;
    for (const id of c) {
      const kin = await this.kinship.engineFor(id);
      let cur: string | undefined = id;
      for (let k = 1; k < typed && cur; k++) cur = kin?.parents(cur).find(p => kin.male(p));
      if (cur && kin?.parents(cur).some(p => kin.male(p))) deeper++;
    }
    return { match: 'many', tier: 'possible', ask: deeper >= 2 ? typed + 1 : null };
  }

  async beginClaim(accountId: string | null, ip: string, body: ClaimBody, asChild: boolean): Promise<JoinChallenge> {
    const n = readName(body?.name);
    const scope = this.scopeOf(body);
    const gender = body?.gender === 'f' || body?.gender === 'm' ? body.gender : undefined;
    if (asChild && !gender) throw bad('gender_required');
    const matches = asChild ? await this.parents(scope, n) : await this.candidates(scope, n);
    if (matches.length !== 1) throw new ConflictException({ error: matches.length ? 'many_matches' : 'no_match' });
    const target = matches[0]!;
    const mine = accountId ? await personOfAccount(this.pool, accountId) : null;
    const ownFamily = body.ownFamily === true && !scope.token;
    if (ownFamily ? !(accountId && await this.invitedWithoutFamily(this.pool, accountId)) : mine && (!asChild || !(await this.ownIsland(accountId!)))) {
      throw new ConflictException({ error: ownFamily ? 'own_family_unavailable' : 'already_member' });
    }
    if (asChild && accountId && await this.claimWaiting(this.pool, accountId)) throw new ConflictException({ error: 'claim_pending' });
    const kin = await this.kinship.engineFor(target);
    if (!kin) return { state: 'invite', guide: null };
    const relatives = questionRelatives(kin, target, asChild);
    const named = await this.relativeNames(this.pool, Object.values(relatives).flat(), n);
    const usable = (Object.keys(relatives) as Question[]).filter(q => relatives[q].some(id => named.has(id)));
    // D-296: a public claim needs two correct answers about relatives of different kinds, so its questions are one per
    // kind; with fewer than two kinds it goes to the personal invitation (never a single question). A child's claim
    // keeps one question: the relatives confirm it afterwards (WP3).
    const questions = asChild ? usable.slice(0, MAX_QUESTIONS)
      : usable.filter((q, i) => usable.findIndex(x => QUESTION_KIND[x] === QUESTION_KIND[q]) === i).slice(0, MAX_QUESTIONS);
    if (questions.length < requiredAnswers(asChild)) return { state: 'invite', guide: await inviteGuide(this.pool, kin, target, asChild, mine?.personId) };

    // Bind both search and family-link challenges to the account observed before verification.
    // Neither matching nor opening a challenge discloses saved sign-in methods.
    const returningAccount = !asChild
      ? (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [target])).rows[0]?.account_id
      : null;
    const inviteContext = asChild && scope.token ? this.linkContext() : null;
    const claimed: ClaimedName = { ...n, ...(asChild ? { gender } : {}), ...(ownFamily ? { ownFamily } : {}),
      ...(returningAccount ? { returningAccount, ...(!scope.token ? { returningViaSearch: true } : {}) } : {}),
      ...(inviteContext ? { inviteContext } : {}) };
    const token = newToken();
    const claimantKey = hashToken(JSON.stringify([target, accountId ?? ip, asChild ? normalizeName(n.given) : null]));
    const row = (await this.pool.query<Pick<ChallengeRow, 'questions' | 'attempts' | 'passed'>>(
      `insert into join_challenge (token_hash, claimant_key, target_person_id, subject_account_id, claimed_name, questions)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (claimant_key) do update set token_hash = excluded.token_hash,
         claimed_name = excluded.claimed_name,
         questions = case when join_challenge.expires_at <= now() then excluded.questions else join_challenge.questions end,
         attempts = case when join_challenge.expires_at <= now() then 0 else join_challenge.attempts end,
         passed = case when join_challenge.expires_at <= now() then 0 else join_challenge.passed end,
         expires_at = case when join_challenge.expires_at <= now() then excluded.expires_at else join_challenge.expires_at end
       returning questions, attempts, passed`,
      [hashToken(token), claimantKey, target, accountId, JSON.stringify(claimed), questions])).rows[0]!;
    return row.attempts >= row.questions.length * ATTEMPTS_PER_QUESTION
      ? { state: 'invite', guide: await inviteGuide(this.pool, kin, target, asChild, mine?.personId) }
      : questionView(token, row.questions, row.attempts, row.passed);
  }

  /**
   * F4-05: a claim opened through a family link keeps the link's context. Review of WP3: the relation of whoever shared
   * the link would tell an unverified claimant (and non-mahram askees) who is in the tree, so only a fixed, non-identifying
   * word is carried. (null was asked for; W3-18 requires a string.)
   */
  private linkContext(): InviteContext {
    return { via: 'family_link', inviterRelation: FAMILY_LINK_RELATION };
  }

  /** A new lineage claim of this account still waiting or disputed: a second one is not opened meanwhile. */
  private async claimWaiting(db: Pool | PoolClient, accountId: string): Promise<boolean> {
    return !!(await db.query(`select 1 from verification_case where subject_account_id = $1 and method = 'child_of' and state in ('pending_confirm', 'disputed') limit 1`, [accountId])).rowCount;
  }

  /** D-276: the family a «ref» from the same-name list stands for (the live family when it was merged). */
  private async familyOfRef(ref: string): Promise<string> {
    if (!UUID.test(ref)) throw new NotFoundException({ error: 'family_not_found' });
    const { rows } = await this.pool.query<{ id: string }>(
      `with recursive groups(id, merged_into, archived_at, kind) as (
         select id, merged_into, archived_at, kind from kin_group where id = $1
         union select g.id, g.merged_into, g.archived_at, g.kind from groups p join kin_group g on g.id = p.merged_into
       ) select id from groups where merged_into is null and archived_at is null and kind = 'family'`, [ref]);
    if (!rows[0]) throw new NotFoundException({ error: 'family_not_found' });
    return rows[0].id;
  }

  /** D-276: the families already in Qurba under this name (any tribe), by what is public about them only. */
  private async sameNameFamilies(family: string) {
    const { rows } = await this.pool.query<{ id: string; name: string; tribe: string | null; trees: number }>(
      `select g.id, g.name, t.name as tribe,
              (select count(distinct p.component_id)::int from membership m join person p on p.id = m.person_id
                where m.group_id = g.id and m.status = 'active' and p.removed_at is null and p.component_id is not null) as trees
         from kin_group g left join kin_group t on t.id = g.parent_group_id
        where g.kind = 'family' and g.merged_into is null and g.archived_at is null and family_key(g.name) = family_key($1)
        order by t.name nulls last, g.id limit 20`, [family]);
    // The card holds only what the family already publishes on its own link page (/f/:slug, D-276): nothing for a
    // family without a published link.
    const out = [];
    for (const r of rows) {
      const published = (await this.pool.query<{ slug: string | null }>('select invite_slug as slug from kin_group where id = $1', [r.id])).rows[0]?.slug;
      const card = published ? (({ about, stats }) => ({ about, stats }))(await this.familyInviteOverview(r.id)) : {};
      out.push({ ref: r.id, name: r.name, tribe: r.tribe, trees: r.trees, card });
    }
    return out;
  }

  private async relativeNames(db: Pool | PoolClient, ids: string[], claimed: ClaimName): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const { rows } = await db.query<{ id: string; given: string }>(
      `select p.id, n.given from person p join person_name n on n.person_id = p.id
        where p.id = any($1::uuid[]) and p.removed_at is null and btrim(n.given) <> ''`, [ids]);
    const supplied = [claimed.given, claimed.father, claimed.grandfather, ...(claimed.ancestors ?? [])].filter((name): name is string => !!name);
    return new Map(rows.filter(row => !supplied.some(name => sameName(row.given, name))).map(row => [row.id, row.given]));
  }

  async answerClaim(accountId: string | null, ip: string, label: string | null, body: { token?: unknown; attempt?: unknown; answer?: unknown }): Promise<{ result: JoinChallenge; sessionToken: string | null }> {
    const { token, attempt, answer } = body;
    if (typeof token !== 'string' || !looksLikeToken(token) || typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 0 || attempt > 5) throw bad('question_expired');
    const name = typeof answer === 'string' ? cleanName({ given: answer })?.given : null;
    if (!name) throw bad('relative_name_invalid');

    await this.limits.consume(ANSWER_IP_LIMIT, ip);
    const key = hashToken(token);
    const lookup = await this.pool.query<{ target_person_id: string }>(
      `select target_person_id from join_challenge where token_hash = $1 and expires_at > now()
        and subject_account_id is not distinct from $2`, [key, accountId]);
    const target = lookup.rows[0]?.target_person_id;
    if (!target) throw bad('question_expired');
    await this.limits.consume(ANSWER_LIMIT, target);
    const kin = await this.kinship.engineFor(target);
    if (!kin) throw bad('question_expired');

    return tx(this.pool, async c => {
      const row = (await c.query<ChallengeRow>(
        `select * from join_challenge where token_hash = $1 and expires_at > now()
          and subject_account_id is not distinct from $2 for update`, [key, accountId])).rows[0];
      if (!row) throw bad('question_expired');
      const n = row.claimed_name;
      const asChild = !!n.gender;
      const index = Math.floor(row.attempts / ATTEMPTS_PER_QUESTION);
      const question = row.questions[index];
      if (!question) {
        const mine = accountId ? await personOfAccount(c, accountId) : null;
        return { result: { state: 'invite', guide: await inviteGuide(c, kin, target, asChild, mine?.personId) }, sessionToken: null };
      }
      if (attempt !== row.attempts) return { result: questionView(token, row.questions, row.attempts, row.passed), sessionToken: null };
      const relatives = questionRelatives(kin, target, asChild);
      const names = await this.relativeNames(c, relatives[question], n);
      const right = [...names.values()].some(given => sameName(given, name));
      // D-296: a right answer moves to the next question (its unused try is not carried over); a public claim is
      // verified only at the second right answer. Whenever the questions left cannot bring the answers needed, the
      // challenge ends like an exhausted one: the personal invitation, and the 1-day lock for this claimant.
      const need = requiredAnswers(asChild);
      if (!right || row.passed + 1 < need) {
        const passed = right ? row.passed + 1 : row.passed;
        const total = row.questions.length * ATTEMPTS_PER_QUESTION;
        let attempts = right ? (index + 1) * ATTEMPTS_PER_QUESTION : row.attempts + 1;
        const left = row.questions.length - Math.floor(attempts / ATTEMPTS_PER_QUESTION);
        const ended = attempts >= total || passed + left < need;
        if (ended) attempts = total;
        await c.query(`update join_challenge set attempts = $2, passed = $3,
          expires_at = case when $4 then now() + interval '1 day' else expires_at end
          where token_hash = $1`, [key, attempts, passed, ended]);
        if (!ended) return { result: questionView(token, row.questions, attempts, passed), sessionToken: null };
        const mine = accountId ? await personOfAccount(c, accountId) : null;
        return { result: { state: 'invite', guide: await inviteGuide(c, kin, target, asChild, mine?.personId) }, sessionToken: null };
      }

      if (accountId) {
        const active = await c.query("select 1 from account where id = $1 and status = 'active' for update", [accountId]);
        if (!active.rowCount) throw new ForbiddenException({ error: 'signed_out' });
      }
      const mine = accountId ? await personOfAccount(c, accountId) : null;
      if (n.ownFamily ? !(accountId && await this.invitedWithoutFamily(c, accountId, true)) : mine && (!asChild || !(await this.ownIsland(accountId!, c)))) {
        throw new ConflictException({ error: n.ownFamily ? 'own_family_unavailable' : 'already_member' });
      }
      const person = (await c.query<{ account_id: string | null; life_status: string; gender: string }>(
        'select account_id, life_status, gender from person where id = $1 and removed_at is null for update', [target])).rows[0];
      if (!person) throw bad('question_expired');
      if (asChild) {
        if (person.gender !== 'm' || mine?.personId === target) throw new ConflictException({ error: 'no_match' });
        await this.checkChildAvailable(c, target, n, mine?.personId);
        if (accountId && await this.claimWaiting(c, accountId)) throw new ConflictException({ error: 'claim_pending' });
      } else {
        if (person.life_status === 'deceased') throw new ConflictException({ error: 'already_claimed' });
        if (n.returningAccount) {
          if (person.account_id !== n.returningAccount) throw bad('question_expired');
          const active = await c.query("select 1 from account where id = $1 and status = 'active' for update", [n.returningAccount]);
          if (!active.rowCount) throw bad('question_expired');
          const { rows: credentials } = await c.query<{ kind: string }>(
            'select kind from credential where account_id = $1 and revoked_at is null', [n.returningAccount]);
          await c.query('delete from join_challenge where token_hash = $1', [key]);
          if (credentials.length) {
            return { result: { state: 'sign_in', google: credentials.some(x => x.kind === 'google'), password: credentials.some(x => x.kind === 'password') }, sessionToken: null };
          }
          // D-092: public name search alone must not move an unsaved account to another device.
          if (n.returningViaSearch) {
            return { result: { state: 'invite', guide: await inviteGuide(c, kin, target, false, mine?.personId) }, sessionToken: null };
          }
          await this.sessions.revokeAll(n.returningAccount, c);
          const sessionToken = await this.sessions.create(n.returningAccount, label, c);
          track(n.returningAccount, 'account_reopened');
          return { result: { state: 'reopened' }, sessionToken };
        }
        if (person.account_id) throw new ConflictException({ error: 'already_claimed' });
      }

      let sessionToken: string | null = null;
      if (!accountId) {
        accountId = (await c.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
        sessionToken = await this.sessions.create(accountId, label, c);
      }
      if (asChild && !(n.ownFamily && mine)) {
        // WP3 (#234 §3.2, D-272): a new lineage claim answered correctly waits for the relatives' confirmation. The
        // account and a personal-scope person exist from now on; the family's membership and the link to the father
        // come only when the family's policy is met.
        await this.openChildClaim(c, accountId, target, n, mine?.personId ?? null);
        await c.query('delete from join_challenge where token_hash = $1', [key]);
        return { result: { state: 'pending_confirm' }, sessionToken };
      }
      const { id: caseId } = (await c.query<{ id: string }>(
        `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, claimed_name, closed_at)
         values ($1, $2, $3, 0, 'verified', $4, now()) returning id`,
        [accountId, asChild ? 'child_of' : 'public_match', target, JSON.stringify(n)])).rows[0]!;
      if (n.ownFamily && mine) await this.attachInvitedMember(c, accountId, mine, target, n, asChild, caseId);
      else if (asChild) await this.attachChild(c, caseId, accountId, target, n);
      else {
        await c.query(`update person set account_id = $1, life_status = 'alive' where id = $2`, [accountId, target]);
        await changeSet(c, null, 'claim.verified', { case: caseId, person: target });
        await this.tellModerators(c, caseId, target, accountId);
      }
      const joined = await personOfAccount(c, accountId);
      if (joined) await announceJoin(c, joined.personId);
      await c.query('delete from join_challenge where token_hash = $1', [key]);
      track(accountId, 'member_joined', { via: asChild ? 'child_claim' : 'claim' });
      return { result: { state: 'verified' }, sessionToken };
    });
  }

  /**
   * D-296: after a public join (no approval before it), every active moderator of the person's family is told, with
   * «ليس هو» to undo it. The case records the family so the undo can check the moderator's role.
   */
  private async tellModerators(c: PoolClient, caseId: string, target: string, joined: string): Promise<void> {
    const family = await lineageGroup(c, target);
    if (!family) return;
    await c.query('update verification_case set family_id = $2 where id = $1', [caseId, family]);
    const { rows } = await c.query<{ account_id: string }>(
      `select distinct account_id from role_assignment where role = 'family_moderator' and scope_type = 'group' and scope_id = $1
          and ends is null and starts <= now() and account_id <> $2`, [family, joined]);
    for (const m of rows) {
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'public_join', $2, $3) on conflict do nothing`,
        [m.account_id, `case:${caseId}`, `public_join:${caseId}`]);
    }
  }

  /** D-296: public joins of the moderator's families in the last 30 days, still standing, for «ليس هو». */
  async publicJoins(accountId: string) {
    const families = await this.moderatedFamilies(this.pool, accountId);
    if (!families.length) throw new ForbiddenException({ error: 'not_moderator' });
    const { rows } = await this.pool.query<{ id: string; state: string; claimed_name: ClaimName & { gender?: string }; method: string; target: string; subject: string; opened_at: Date; closed_at: Date | null; family: string | null; gender: string }>(
      `select c.id, c.state, c.claimed_name, c.method, c.target_person_id as target, c.subject_account_id as subject, c.opened_at, c.closed_at, g.name as family, p.gender
         from verification_case c join kin_group g on g.id = c.family_id join person p on p.id = c.target_person_id
        where c.method = 'public_match' and c.state = 'verified' and c.family_id = any($1::uuid[]) and c.closed_at > now() - interval '30 days'
        order by c.closed_at desc`, [families]);
    const viewer = (await personOfAccount(this.pool, accountId))?.personId ?? null;
    const out = [];
    for (const x of rows) {
      // D-101: a woman who joined is named only to a moderator who may see her name in the tree.
      const named = await this.claimantNameVisible(viewer, { ...x, claimed_name: { ...x.claimed_name, gender: x.gender } });
      out.push({ id: x.id, nasab: named ? nasabOf(x.claimed_name) : HIDDEN_NAME, ...(named ? {} : { relation: 'قريبة' }),
        targetId: x.target, family: x.family, joinedAt: x.closed_at!.toISOString() });
    }
    return out;
  }

  /**
   * D-296: «ليس هو» by a moderator of the case's family (only): the account loses the person and its sessions end. The
   * person, his records and the tree stay; the case reads «rejected»; audited. Idempotent: a second call changes nothing.
   * An unknown case and a case of another family answer the same (no probing).
   */
  async notHim(accountId: string, caseId: string): Promise<{ state: 'detached' }> {
    if (!UUID.test(caseId)) throw new NotFoundException({ error: 'claim_not_found' });
    return tx(this.pool, async c => {
      const v = (await c.query<{ state: string; target: string; subject: string; family: string | null }>(
        `select state, target_person_id as target, subject_account_id as subject, family_id as family from verification_case
          where id = $1 and method = 'public_match' for update`, [caseId])).rows[0];
      const families = await this.moderatedFamilies(c, accountId);
      if (!v?.family || !families.includes(v.family)) throw new NotFoundException({ error: 'claim_not_found' });
      if (v.state === 'rejected') return { state: 'detached' as const };
      if (v.state !== 'verified') throw new ConflictException({ error: 'claim_not_verified' });
      await c.query('update person set account_id = null where id = $1 and account_id = $2', [v.target, v.subject]);
      await this.sessions.revokeAll(v.subject, c);
      await c.query(`update verification_case set state = 'rejected' where id = $1`, [caseId]);
      await c.query(`insert into audit_log (actor_account_id, action, object_ref) values ($1, 'claim.not_him', $2)`, [accountId, `case:${caseId}`]);
      await c.query(`delete from inbox_item where kind = 'public_join' and object_ref = $1`, [`case:${caseId}`]);
      return { state: 'detached' as const };
    });
  }

  private async moderatedFamilies(db: Pool | PoolClient, accountId: string): Promise<string[]> {
    return (await db.query<{ scope_id: string }>(
      `select scope_id from role_assignment where account_id = $1 and role = 'family_moderator' and scope_type = 'group'
          and ends is null and starts <= now()`, [accountId])).rows.map(r => r.scope_id);
  }

  /** The family's confirmation rule for a claim on this person's family, read when the case opens (GAP-R1). */
  private async policyFor(c: PoolClient, family: string | null): Promise<ClaimPolicy> {
    return family ? claimPolicy(await this.governance.policy(c, family)) : DEFAULT_POLICY;
  }

  /** U-7: immediately advance empty waves and refer directly to the moderator queue if 0 eligible relatives exist. */
  private async askWithEmptyFallback(c: PoolClient, plan: Omit<WavePlan, 'wave'>): Promise<void> {
    const sent1 = await askWave(c, this.kinship, { ...plan, wave: 1 });
    if (sent1 > 0) return;
    await c.query(`update verification_case set wave = 2 where id = $1`, [plan.caseId]);
    const sent2 = await askWave(c, this.kinship, { ...plan, wave: 2 });
    if (sent2 > 0) return;
    await c.query(`update verification_case set state = 'expired_unlinked', closed_at = now() where id = $1`, [plan.caseId]);
  }

  /** Opens a new lineage claim as «pending_confirm» and asks its first wave (GAP-R1/R2/U-7). */
  private async openChildClaim(c: PoolClient, accountId: string, father: string, claimed: ClaimedName, ownPerson: string | null): Promise<string> {
    const family = await lineageGroup(c, father);
    const policy = await this.policyFor(c, family);
    const { inviteContext, ...name } = claimed;
    let person = ownPerson;
    if (!person) {
      // Her personal scope (B01): her own person, with her name and family only; nothing of her father's tree yet.
      const familyName = family ? (await c.query<{ name: string }>('select name from kin_group where id = $1', [family])).rows[0]?.name : claimed.family;
      const p = await createPerson(c, { name: { given: claimed.given, family: familyName ?? undefined }, gender: claimed.gender ?? 'm', life: 'alive', createdBy: accountId, groupId: null });
      await c.query('update person set account_id = $1 where id = $2', [accountId, p.personId]);
      person = p.personId;
    }
    const { id } = (await c.query<{ id: string }>(
      `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, claimed_name, expires_at, wave,
                                      family_id, policy_mode, moderators_only, invite_context)
       values ($1, 'child_of', $2, $3, 'pending_confirm', $4, now() + make_interval(days => $5), 1, $6, $7, $8, $9) returning id`,
      [accountId, father, policy.required, JSON.stringify(name), WAVE_DAYS, family, policy.mode, policy.moderatorsOnly, inviteContext ? JSON.stringify(inviteContext) : null])).rows[0]!;
    await changeSet(c, accountId, 'claim.child_pending', { case: id, parent: father, person });
    await this.askWithEmptyFallback(c, { caseId: id, method: 'child_of', target: father, subject: accountId, gender: claimed.gender ?? 'm',
      claimantPerson: person, family, moderatorsOnly: policy.moderatorsOnly, inviter: null });
    return id;
  }

  private async checkChildAvailable(c: PoolClient, parent: string, n: ClaimName, ownPerson?: string): Promise<void> {
    const { rows } = await c.query<{ given: string }>(
      `select name.given from relation r join person_record f on f.id = r.from_record
         join person_record ch on ch.id = r.to_record join person p on p.id = ch.person_id join person_name name on name.person_id = p.id
        where f.person_id = $1 and p.id is distinct from $2 and p.removed_at is null and r.type = 'PARENT_OF'`,
      [parent, ownPerson ?? null]);
    if (rows.some(row => sameName(row.given, n.given))) throw new ConflictException({ error: 'already_claimed' });
  }

  private async invitedWithoutFamily(c: Pool | PoolClient, account: string, lock = false) {
    if (lock) await c.query('select id from person where account_id = $1 for update', [account]);
    return (await c.query<{ personId: string; recordId: string; gender: 'm' | 'f'; given: string }>(
      `select p.id as "personId", pr.id as "recordId", p.gender, pn.given
         from person p join person_name pn on pn.person_id = p.id
         join lateral (select id from person_record r where r.person_id = p.id order by r.created_at, r.id limit 1) pr on true
        where p.account_id = $1 and p.removed_at is null
          and exists (select from verification_case v where v.subject_account_id = $1 and v.target_person_id = p.id
                      and v.method = 'personal_invite' and v.state = 'verified')
          and not exists (select from membership m join kin_group g on g.id = m.group_id
                      where m.person_id = p.id and m.basis = 'lineage' and m.status = 'active'
                        and g.kind = 'family' and g.archived_at is null)`, [account])).rows[0] ?? null;
  }

  private async limitPreviousFamily(c: PoolClient, person: string, retainedFather: string | null = null) {
    const { rows } = await c.query<{ a: string; b: string }>(
      `update relation r set limited_family_link = true from person_record a, person_record b
        where a.id = r.from_record and b.id = r.to_record and not r.limited_family_link
          and (a.person_id = $1 or b.person_id = $1)
          and not (r.type = 'PARENT_OF' and a.person_id is not distinct from $2::uuid and b.person_id = $1)
        returning a.person_id as a, b.person_id as b`, [person, retainedFather]);
    await refreshComponents(c, [person, ...rows.flatMap(r => [r.a, r.b])]);
  }

  private async recordedFather(c: PoolClient, child: string) {
    return (await c.query<{ personId: string; recordId: string; given: string }>(
      `select p.id as "personId", a.id as "recordId", n.given
         from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
         join person p on p.id = a.person_id and p.gender = 'm' and p.removed_at is null
         join person_name n on n.person_id = p.id
        where b.person_id = $1 and r.type = 'PARENT_OF' and r.status = 'confirmed' and not r.limited_family_link
        order by r.created_at, r.id limit 1`, [child])).rows[0] ?? null;
  }

  private async attachInvitedMember(c: PoolClient, account: string, own: { personId: string; recordId: string; gender: 'm' | 'f' },
    target: string, claimed: ClaimedName, asChild: boolean, caseId: string) {
    const group = await lineageGroup(c, target);
    const { rows: [from] } = await c.query<{ gender: string; family: string | null }>(
      'select p.gender, n.family from person p join person_name n on n.person_id = p.id where p.id = $1', [target]);
    const { rows: [self] } = await c.query<{ given: string }>('select given from person_name where person_id = $1', [own.personId]);
    if (!group || !from || !self || !sameName(self.given, claimed.given) || (!asChild && from.gender !== own.gender) ||
        (asChild && claimed.gender !== own.gender)) throw bad('no_match');
    const cs = await changeSet(c, account, 'join.attach_own_family', { case: caseId, person: own.personId, target });
    await this.limitPreviousFamily(c, own.personId);
    await c.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing", [own.personId, group]);
    const family = (await c.query<{ name: string }>('select name from kin_group where id = $1', [group])).rows[0]!.name;
    await c.query('update person_name set family = $2 where person_id = $1', [own.personId, family]);
    if (asChild) {
      const fatherRecord = (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at, id limit 1', [target])).rows[0]!.id;
      await addRelation(c, 'PARENT_OF', fatherRecord, own.recordId, 'confirmed', account, cs);
      return;
    }
    // The account retains its person, privacy settings and prior records. Keep the verified tree's source records and links.
    await c.query(`insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason, state, applied_at)
                    select id, $1, $2, $3, $4, 'verified family registration', 'applied', now() from person_record where person_id = $1`,
      [target, own.personId, cs, account]);
    await c.query('update person_record set person_id = $2 where person_id = $1', [target, own.personId]);
    await c.query(`insert into membership (person_id, group_id, basis, status)
                    select $2, group_id, basis, status from membership where person_id = $1 on conflict do nothing`, [target, own.personId]);
    await c.query('delete from membership where person_id = $1', [target]);
    await c.query('update person set removed_at = now(), removed_by = $2, component_id = null where id = $1', [target, account]);
    await refreshComponents(c, [own.personId]);
  }

  /** Her own small tree: every person in her family component was added by her account, and nobody else has joined it. */
  private async ownIsland(accountId: string, db: Pool | PoolClient = this.pool): Promise<{ personId: string; component: string } | null> {
    const me = await personOfAccount(db, accountId);
    if (!me) return null;
    const r = await db.query<{ component_id: string; others: number }>(
      `select p.component_id, (select count(*)::int from person o where o.component_id = p.component_id and o.id <> p.id
                and (o.account_id is not null or not exists (select 1 from person_record pr where pr.person_id = o.id and pr.created_by = $1))) as others
         from person p where p.id = $2`, [accountId, me.personId]);
    const x = r.rows[0];
    return x && x.component_id && x.others === 0 ? { personId: me.personId, component: x.component_id } : null;
  }

  /** For a member alone in a small tree she started: her family and tribe, to look for her father in the family's tree. */
  async mergeHint(accountId: string): Promise<{ family: string; tribe: string | null } | null> {
    const island = await this.ownIsland(accountId);
    if (!island) return null;
    const g = await lineageGroup(this.pool, island.personId);
    if (!g) return null;
    const r = (await this.pool.query<{ name: string; tribe: string | null }>('select g.name, t.name as tribe from kin_group g left join kin_group t on t.id = g.parent_group_id where g.id = $1', [g])).rows[0]!;
    // Only when the family's tree exists elsewhere in Qurba (same family name, same tribe or none).
    const other = (await this.pool.query<{ name: string; tribe: string | null }>(
      `select distinct g.name, t.name as tribe from kin_group g left join kin_group t on t.id = g.parent_group_id join membership m on m.group_id = g.id join person p on p.id = m.person_id
        where g.kind = 'family' and g.id <> $1 and p.component_id is distinct from $2 and p.account_id is not null`, [g, island.component])).rows;
    if (!other.some(o => normalizeName(o.name) === normalizeName(r.name) && (!r.tribe || !o.tribe || normalizeName(o.tribe) === normalizeName(r.tribe)))) return null;
    return { family: r.name, tribe: r.tribe };
  }

  /** Verified: add her under her father, or move her own small tree's person under him. */
  private async attachChild(c: PoolClient, caseId: string, accountId: string, parent: string, claimed: ClaimName & { gender?: 'm' | 'f' }) {
    const rec = async (personId: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0]!.id;
    const group = await lineageGroup(c, parent);
    const family = group ? (await c.query<{ name: string }>('select name from kin_group where id = $1', [group])).rows[0]!.name : claimed.family;
    const cs = await changeSet(c, null, 'claim.child_verified', { case: caseId, parent });
    const mine = await personOfAccount(c, accountId);
    if (mine) {
      // Her small tree: her links to the fathers she typed are removed, and she is placed under the real father.
      const old = (await c.query<{ id: string; from_person: string }>(
        `select r.id, fp.person_id as from_person from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
          where r.type = 'PARENT_OF' and tp.person_id = $1`, [mine.personId])).rows;
      for (const r of old) await c.query('delete from relation where id = $1', [r.id]);
      await addRelation(c, 'PARENT_OF', await rec(parent), await rec(mine.personId), 'confirmed', null, cs);
      // D-299: only the moderation of the copy family she started (her lineage family until now) ends; a role she holds
      // in another family, or in the real family she now joins, stays.
      const copies = (await c.query<{ group_id: string }>('select group_id from membership where person_id = $1 and basis = $2', [mine.personId, 'lineage'])).rows
        .map(r => r.group_id).filter(g => g !== group);
      await c.query('delete from membership where person_id = $1 and basis = $2', [mine.personId, 'lineage']);
      if (group) await c.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing`, [mine.personId, group]);
      if (copies.length) await c.query(`update role_assignment set ends = now() where account_id = $1 and role = 'family_moderator' and scope_id = any($2::uuid[]) and ends is null`, [accountId, copies]);
      await refreshComponents(c, [mine.personId, parent, ...old.map(r => r.from_person)]);
      return mine.personId;
    }
    const p = await createPerson(c, { name: { given: claimed.given, family: family ?? undefined }, gender: claimed.gender ?? 'm', life: 'alive', createdBy: accountId, groupId: group });
    await addRelation(c, 'PARENT_OF', await rec(parent), p.recordId, 'confirmed', null, cs);
    await c.query('update person set account_id = $1 where id = $2', [accountId, p.personId]);
    await refreshComponents(c, [p.personId, parent]);
    return p.personId;
  }

  /** No match: «ابدأ شجرتك الآن». He, his father and grandfather (and more ancestors) become a new tree he can grow. */
  async start(currentAccount: string | null, ip: string, label: string | null, body: { name?: unknown; family?: unknown; tribe?: unknown; gender?: unknown; ancestors?: unknown; newFamily?: unknown; ownFamily?: unknown; differentFamily?: unknown }): Promise<{ sessionToken: string | null }> {
    const n = readName(body?.name);
    const family = typeof body?.family === 'string' ? body.family.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (!family) throw bad('family_required');
    const gender = body?.gender === 'f' ? 'f' : body?.gender === 'm' ? 'm' : null;
    if (!gender) throw bad('gender_required');
    const more = (Array.isArray(body?.ancestors) ? body.ancestors : []).filter((x): x is string => typeof x === 'string').slice(0, 10)
      .map(x => cleanName({ given: x })).filter((x): x is NonNullable<typeof x> => !!x).map(x => x.given);
    // D-102: a family is named with its tribe; «لا قبيلة» must be said, not left empty.
    const tribeIn = typeof body?.tribe === 'string' ? body.tribe.replace(/\s+/g, ' ').trim() : '';
    if (!tribeIn && (body as { noTribe?: unknown })?.noTribe !== true) throw bad('tribe_required');
    const continueOwnFamily = body.ownFamily === true;
    if (continueOwnFamily && !currentAccount) throw new ForbiddenException({ error: 'own_family_unavailable' });
    if (!continueOwnFamily && currentAccount && (await personOfAccount(this.pool, currentAccount))) throw new ConflictException({ error: 'already_member' });
    // D-276: families of the same name (any tribe) are shown first, by their public card only; the joiner joins one of
    // them (familyRef in the claim flow) or says his family is a different one, and it is then created at once.
    if (!continueOwnFamily && body.differentFamily !== true) {
      await this.limits.consume(LOOKUP_LIMIT, ip);
      const families = await this.sameNameFamilies(family);
      if (families.length) throw new ConflictException({ error: 'same_name_family_exists', families });
    }
    await this.limits.consume(START_TREE_LIMIT, ip);
    let sessionToken: string | null = null;
    await tx(this.pool, async c => {
      let accountId = currentAccount;
      const own = continueOwnFamily && accountId ? await this.invitedWithoutFamily(c, accountId, true) : null;
      if (continueOwnFamily && (!own || own.gender !== gender || !sameName(own.given, n.given))) throw new ConflictException({ error: 'own_family_unavailable' });
      if (!accountId) {
        accountId = (await c.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
        sessionToken = await this.sessions.create(accountId, label, c);
      }
      const tribe = typeof body?.tribe === 'string' ? body.tribe.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
      const group = await createFamilyGroup(c, family, tribe || null, continueOwnFamily || body.newFamily === true);
      // D-085: the member who creates the family in Qurba is its first content moderator.
      await c.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [accountId, group]);
      await c.query(`insert into audit_log (actor_account_id, action, object_ref) values ($1, 'moderator.founder', $2)`, [accountId, `group:${group}`]); // D-299
      const cs = await changeSet(c, accountId, 'join.start_tree', { family });
      const chain = [n.given, n.father, n.grandfather, ...more].filter((x): x is string => !!x);
      let child: { personId: string; recordId: string } | null = own;
      if (own) {
        const father = await this.recordedFather(c, own.personId);
        if (father && !sameName(father.given, n.father)) throw bad('own_family_unavailable');
        await this.limitPreviousFamily(c, own.personId, father?.personId);
        await c.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [own.personId, group]);
        await c.query('update person_name set family = $2 where person_id = $1', [own.personId, family]);
      }
      for (let i = own ? 1 : 0; i < chain.length; i++) {
        const father = own && child ? await this.recordedFather(c, child.personId) : null;
        if (father) {
          if (!sameName(father.given, chain[i]!)) throw bad('own_family_unavailable');
          const existingGroup = await lineageGroup(c, father.personId);
          if (existingGroup && existingGroup !== group) throw new ConflictException({ error: 'family_exists' });
          await c.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing", [father.personId, group]);
          child = father;
          continue;
        }
        const p = await createPerson(c, { name: { given: chain[i]!, family }, gender: i === 0 ? gender : 'm', life: i === 0 ? 'alive' : 'unknown', createdBy: accountId, groupId: group });
        if (i === 0) await c.query('update person set account_id = $1 where id = $2', [accountId, p.personId]);
        if (child) await addRelation(c, 'PARENT_OF', p.recordId, child.recordId, 'confirmed', accountId, cs);
        child = p;
      }
      const joined = await personOfAccount(c, accountId);
      if (joined) await announceJoin(c, joined.personId);
      track(accountId, 'tree_started', { names: chain.length });
    });
    return { sessionToken };
  }

  async status(accountId: string): Promise<JoinStatus> {
    const hasPerson = !!(await personOfAccount(this.pool, accountId));
    const r = await this.pool.query<{ id: string; state: string; claimed_name: ClaimName | null; expires_at: Date | null; attempt: number; required_yes: number; wave: 1 | 2 | null; invite_context: InviteContext | null }>(
      `select c.id, c.state, c.claimed_name, c.expires_at, c.attempt, c.required_yes, c.wave, c.invite_context from verification_case c
        join person p on p.id = c.target_person_id and p.removed_at is null
        where c.subject_account_id = $1 and c.method in ('public_match', 'child_of', 'invite_confirm') order by c.opened_at desc limit 1`, [accountId]);
    const v = r.rows[0];
    if (!v) return { state: 'none', name: null, yes: 0, required: 0, asked: false, canRetry: false, hasPerson };
    let state = v.state as JoinStatus['state'];
    if (state === 'open' && v.expires_at && v.expires_at.getTime() < Date.now()) {
      await this.pool.query(`update verification_case set state = 'expired', closed_at = now() where id = $1 and state = 'open'`, [v.id]);
      state = 'expired';
    }
    const yes = (await this.pool.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [v.id])).rows[0]!.n;
    const asked = !!(await this.pool.query('select 1 from verification_ask where case_id = $1 limit 1', [v.id])).rowCount;
    const viewer = (await personOfAccount(this.pool, accountId))?.personId ?? null;
    const inviteContext = v.invite_context && v.invite_context.via === 'personal_invite'
      ? (!v.invite_context.inviterRelation || !(await this.inviterVisible(v.id, viewer))
          ? { ...v.invite_context, inviterRelation: FAMILY_LINK_RELATION }
          : v.invite_context)
      : v.invite_context;
    // Never who was asked, how they answered, or anyone's name: only the claimant's own typed nasab and the counts.
    return { state, name: v.claimed_name ? nasabOf(v.claimed_name) : null, yes, required: v.required_yes, asked, canRetry: state === 'expired' && v.attempt < 2, hasPerson,
      ...(v.wave ? { wave: v.wave } : {}),
      ...(state === 'pending_confirm' && v.expires_at ? { waveExpiresAt: v.expires_at.toISOString() } : {}),
      ...(PENDING_STATES.includes(state) ? { label: PENDING_LABEL } : {}),
      ...(inviteContext ? { inviteContext } : {}) };
  }

  /** Requests waiting for this member's answer. Shows what the claimant typed, never other data about him. */
  async pending(accountId: string) {
    const r = await this.pool.query<{ id: string; claimed_name: ClaimName & { gender?: string }; target: string; method: string; asked_at: Date; wave: number | null; expires_at: Date; invite_context: InviteContext | null }>(
      `select c.id, c.claimed_name, c.target_person_id as target, c.method, a.asked_at, c.wave, c.expires_at, c.invite_context
         from verification_case c join verification_ask a on a.case_id = c.id
         join person p on p.id = c.target_person_id and p.removed_at is null
        where a.account_id = $1 and ((c.state = 'open' and c.expires_at > now()) or (c.state = 'pending_confirm' and a.wave = c.wave))
          and not exists (select 1 from verification_vote v where v.case_id = c.id and v.voter_account_id = $1)
        order by c.opened_at`, [accountId]);
    // Owner's note 27 (2026-11-17): the person asked about opens in the tree (for «ابن فلان», his father).
    const viewer = (await personOfAccount(this.pool, accountId))?.personId ?? null;
    const out = [];
    for (const x of r.rows) {
      const context = x.invite_context && x.invite_context.via === 'personal_invite'
        ? (!x.invite_context.inviterRelation || !(await this.inviterVisible(x.id, viewer))
            ? { ...x.invite_context, inviterRelation: FAMILY_LINK_RELATION }
            : x.invite_context)
        : x.invite_context;
      out.push({ id: x.id, nasab: nasabOf(x.claimed_name), father: x.claimed_name.father, given: x.claimed_name.given, targetId: x.target, askedAt: x.asked_at.toISOString(),
        ...(x.method === 'child_of' ? { asChild: true, gender: x.claimed_name.gender === 'f' ? 'f' : 'm' } : {}),
        ...(x.wave ? { wave: x.wave, expiresAt: x.expires_at.toISOString() } : {}),
        ...(context ? { inviteContext: context } : {}) });
    }
    return out;
  }

  /** Review of WP3: a personal invite's relation is never shown about an inviter who is a woman hidden from the viewer (D-101). */
  private async inviterVisible(caseId: string, viewer: string | null): Promise<boolean> {
    const inv = (await this.pool.query<{ person: string | null; gender: string | null }>(
      `select p.id as person, p.gender from verification_case c join invite i on i.id = c.invite_id
         left join person p on p.account_id = i.inviter_account_id and p.removed_at is null where c.id = $1`, [caseId])).rows[0];
    if (!inv?.person || inv.gender !== 'f') return true;
    if (!viewer) return false;
    const kin = await this.kinship.engineFor(inv.person);
    return !!kin && kin.has(viewer) && !(await hiddenFrom(this.pool, kin, viewer, [inv.person])).size;
  }

  /**
   * D-101, D-154, D-278: may this viewer see the name of the woman behind a case? A daughter's claim by her name audience
   * through her father; an invited woman by her own audience in the tree.
   */
  private async claimantNameVisible(viewer: string | null, x: { method: string; target: string; subject: string; claimed_name: { gender?: string } }): Promise<boolean> {
    if (x.claimed_name.gender !== 'f') return true;
    if (!viewer) return false;
    const kin = await this.kinship.engineFor(x.target);
    if (!kin || !kin.has(viewer)) return false;
    if (x.method !== 'child_of') return !(await hiddenFrom(this.pool, kin, viewer, [x.target])).size;
    const own = (await personOfAccount(this.pool, x.subject))?.personId;
    const presence = own ? (await this.pool.query<{ a: Presence | null }>('select presence_audience as a from effective_person_privacy where person_id = $1', [own])).rows[0]?.a ?? PRESENCE_DEFAULT_WOMEN : PRESENCE_DEFAULT_WOMEN;
    return seesClaimant(kin, x.target, viewer, presence);
  }

  async vote(accountId: string, caseId: string, answer: unknown): Promise<{ state: string }> {
    if (answer !== 'yes' && answer !== 'dont_know' && answer !== 'not_him' && answer !== 'info_incorrect') throw bad('answer_invalid');
    if (!/^[0-9a-f-]{36}$/.test(caseId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const asked = await c.query<{ wave: number }>('select wave from verification_ask where case_id = $1 and account_id = $2', [caseId, accountId]);
      if (!asked.rowCount) throw new ForbiddenException({ error: 'not_asked' });
      // The row lock makes the close atomic: two «نعم» at the same instant link once; a late answer changes nothing.
      const v = (await c.query<{ state: string; subject_account_id: string; target_person_id: string; expires_at: Date; method: string; required_yes: number; claimed_name: ClaimName & { gender?: 'm' | 'f' }; invite_id: string | null; wave: number | null }>(
        'select state, subject_account_id, target_person_id, expires_at, method, required_yes, claimed_name, invite_id, wave from verification_case where id = $1 for update', [caseId])).rows[0]!;
      if (v.state === 'pending_confirm') {
        // An ask lasts as long as its wave: answers given in time keep counting; a late one is refused.
        if ((v.wave ?? 1) > asked.rows[0]!.wave || v.expires_at.getTime() <= Date.now()) throw new ConflictException({ error: 'ask_expired' });
        return this.voteOnClaim(c, accountId, caseId, v, answer);
      }
      if (v.state !== 'open' || v.expires_at.getTime() < Date.now()) return { state: v.state === 'open' ? 'expired' : v.state };
      // Cases opened before WP3 («open»): their own stored number of «نعم».
      const required = Math.max(1, v.required_yes);
      const target = (await c.query<{ account_id: string | null }>(
        'select account_id from person where id = $1 and removed_at is null for update', [v.target_person_id])).rows[0];
      const active = await c.query("select 1 from account where id = $1 and status = 'active'", [v.subject_account_id]);
      if (!target || !active.rowCount) {
        await c.query("update verification_case set state = 'expired', closed_at = now() where id = $1", [caseId]);
        return { state: 'expired' };
      }
      await c.query(`insert into verification_vote (case_id, voter_account_id, answer) values ($1, $2, $3)
                     on conflict (case_id, voter_account_id) do update set answer = excluded.answer, at = now()`, [caseId, accountId, answer]);
      if (answer === 'not_him' || answer === 'info_incorrect') {
        await c.query(`update verification_case set state = 'paused', paused_reason = 'not_him' where id = $1`, [caseId]);
        return { state: 'paused' };
      }
      const yes = (await c.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [caseId])).rows[0]!.n;
      if (v.method === 'child_of') {
        // Her father's own «نعم» is enough; otherwise the case's number of the relatives asked.
        if (yes < required && !(answer === 'yes' && target.account_id === accountId)) return { state: 'open' };
        await this.confirmChild(c, caseId, v);
        return { state: 'verified' };
      }
      if (yes < required) return { state: 'open' };
      if (target.account_id) { await c.query(`update verification_case set state = 'paused', paused_reason = 'record_has_account' where id = $1`, [caseId]); return { state: 'paused' }; }
      // Attach the account to this one record (D-071): never a merge.
      await c.query(`update person set account_id = $1, life_status = 'alive' where id = $2`, [v.subject_account_id, v.target_person_id]);
      await c.query(`update verification_case set state = 'verified', closed_at = now() where id = $1`, [caseId]);
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'claim_verified', $2, $3) on conflict do nothing`,
        [v.subject_account_id, `case:${caseId}`, `verified:${caseId}`]);
      await changeSet(c, null, 'claim.verified', { case: caseId, person: v.target_person_id });
      await announceJoin(c, v.target_person_id);
      track(v.subject_account_id, 'member_joined', { via: 'claim' });
      return { state: 'verified' };
    });
  }

  /**
   * GAP-R1/R2: one answer to a waiting claim. «لا أعرفه» neither helps nor blocks; «المعلومات غير صحيحة» (or the older
   * «ليس هو») halts it as «disputed», shown to the moderator and never resolved by the app; enough «نعم» under the
   * family's rule confirms it at once.
   */
  private async voteOnClaim(c: PoolClient, accountId: string, caseId: string,
    v: { subject_account_id: string; target_person_id: string; method: string; required_yes: number; claimed_name: ClaimName & { gender?: 'm' | 'f' }; invite_id: string | null },
    answer: 'yes' | 'dont_know' | 'not_him' | 'info_incorrect'): Promise<{ state: string }> {
    await c.query(`insert into verification_vote (case_id, voter_account_id, answer) values ($1, $2, $3)
                   on conflict (case_id, voter_account_id) do update set answer = excluded.answer, at = now()`, [caseId, accountId, answer]);
    if (answer === 'info_incorrect' || answer === 'not_him') {
      await c.query(`update verification_case set state = 'disputed', paused_reason = 'info_incorrect' where id = $1`, [caseId]);
      return { state: 'disputed' };
    }
    const yes = (await c.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [caseId])).rows[0]!.n;
    if (yes < Math.max(1, v.required_yes)) return { state: 'pending_confirm' };
    const active = await c.query("select 1 from account where id = $1 and status = 'active'", [v.subject_account_id]);
    if (!active.rowCount) {
      await c.query("update verification_case set state = 'withdrawn', closed_at = now() where id = $1", [caseId]);
      return { state: 'withdrawn' };
    }
    if (v.method === 'child_of') await this.confirmChild(c, caseId, v);
    else {
      const person = (await c.query<{ account_id: string | null }>('select account_id from person where id = $1 and removed_at is null for update', [v.target_person_id])).rows[0];
      if (!person || person.account_id) {
        await c.query(`update verification_case set state = 'paused', paused_reason = 'record_has_account' where id = $1`, [caseId]);
        return { state: 'paused' };
      }
      // A personal invitation confirmed by relatives: the account takes this one record (D-071), never a merge.
      await c.query(`update person set account_id = $1, life_status = 'alive' where id = $2`, [v.subject_account_id, v.target_person_id]);
      await c.query(`update verification_case set state = 'verified', closed_at = now() where id = $1`, [caseId]);
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'claim_verified', $2, $3) on conflict do nothing`,
        [v.subject_account_id, `case:${caseId}`, `verified:${caseId}`]);
      if (v.invite_id) {
        const inviter = (await c.query<{ inviter_account_id: string | null }>('select inviter_account_id from invite where id = $1', [v.invite_id])).rows[0]?.inviter_account_id;
        if (inviter) await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'invitee_joined', $2, $3) on conflict (account_id, dedupe_key) do nothing`,
          [inviter, `person:${v.target_person_id}`, `joined:${v.target_person_id}`]);
      }
      await changeSet(c, null, 'claim.verified', { case: caseId, person: v.target_person_id });
      await announceJoin(c, v.target_person_id);
      track(v.subject_account_id, 'member_joined', { via: 'invite_confirm' });
    }
    return { state: 'verified' };
  }

  /** Confirmed: she is placed under her father once; her personal-scope people and relations stay as they are (D-272). */
  private async confirmChild(c: PoolClient, caseId: string, v: { subject_account_id: string; target_person_id: string; claimed_name: ClaimName & { gender?: 'm' | 'f' } }) {
    const mine = await personOfAccount(c, v.subject_account_id);
    await this.checkChildAvailable(c, v.target_person_id, v.claimed_name, mine?.personId);
    const person = await this.attachChild(c, caseId, v.subject_account_id, v.target_person_id, v.claimed_name);
    // A son's own children, added in his personal scope, belong to his father's family by lineage as he now does.
    const group = await lineageGroup(c, person);
    if (group && v.claimed_name.gender !== 'f') {
      await c.query(`insert into membership (person_id, group_id, basis)
                     select ch.person_id, $2, 'lineage' from relation r join person_record f on f.id = r.from_record join person_record ch on ch.id = r.to_record
                      where f.person_id = $1 and r.type = 'PARENT_OF' and r.status = 'confirmed'
                        and not exists (select from membership m where m.person_id = ch.person_id and m.basis = 'lineage')
                     on conflict do nothing`, [person, group]);
    }
    await announceJoin(c, person);
    await c.query(`update verification_case set state = 'verified', closed_at = now() where id = $1`, [caseId]);
    await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'claim_verified', $2, $3) on conflict do nothing`, [v.subject_account_id, `case:${caseId}`, `verified:${caseId}`]);
    track(v.subject_account_id, 'member_joined', { via: 'child_claim' });
  }

  /**
   * GAP-R2 lifecycle, idempotent; also run hourly by MaintenanceService.run(). A wave lasts seven days from its start;
   * an unresolved case then goes to wave 2 (the next three eligible people, never the same ones), and after wave 2 to
   * «expired_unlinked» for the moderator's help. Never a third wave; «disputed» is never touched; nothing is revoked.
   */
  async sweepClaims(now: Date = new Date()): Promise<{ nextWave: number; expiredUnlinked: number }> {
    const { rows: due } = await this.pool.query<{ id: string }>(
      `select id from verification_case where state = 'pending_confirm' and expires_at <= $1 order by expires_at, id`, [now]);
    let nextWave = 0, expiredUnlinked = 0;
    // One short transaction per case: one failure is logged and never rolls back the others.
    for (const { id } of due) {
      try {
        const moved = await tx(this.pool, async c => {
          const v = (await c.query<{ id: string; method: 'child_of' | 'invite_confirm'; target_person_id: string; subject_account_id: string; wave: 1 | 2; family_id: string | null; moderators_only: boolean; claimed_name: ClaimedName; invite_id: string | null }>(
            `select id, method, target_person_id, subject_account_id, wave, family_id, moderators_only, claimed_name, invite_id from verification_case
              where id = $1 and state = 'pending_confirm' and expires_at <= $2 for update skip locked`, [id, now])).rows[0];
          if (!v) return null;
          if (v.wave === 2) {
            await c.query(`update verification_case set state = 'expired_unlinked', closed_at = $2 where id = $1`, [v.id, now]);
            return 'expired' as const;
          }
          await c.query(`update verification_case set wave = 2, expires_at = $2::timestamptz + make_interval(days => $3) where id = $1`, [v.id, now, WAVE_DAYS]);
          const claimant = v.method === 'child_of' ? (await personOfAccount(c, v.subject_account_id))?.personId ?? null : null;
          const inviter = v.invite_id ? (await c.query<{ inviter_account_id: string | null }>('select inviter_account_id from invite where id = $1', [v.invite_id])).rows[0]?.inviter_account_id ?? null : null;
          const sent2 = await askWave(c, this.kinship, { caseId: v.id, method: v.method, target: v.target_person_id, subject: v.subject_account_id,
            gender: v.claimed_name.gender ?? 'm', claimantPerson: claimant, family: v.family_id, moderatorsOnly: v.moderators_only, inviter, wave: 2 });
          if (sent2 === 0) {
            await c.query(`update verification_case set state = 'expired_unlinked', closed_at = $2 where id = $1`, [v.id, now]);
            return 'expired' as const;
          }
          return 'next' as const;
        });
        if (moved === 'next') nextWave++;
        else if (moved === 'expired') expiredUnlinked++;
      } catch (e) {
        log.warn('claim_sweep_failed', { operation: 'claim_sweep' }, e);
      }
    }
    return { nextWave, expiredUnlinked };
  }

  /**
   * The family moderator's view of claims the app does not resolve: «disputed» (shown, never decided by the app) and
   * «expired_unlinked» (moderator assistance within #152). Only his families' cases; the super admin sees all.
   */
  async moderatorQueue(accountId: string, state: 'disputed' | 'expired_unlinked') {
    const { rows: roles } = await this.pool.query<{ role: string; scope_id: string | null }>(
      `select role, scope_id from role_assignment where account_id = $1 and ends is null and starts <= now() and role in ('family_moderator', 'super_admin')`, [accountId]);
    if (!roles.length) throw new ForbiddenException({ error: 'not_moderator' });
    const all = roles.some(r => r.role === 'super_admin');
    const { rows } = await this.pool.query<{ id: string; state: string; claimed_name: ClaimName & { gender?: string }; method: string; target: string; subject: string; opened_at: Date; closed_at: Date | null; family: string | null }>(
      `select c.id, c.state, c.claimed_name, c.method, c.target_person_id as target, c.subject_account_id as subject, c.opened_at, c.closed_at, g.name as family
         from verification_case c left join kin_group g on g.id = c.family_id
        where c.state = $1 and c.method in ('child_of', 'invite_confirm') and ($2 or c.family_id = any($3::uuid[]))
        order by c.opened_at`, [state, all, roles.filter(r => r.role === 'family_moderator').map(r => r.scope_id)]);
    // A woman's typed name is shown only to a moderator who may see it; anyone else reads «كريمة» and the relation.
    const viewer = (await personOfAccount(this.pool, accountId))?.personId ?? null;
    const out = [];
    for (const x of rows) {
      const named = await this.claimantNameVisible(viewer, x);
      out.push({ id: x.id, nasab: named ? nasabOf(x.claimed_name) : HIDDEN_NAME, ...(named ? {} : { relation: x.method === 'child_of' ? 'ابنة' : 'قريبة' }),
        state: x.state, targetId: x.target, family: x.family,
        asChild: x.method === 'child_of', openedAt: x.opened_at.toISOString(), ...(x.closed_at ? { closedAt: x.closed_at.toISOString() } : {}) });
    }
    return out;
  }

  /**
   * F4-04 / GAP-R3: a personal invitation with no safe question falls back to the relatives' confirmation. The account
   * is made now (with its session); the invited person takes it only when the case is confirmed. Asked: the inviter
   * first, then the person's eligible relatives (at most three per wave, same state machine).
   */
  async relativesConfirm(token: string, label: string | null): Promise<{ state: 'pending_confirm'; sessionToken: string }> {
    return tx(this.pool, async c => {
      const i = await this.invites.fallbackTarget(c, token);
      const family = await lineageGroup(c, i.personId);
      const policy = await this.policyFor(c, family);
      const accountId = (await c.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
      const sessionToken = await this.sessions.create(accountId, label, c);
      const n = (await c.query<{ given: string; ancestor_names: string[] | null; family: string | null; gender: 'm' | 'f' }>(
        `select n.given, n.ancestor_names, n.family, p.gender from person_name n join person p on p.id = n.person_id where n.person_id = $1`, [i.personId])).rows[0]!;
      const [father, grandfather] = n.ancestor_names ?? [];
      const claimed = { given: n.given, father, grandfather, family: n.family ?? undefined, gender: n.gender };
      const kin = await this.kinship.engineFor(i.personId);
      const inviterPerson = (await personOfAccount(c, i.inviterAccountId))?.personId;
      const inviteContext: InviteContext = { via: 'personal_invite', inviterRelation: kin && inviterPerson && kin.has(inviterPerson) ? kin.title(i.personId, inviterPerson) : null };
      const { id } = (await c.query<{ id: string }>(
        `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, claimed_name, expires_at, wave,
                                        family_id, policy_mode, moderators_only, invite_context, invite_id)
         values ($1, 'invite_confirm', $2, $3, 'pending_confirm', $4, now() + make_interval(days => $5), 1, $6, $7, $8, $9, $10) returning id`,
        [accountId, i.personId, policy.required, JSON.stringify(claimed), WAVE_DAYS, family, policy.mode, policy.moderatorsOnly, JSON.stringify(inviteContext), i.inviteId])).rows[0]!;
      await this.askWithEmptyFallback(c, { caseId: id, method: 'invite_confirm', target: i.personId, subject: accountId, gender: n.gender,
        claimantPerson: null, family, moderatorsOnly: policy.moderatorsOnly, inviter: i.inviterAccountId });
      return { state: 'pending_confirm' as const, sessionToken };
    });
  }
}

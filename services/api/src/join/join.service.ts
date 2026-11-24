import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import { normalizeName, sameName, suggestFamilySlug, validFamilySlug } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { RateLimiter, type Limit } from '../identity/rate-limit';
import { SessionsService } from '../identity/sessions.service';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { KinshipService } from '../kinship/kinship.service';
import { refreshComponents } from '../kinship/graph';
import { addRelation, changeSet, cleanName, createPerson, lineageGroup, personOfAccount } from '../persons/persons';
import { announceJoin } from '../persons/cross-family-join';
import { createFamilyGroup, familyInviteUrl, familySlugAvailable, readFamilySlug, reserveFamilySlug } from './family';
import { inviteGuide, prompts, questionRelatives, type JoinChallenge, type Question } from './relatives';

// Public invitation and «هذا أنا» (FR-006, FR-008). New claims use family questions.
// Existing cases can still be answered from the inbox.

export const REQUIRED_YES = 2;
const MATCH_LIMIT: Limit = { bucket: 'join:match:ip', max: 20, windowMinutes: 60 };
const START_TREE_LIMIT: Limit = { bucket: 'join:claim:ip', max: 5, windowMinutes: 24 * 60 };
const ANSWER_LIMIT: Limit = { bucket: 'join:answer:person', max: 12, windowMinutes: 24 * 60 };
const ANSWER_IP_LIMIT: Limit = { bucket: 'join:answer:ip', max: 30, windowMinutes: 24 * 60 };
const ATTEMPTS_PER_QUESTION = 2;
const MAX_QUESTIONS = 3;
const bad = (error: string) => new BadRequestException({ error });

export interface ClaimName { given: string; father: string; grandfather?: string; family?: string; ancestors?: string[] }
/** The 4th, 5th… names (above the grandfather) a visitor may be asked for, one at a time (owner's rule, D-094). */
export const MAX_ANCESTORS = 8;
export interface JoinStatus { state: 'none' | 'open' | 'verified' | 'paused' | 'expired' | 'rejected'; name: string | null; yes: number; required: number; asked: boolean; canRetry: boolean; hasPerson: boolean }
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

interface ClaimBody { token?: unknown; family?: unknown; tribe?: unknown; exactTribe?: unknown; name?: unknown; gender?: unknown; ownFamily?: unknown }
interface MatchScope { token?: string; family?: string; tribe?: string; exactTribe?: boolean }
type ClaimedName = ClaimName & { gender?: 'm' | 'f'; returningAccount?: string; returningViaSearch?: boolean; ownFamily?: boolean };
interface ChallengeRow {
  target_person_id: string;
  subject_account_id: string | null;
  claimed_name: ClaimedName;
  questions: Question[];
  attempts: number;
}

function questionView(token: string, questions: Question[], attempts: number): JoinChallenge {
  const index = Math.floor(attempts / ATTEMPTS_PER_QUESTION);
  return { state: 'question', token, attempt: attempts, question: index + 1, total: questions.length, prompt: prompts[questions[index]!] };
}

function readName(n: unknown): ClaimName {
  const c = cleanName(n as Record<string, unknown>);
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
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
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

  private familyMessage(name: string, slug: string) {
    const link = familyInviteUrl(slug);
    return { slug, link, text: `ندعوك للانضمام إلى عائلة ${name} في قُربى. افتح الرابط وابحث عن اسمك في الشجرة: ${link}` };
  }

  async familyInvite(accountId: string, adminGroup?: string) {
    const family = await this.inviteFamily(this.pool, accountId, adminGroup);
    const canEdit = !!adminGroup || !family.invite_slug || family.invite_created_by === accountId;
    const about = canEdit ? (await this.pool.query<{ id: string; body: string }>(
      `select r.id, r.body from knowledge_page k join revision r on r.id = k.current_revision_id
        where k.group_id = $1 and r.hidden_by is null and btrim(r.body) <> ''`, [family.id])).rows[0] ?? null : null;
    return { suggestedSlug: suggestFamilySlug(family.name), invite: family.invite_slug ? this.familyMessage(family.name, family.invite_slug) : null,
      canEdit, about, publishedAbout: family.invite_about_revision_id !== null,
      aboutUpToDate: !!about && about.id === family.invite_about_revision_id };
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
      return this.familyMessage(family.name, saved);
    });
  }

  private async publicLink(token: string): Promise<{ group_id: string | null; component_id: string | null } | null> {
    if (token.startsWith('family:')) {
      const slug = token.slice('family:'.length);
      if (!validFamilySlug(slug)) return null;
      const { rows } = await this.pool.query<{ group_id: string }>(
        `with recursive groups(id, merged_into, archived_at) as (
           select g.id, g.merged_into, g.archived_at from family_invite_name n join kin_group g on g.id = n.group_id where n.slug = lower($1)
           union
           select g.id, g.merged_into, g.archived_at from groups p join kin_group g on g.id = p.merged_into
         ) select id as group_id from groups where merged_into is null and archived_at is null`, [slug]);
      return rows[0] ? { group_id: rows[0].group_id, component_id: null } : null;
    }
    if (!looksLikeToken(token)) return null;
    const r = await this.pool.query<{ group_id: string | null; component_id: string | null; expires_at: Date }>(
      `select i.group_id, i.component_id, i.expires_at from invite i left join kin_group g on g.id = i.group_id
        where i.token_hash = $1 and i.kind = 'public' and i.declined_at is null and g.archived_at is null
          and (i.group_id is not null or exists (select from person p where p.component_id = i.component_id and p.removed_at is null))`, [hashToken(token)]);
    const i = r.rows[0];
    return i && i.expires_at.getTime() > Date.now() ? i : null;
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
    await this.limits.consume(MATCH_LIMIT, ip);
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
    await this.limits.consume(MATCH_LIMIT, ip);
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
      tribe: typeof body?.tribe === 'string' ? body.tribe : undefined,
      exactTribe: body?.exactTribe === true || body?.ownFamily === true,
    };
  }

  /** Step 2: «وجدنا مكانًا محتملًا لك» or not. Says only whether his own typed name matches one place. */
  async match(ip: string, body: ClaimBody): Promise<{ match: 'one' | 'many' | 'none' | 'parent'; ask?: number | null }> {
    await this.limits.consume(MATCH_LIMIT, ip);
    const n = readName(body?.name);
    const scope = this.scopeOf(body);
    const c = await this.candidates(scope, n);
    if (c.length === 1) return { match: 'one' };
    // Not in the tree himself, but his father is: «هل أنت ابن/ابنة فلان؟» (only the names he typed are echoed back).
    if (c.length === 0) return { match: (await this.parents(scope, n)).length === 1 ? 'parent' : 'none' };
    // D-094: several people share the names he typed. Ask for the next name up (3 = grandfather, 4 = the fourth name…),
    // as long as at least two of them have that ancestor recorded; otherwise the names cannot tell them apart.
    const typed = 2 + (n.grandfather ? 1 : 0) + (n.ancestors?.length ?? 0);
    if (typed - 2 >= MAX_ANCESTORS + 1) return { match: 'many', ask: null };
    let deeper = 0;
    for (const id of c) {
      const kin = await this.kinship.engineFor(id);
      let cur: string | undefined = id;
      for (let k = 1; k < typed && cur; k++) cur = kin?.parents(cur).find(p => kin.male(p));
      if (cur && kin?.parents(cur).some(p => kin.male(p))) deeper++;
    }
    return { match: 'many', ask: deeper >= 2 ? typed + 1 : null };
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
    const kin = await this.kinship.engineFor(target);
    if (!kin) return { state: 'invite', guide: null };
    const relatives = questionRelatives(kin, target, asChild);
    const named = await this.relativeNames(this.pool, Object.values(relatives).flat(), n);
    const questions = (Object.keys(relatives) as Question[]).filter(q => relatives[q].some(id => named.has(id))).slice(0, MAX_QUESTIONS);
    if (!questions.length) return { state: 'invite', guide: await inviteGuide(this.pool, kin, target, asChild, mine?.personId) };

    // Bind both search and family-link challenges to the account observed before verification.
    // Neither matching nor opening a challenge discloses saved sign-in methods.
    const returningAccount = !asChild
      ? (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [target])).rows[0]?.account_id
      : null;
    const claimed: ClaimedName = { ...n, ...(asChild ? { gender } : {}), ...(ownFamily ? { ownFamily } : {}),
      ...(returningAccount ? { returningAccount, ...(!scope.token ? { returningViaSearch: true } : {}) } : {}) };
    const token = newToken();
    const claimantKey = hashToken(JSON.stringify([target, accountId ?? ip, asChild ? normalizeName(n.given) : null]));
    const row = (await this.pool.query<Pick<ChallengeRow, 'questions' | 'attempts'>>(
      `insert into join_challenge (token_hash, claimant_key, target_person_id, subject_account_id, claimed_name, questions)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (claimant_key) do update set token_hash = excluded.token_hash,
         claimed_name = excluded.claimed_name,
         questions = case when join_challenge.expires_at <= now() then excluded.questions else join_challenge.questions end,
         attempts = case when join_challenge.expires_at <= now() then 0 else join_challenge.attempts end,
         expires_at = case when join_challenge.expires_at <= now() then excluded.expires_at else join_challenge.expires_at end
       returning questions, attempts`,
      [hashToken(token), claimantKey, target, accountId, JSON.stringify(claimed), questions])).rows[0]!;
    return row.attempts >= row.questions.length * ATTEMPTS_PER_QUESTION
      ? { state: 'invite', guide: await inviteGuide(this.pool, kin, target, asChild, mine?.personId) }
      : questionView(token, row.questions, row.attempts);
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
      if (attempt !== row.attempts) return { result: questionView(token, row.questions, row.attempts), sessionToken: null };
      const relatives = questionRelatives(kin, target, asChild);
      const names = await this.relativeNames(c, relatives[question], n);
      if (![...names.values()].some(given => sameName(given, name))) {
        const attempts = row.attempts + 1;
        await c.query(`update join_challenge set attempts = $2,
          expires_at = case when $2 = cardinality(questions) * $3 then now() + interval '1 day' else expires_at end
          where token_hash = $1`, [key, attempts, ATTEMPTS_PER_QUESTION]);
        if (attempts < row.questions.length * ATTEMPTS_PER_QUESTION) {
          return { result: questionView(token, row.questions, attempts), sessionToken: null };
        }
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
      const { id: caseId } = (await c.query<{ id: string }>(
        `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, claimed_name, closed_at)
         values ($1, $2, $3, 0, 'verified', $4, now()) returning id`,
        [accountId, asChild ? 'child_of' : 'public_match', target, JSON.stringify(n)])).rows[0]!;
      if (n.ownFamily && mine) await this.attachInvitedMember(c, accountId, mine, target, n, asChild, caseId);
      else if (asChild) await this.attachChild(c, caseId, accountId, target, n);
      else {
        await c.query(`update person set account_id = $1, life_status = 'alive' where id = $2`, [accountId, target]);
        await changeSet(c, null, 'claim.verified', { case: caseId, person: target });
      }
      const joined = await personOfAccount(c, accountId);
      if (joined) await announceJoin(c, joined.personId);
      await c.query('delete from join_challenge where token_hash = $1', [key]);
      track(accountId, 'member_joined', { via: asChild ? 'child_claim' : 'claim' });
      return { result: { state: 'verified' }, sessionToken };
    });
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
      await c.query('delete from membership where person_id = $1 and basis = $2', [mine.personId, 'lineage']);
      if (group) await c.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage') on conflict do nothing`, [mine.personId, group]);
      await c.query(`update role_assignment set ends = now() where account_id = $1 and role = 'family_moderator' and ends is null`, [accountId]); // the copy family she started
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
  async start(currentAccount: string | null, ip: string, label: string | null, body: { name?: unknown; family?: unknown; tribe?: unknown; gender?: unknown; ancestors?: unknown; newFamily?: unknown; ownFamily?: unknown }): Promise<{ sessionToken: string | null }> {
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
    const r = await this.pool.query<{ id: string; state: string; claimed_name: ClaimName | null; expires_at: Date | null; attempt: number; required_yes: number }>(
      `select c.id, c.state, c.claimed_name, c.expires_at, c.attempt, c.required_yes from verification_case c
        join person p on p.id = c.target_person_id and p.removed_at is null
        where c.subject_account_id = $1 and c.method in ('public_match', 'child_of') order by c.opened_at desc limit 1`, [accountId]);
    const v = r.rows[0];
    if (!v) return { state: 'none', name: null, yes: 0, required: REQUIRED_YES, asked: false, canRetry: false, hasPerson };
    let state = v.state as JoinStatus['state'];
    if (state === 'open' && v.expires_at && v.expires_at.getTime() < Date.now()) {
      await this.pool.query(`update verification_case set state = 'expired', closed_at = now() where id = $1 and state = 'open'`, [v.id]);
      state = 'expired';
    }
    const yes = (await this.pool.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [v.id])).rows[0]!.n;
    const asked = !!(await this.pool.query('select 1 from verification_ask where case_id = $1 limit 1', [v.id])).rowCount;
    return { state, name: v.claimed_name ? nasabOf(v.claimed_name) : null, yes, required: v.required_yes, asked, canRetry: state === 'expired' && v.attempt < 2, hasPerson };
  }

  /** Requests waiting for this member's answer. Shows what the claimant typed, never other data about him. */
  async pending(accountId: string) {
    const r = await this.pool.query<{ id: string; claimed_name: ClaimName & { gender?: string }; target: string; method: string; asked_at: Date }>(
      `select c.id, c.claimed_name, c.target_person_id as target, c.method, a.asked_at from verification_case c join verification_ask a on a.case_id = c.id
        join person p on p.id = c.target_person_id and p.removed_at is null
        where a.account_id = $1 and c.state = 'open' and c.expires_at > now()
          and not exists (select 1 from verification_vote v where v.case_id = c.id and v.voter_account_id = $1)
        order by c.opened_at`, [accountId]);
    // Owner's note 27 (2026-11-17): the person asked about opens in the tree (for «ابن فلان», his father).
    return r.rows.map(x => ({ id: x.id, nasab: nasabOf(x.claimed_name), father: x.claimed_name.father, given: x.claimed_name.given, targetId: x.target, askedAt: x.asked_at.toISOString(),
      ...(x.method === 'child_of' ? { asChild: true, gender: x.claimed_name.gender === 'f' ? 'f' : 'm' } : {}) }));
  }

  async vote(accountId: string, caseId: string, answer: unknown): Promise<{ state: string }> {
    if (answer !== 'yes' && answer !== 'dont_know' && answer !== 'not_him') throw bad('answer_invalid');
    if (!/^[0-9a-f-]{36}$/.test(caseId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const asked = await c.query('select 1 from verification_ask where case_id = $1 and account_id = $2', [caseId, accountId]);
      if (!asked.rowCount) throw new ForbiddenException({ error: 'not_asked' });
      const v = (await c.query<{ state: string; subject_account_id: string; target_person_id: string; expires_at: Date; method: string; claimed_name: ClaimName & { gender?: 'm' | 'f' } }>(
        'select state, subject_account_id, target_person_id, expires_at, method, claimed_name from verification_case where id = $1 for update', [caseId])).rows[0]!;
      if (v.state !== 'open' || v.expires_at.getTime() < Date.now()) return { state: v.state === 'open' ? 'expired' : v.state };
      const target = (await c.query<{ account_id: string | null }>(
        'select account_id from person where id = $1 and removed_at is null for update', [v.target_person_id])).rows[0];
      const active = await c.query("select 1 from account where id = $1 and status = 'active'", [v.subject_account_id]);
      if (!target || !active.rowCount) {
        await c.query("update verification_case set state = 'expired', closed_at = now() where id = $1", [caseId]);
        return { state: 'expired' };
      }
      await c.query(`insert into verification_vote (case_id, voter_account_id, answer) values ($1, $2, $3)
                     on conflict (case_id, voter_account_id) do update set answer = excluded.answer, at = now()`, [caseId, accountId, answer]);
      if (answer === 'not_him') {
        await c.query(`update verification_case set state = 'paused', paused_reason = 'not_him' where id = $1`, [caseId]);
        return { state: 'paused' };
      }
      const yes = (await c.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [caseId])).rows[0]!.n;
      if (v.method === 'child_of') {
        // Her father's own «نعم» is enough; otherwise two of the relatives asked.
        if (yes < REQUIRED_YES && !(answer === 'yes' && target.account_id === accountId)) return { state: 'open' };
        const mine = await personOfAccount(c, v.subject_account_id);
        await this.checkChildAvailable(c, v.target_person_id, v.claimed_name, mine?.personId);
        const person = await this.attachChild(c, caseId, v.subject_account_id, v.target_person_id, v.claimed_name);
        await announceJoin(c, person);
        await c.query(`update verification_case set state = 'verified', closed_at = now() where id = $1`, [caseId]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'claim_verified', $2, $3) on conflict do nothing`, [v.subject_account_id, `case:${caseId}`, `verified:${caseId}`]);
        track(v.subject_account_id, 'member_joined', { via: 'child_claim' });
        return { state: 'verified', person } as { state: string };
      }
      if (yes < REQUIRED_YES) return { state: 'open' };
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
}


import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import { normalizeName, sameName } from '@qurba/arabic';
import { PG, tx } from '../db/db';
import { appOrigin } from '../identity/mail';
import { RateLimiter, type Limit } from '../identity/rate-limit';
import { SessionsService } from '../identity/sessions.service';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { KinshipService } from '../kinship/kinship.service';
import { addRelation, changeSet, cleanName, createPerson, lineageGroup, personOfAccount } from '../persons/persons';

// Public invitation and «هذا أنا» (FR-006, FR-008, D-071, UX-SPEC §8.2).
// The visitor types his name in separate fields (D-061). If it matches exactly one unregistered person, his closest
// registered relatives (up to ten) are asked «هل تعرف فلانًا؟». Two «نعم» verify him and attach his account to that
// record only (never a merge of trees). One «ليس هو» pauses it for the super admin. He never sees who was asked.
// Nothing private is shown before verification. With no match he starts his own tree.

export const ASK_MAX = 10;
export const REQUIRED_YES = 2;
export const CASE_DAYS = 14;
export const PUBLIC_LINK_DAYS = 30;
const MATCH_LIMIT: Limit = { bucket: 'join:match:ip', max: 20, windowMinutes: 60 };
const CLAIM_LIMIT: Limit = { bucket: 'join:claim:ip', max: 5, windowMinutes: 24 * 60 };
const bad = (error: string) => new BadRequestException({ error });

export interface ClaimName { given: string; father: string; grandfather?: string; family?: string; ancestors?: string[] }
/** The 4th, 5th… names (above the grandfather) a visitor may be asked for, one at a time (owner's rule, D-094). */
export const MAX_ANCESTORS = 8;
export interface JoinStatus { state: 'none' | 'open' | 'verified' | 'paused' | 'expired' | 'rejected'; name: string | null; yes: number; required: number; asked: boolean; canRetry: boolean; hasPerson: boolean }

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
const nasabOf = (n: ClaimName) => [n.given, n.father, n.grandfather, ...(n.ancestors ?? [])].filter(Boolean).join(' بن ');

@Injectable()
export class JoinService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  /** «شارك شجرة العائلة»: a reusable family link (30 days) and a share text with no personal data. */
  async share(accountId: string): Promise<{ link: string; text: string; family: string | null; count: number }> {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const comp = await this.kinship.componentOf(me.personId);
    const group = await lineageGroup(this.pool, me.personId);
    const family = group ? (await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [group])).rows[0]!.name : null;
    const token = newToken();
    await this.pool.query(
      `insert into invite (kind, inviter_account_id, invitee_display_name, token_hash, expires_at, group_id, component_id)
       values ('public', $1, '', $2, now() + make_interval(days => $3), $4, $5)`, [accountId, hashToken(token), PUBLIC_LINK_DAYS, group, comp.component]);
    const count = (await this.pool.query<{ n: number }>('select count(*)::int as n from person where component_id = $1', [comp.component])).rows[0]!.n;
    const link = `${appOrigin()}/join/${token}`;
    const names = count.toLocaleString('ar-SA');
    return { link, family, count, text: `شجرة ${family ? `آل ${family}` : 'عائلتنا'} في قُربى فيها ${names} اسمًا. ابحث عن اسمك وأكمل فرعك: ${link}` };
  }

  private async publicLink(token: string) {
    if (!looksLikeToken(token)) return null;
    const r = await this.pool.query<{ group_id: string | null; component_id: string | null; expires_at: Date }>(
      `select group_id, component_id, expires_at from invite where token_hash = $1 and kind = 'public'`, [hashToken(token)]);
    const i = r.rows[0];
    return i && i.expires_at.getTime() > Date.now() ? i : null;
  }

  /** What a public link shows before anything else: the family's name and size. Nothing personal. */
  async linkInfo(token: string): Promise<{ family: string | null; count: number }> {
    const i = await this.publicLink(token);
    if (!i) throw new NotFoundException({ error: 'link_invalid' });
    const family = i.group_id ? (await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [i.group_id])).rows[0]?.name ?? null : null;
    const count = (await this.pool.query<{ n: number }>('select count(*)::int as n from person where component_id = $1', [i.component_id])).rows[0]!.n;
    return { family, count };
  }

  /** Unregistered living persons whose name, father's name (and grandfather's, when typed) match. */
  /**
   * Saved tribes for «القبيلة» when a family is named (owner's review, D-102): a family is defined by its name AND its
   * tribe (الدخيل من بني خالد ≠ الدخيل من تميم). Names only, no members, so it is safe before sign-in.
   */
  async tribes(ip: string, q: unknown): Promise<string[]> {
    await this.limits.consume(MATCH_LIMIT, ip);
    const k = normalizeName(typeof q === 'string' ? q : '');
    const r = await this.pool.query<{ name: string }>(`select distinct name from kin_group where kind = 'tribe' order by name limit 500`);
    return r.rows.map(x => x.name).filter(n => !k || normalizeName(n).includes(k)).slice(0, 20);
  }

  /** The tribe group for a name, reused when it exists (compared normalised), created otherwise. */
  private async tribeId(c: PoolClient, name: string): Promise<string> {
    const all = (await c.query<{ id: string; name: string }>(`select id, name from kin_group where kind = 'tribe'`)).rows;
    return all.find(t => normalizeName(t.name) === normalizeName(name))?.id
      ?? (await c.query<{ id: string }>(`insert into kin_group (kind, name) values ('tribe', $1) returning id`, [name])).rows[0]!.id;
  }

  private async candidates(scope: { token?: string; family?: string; tribe?: string }, n: ClaimName): Promise<string[]> {
    let components: string[] = [];
    if (scope.token) {
      const i = await this.publicLink(scope.token);
      if (!i?.component_id) throw new NotFoundException({ error: 'link_invalid' });
      components = [i.component_id];
    } else {
      const fam = (scope.family ?? n.family ?? '').trim();
      if (!fam) throw bad('family_required');
      // Families of this name (compared normalised); with a tribe, only the families of that tribe (D-102).
      const r = await this.pool.query<{ component_id: string; name: string; tribe: string | null }>(
        `select distinct p.component_id, g.name, t.name as tribe from kin_group g left join kin_group t on t.id = g.parent_group_id
           join membership m on m.group_id = g.id join person p on p.id = m.person_id
          where g.kind = 'family' and p.component_id is not null`);
      const tribe = (scope.tribe ?? '').trim();
      components = [...new Set(r.rows.filter(x => normalizeName(x.name) === normalizeName(fam) && (!tribe || !x.tribe || normalizeName(x.tribe) === normalizeName(tribe))).map(x => x.component_id))];
    }
    if (!components.length) return [];
    const r = await this.pool.query<{ id: string }>(
      `select p.id from person p join person_name pn on pn.person_id = p.id
        where p.component_id = any($1::uuid[]) and p.account_id is null and p.life_status <> 'deceased' and pn.search_key = $2 limit 200`,
      [components, normalizeName(n.given)]);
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

  /** Step 2: «وجدنا مكانًا محتملًا لك» or not. Says only whether his own typed name matches one place. */
  async match(ip: string, body: { token?: unknown; family?: unknown; tribe?: unknown; name?: unknown }): Promise<{ match: 'one' | 'many' | 'none'; ask?: number | null }> {
    await this.limits.consume(MATCH_LIMIT, ip);
    const n = readName(body?.name);
    const c = await this.candidates({ token: typeof body?.token === 'string' ? body.token : undefined, family: typeof body?.family === 'string' ? body.family : undefined, tribe: typeof body?.tribe === 'string' ? body.tribe : undefined }, n);
    if (c.length <= 1) return { match: c.length === 1 ? 'one' : 'none' };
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

  /** Accounts asked about a claim: up to ten registered relatives of the record, closest first. */
  private async askers(c: PoolClient, target: string, claimant: string): Promise<string[]> {
    const kin = await this.kinship.engineFor(target);
    if (!kin) return [];
    const r = await c.query<{ id: string; account_id: string }>(
      `select p.id, p.account_id from person p join account a on a.id = p.account_id and a.status = 'active'
        where p.component_id = (select component_id from person where id = $1) and p.id <> $1 and p.account_id <> $2`, [target, claimant]);
    return r.rows.map(x => ({ ...x, d: kin.degree(target, x.id) ?? (kin.close(target, x.id) ? 5 : 50) }))
      .sort((a, b) => a.d - b.d).slice(0, ASK_MAX).map(x => x.account_id);
  }

  /**
   * Step 3: the claim. Creates his account and session if he has none (sign-in comes next, D-080), opens the case and asks
   * his relatives in their inbox. A record that already has an account is refused and paused for the super admin.
   */
  async claim(currentAccount: string | null, ip: string, label: string | null, body: { token?: unknown; family?: unknown; tribe?: unknown; name?: unknown }): Promise<{ status: JoinStatus; sessionToken: string | null }> {
    const n = readName(body?.name);
    await this.limits.check(CLAIM_LIMIT, ip);
    const c0 = await this.candidates({ token: typeof body?.token === 'string' ? body.token : undefined, family: typeof body?.family === 'string' ? body.family : undefined, tribe: typeof body?.tribe === 'string' ? body.tribe : undefined }, n);
    if (c0.length !== 1) throw new ConflictException({ error: c0.length ? 'many_matches' : 'no_match' });
    const target = c0[0]!;
    if (currentAccount && (await personOfAccount(this.pool, currentAccount))) throw new ConflictException({ error: 'already_member' });
    await this.limits.consume(CLAIM_LIMIT, ip); // atomic: parallel claims cannot pass the limit
    let sessionToken: string | null = null;
    await tx(this.pool, async c => {
      const t = await c.query<{ account_id: string | null }>('select account_id from person where id = $1 for update', [target]);
      if (t.rows[0]!.account_id) throw new ConflictException({ error: 'already_claimed' });
      let accountId = currentAccount;
      if (accountId) {
        const prev = await c.query<{ n: number }>(`select count(*)::int as n from verification_case where subject_account_id = $1 and target_person_id = $2`, [accountId, target]);
        if (prev.rows[0]!.n >= 2) throw new ConflictException({ error: 'no_more_retries' }); // he can retry once (FR-006)
        const open = await c.query(`select 1 from verification_case where subject_account_id = $1 and state = 'open'`, [accountId]);
        if (open.rowCount) throw new ConflictException({ error: 'claim_open' });
      } else {
        accountId = (await c.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
        sessionToken = await this.sessions.create(accountId, label, c);
      }
      const others = await c.query(`select 1 from verification_case where target_person_id = $1 and state = 'open'`, [target]);
      if (others.rowCount) throw new ConflictException({ error: 'claim_pending_by_other' });
      const prev = await c.query<{ n: number }>(`select count(*)::int as n from verification_case where subject_account_id = $1 and target_person_id = $2`, [accountId, target]);
      const cs = await c.query<{ id: string }>(
        `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, claimed_name, expires_at, attempt)
         values ($1, 'public_match', $2, $3, 'open', $4, now() + make_interval(days => $5), $6) returning id`,
        [accountId, target, REQUIRED_YES, JSON.stringify(n), CASE_DAYS, prev.rows[0]!.n + 1]);
      for (const a of await this.askers(c, target, accountId)) {
        await c.query('insert into verification_ask (case_id, account_id) values ($1, $2)', [cs.rows[0]!.id, a]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'verify_claim', $2, $3) on conflict do nothing`,
          [a, `case:${cs.rows[0]!.id}`, `ask:${cs.rows[0]!.id}`]);
      }
      currentAccount = accountId;
    });
    track(currentAccount, 'claim_started');
    return { status: await this.status(currentAccount!), sessionToken };
  }

  /** No match: «ابدأ شجرتك الآن». He, his father and grandfather (and more ancestors) become a new tree he can grow. */
  async start(currentAccount: string | null, ip: string, label: string | null, body: { name?: unknown; family?: unknown; tribe?: unknown; gender?: unknown; ancestors?: unknown }): Promise<{ sessionToken: string | null }> {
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
    if (currentAccount && (await personOfAccount(this.pool, currentAccount))) throw new ConflictException({ error: 'already_member' });
    await this.limits.consume(CLAIM_LIMIT, ip);
    let sessionToken: string | null = null;
    await tx(this.pool, async c => {
      let accountId = currentAccount;
      if (!accountId) {
        accountId = (await c.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
        sessionToken = await this.sessions.create(accountId, label, c);
      }
      const tribe = typeof body?.tribe === 'string' ? body.tribe.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
      const tribeId = tribe ? await this.tribeId(c, tribe) : null; // a saved tribe is reused, never duplicated
      const group = (await c.query<{ id: string }>(`insert into kin_group (kind, name, parent_group_id) values ('family', $1, $2) returning id`, [family, tribeId])).rows[0]!.id;
      // D-085: the member who creates the family in Qurba is its first content moderator.
      await c.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [accountId, group]);
      const cs = await changeSet(c, accountId, 'join.start_tree', { family });
      const chain = [n.given, n.father, n.grandfather, ...more].filter((x): x is string => !!x);
      let child: { personId: string; recordId: string } | null = null;
      for (let i = 0; i < chain.length; i++) {
        const p = await createPerson(c, { name: { given: chain[i]!, family }, gender: i === 0 ? gender : 'm', life: i === 0 ? 'alive' : 'unknown', createdBy: accountId, groupId: group });
        if (i === 0) await c.query('update person set account_id = $1 where id = $2', [accountId, p.personId]);
        if (child) await addRelation(c, 'PARENT_OF', p.recordId, child.recordId, 'confirmed', accountId, cs);
        child = p;
      }
      track(accountId, 'tree_started', { names: chain.length });
    });
    return { sessionToken };
  }

  async status(accountId: string): Promise<JoinStatus> {
    const hasPerson = !!(await personOfAccount(this.pool, accountId));
    const r = await this.pool.query<{ id: string; state: string; claimed_name: ClaimName | null; expires_at: Date | null; attempt: number }>(
      `select id, state, claimed_name, expires_at, attempt from verification_case where subject_account_id = $1 and method = 'public_match' order by opened_at desc limit 1`, [accountId]);
    const v = r.rows[0];
    if (!v) return { state: 'none', name: null, yes: 0, required: REQUIRED_YES, asked: false, canRetry: false, hasPerson };
    let state = v.state as JoinStatus['state'];
    if (state === 'open' && v.expires_at && v.expires_at.getTime() < Date.now()) {
      await this.pool.query(`update verification_case set state = 'expired', closed_at = now() where id = $1 and state = 'open'`, [v.id]);
      state = 'expired';
    }
    const yes = (await this.pool.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [v.id])).rows[0]!.n;
    const asked = !!(await this.pool.query('select 1 from verification_ask where case_id = $1 limit 1', [v.id])).rowCount;
    return { state, name: v.claimed_name ? nasabOf(v.claimed_name) : null, yes, required: REQUIRED_YES, asked, canRetry: state === 'expired' && v.attempt < 2, hasPerson };
  }

  /** Requests waiting for this member's answer. Shows what the claimant typed, never other data about him. */
  async pending(accountId: string) {
    const r = await this.pool.query<{ id: string; claimed_name: ClaimName; target: string }>(
      `select c.id, c.claimed_name, c.target_person_id as target from verification_case c join verification_ask a on a.case_id = c.id
        where a.account_id = $1 and c.state = 'open' and c.expires_at > now()
          and not exists (select 1 from verification_vote v where v.case_id = c.id and v.voter_account_id = $1)
        order by c.opened_at`, [accountId]);
    return r.rows.map(x => ({ id: x.id, nasab: nasabOf(x.claimed_name), father: x.claimed_name.father, given: x.claimed_name.given }));
  }

  async vote(accountId: string, caseId: string, answer: unknown): Promise<{ state: string }> {
    if (answer !== 'yes' && answer !== 'dont_know' && answer !== 'not_him') throw bad('answer_invalid');
    if (!/^[0-9a-f-]{36}$/.test(caseId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const asked = await c.query('select 1 from verification_ask where case_id = $1 and account_id = $2', [caseId, accountId]);
      if (!asked.rowCount) throw new ForbiddenException({ error: 'not_asked' });
      const v = (await c.query<{ state: string; subject_account_id: string; target_person_id: string; expires_at: Date }>(
        'select state, subject_account_id, target_person_id, expires_at from verification_case where id = $1 for update', [caseId])).rows[0]!;
      if (v.state !== 'open' || v.expires_at.getTime() < Date.now()) return { state: v.state === 'open' ? 'expired' : v.state };
      await c.query(`insert into verification_vote (case_id, voter_account_id, answer) values ($1, $2, $3)
                     on conflict (case_id, voter_account_id) do update set answer = excluded.answer, at = now()`, [caseId, accountId, answer]);
      if (answer === 'not_him') {
        await c.query(`update verification_case set state = 'paused', paused_reason = 'not_him' where id = $1`, [caseId]);
        return { state: 'paused' };
      }
      const yes = (await c.query<{ n: number }>(`select count(*)::int as n from verification_vote where case_id = $1 and answer = 'yes'`, [caseId])).rows[0]!.n;
      if (yes < REQUIRED_YES) return { state: 'open' };
      const t = await c.query<{ account_id: string | null }>('select account_id from person where id = $1 for update', [v.target_person_id]);
      if (t.rows[0]!.account_id) { await c.query(`update verification_case set state = 'paused', paused_reason = 'record_has_account' where id = $1`, [caseId]); return { state: 'paused' }; }
      // Attach the account to this one record (D-071): never a merge.
      await c.query(`update person set account_id = $1, life_status = 'alive' where id = $2`, [v.subject_account_id, v.target_person_id]);
      await c.query(`update verification_case set state = 'verified', closed_at = now() where id = $1`, [caseId]);
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'claim_verified', $2, $3) on conflict do nothing`,
        [v.subject_account_id, `case:${caseId}`, `verified:${caseId}`]);
      await changeSet(c, null, 'claim.verified', { case: caseId, person: v.target_person_id });
      track(v.subject_account_id, 'member_joined', { via: 'claim' });
      return { state: 'verified' };
    });
  }
}

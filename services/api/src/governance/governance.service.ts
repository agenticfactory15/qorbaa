import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import type { Kinship } from '@qurba/kinship';
import { hiddenFrom } from '../policy/presence';
import { assertEditAllowed, EditNotAllowed } from '../moderation/edit-restriction';
import { runOperation } from '../observability/context';
import { log } from '../observability/log';
import { APPROVAL_RANK, buildRules, CATEGORIES, complete, modeOf, TEMPLATES, type Approval, type Category, type Mode, type Rules, type Scope } from './policy';

// The one decision point of family governance (#152, FAMILY-GOVERNANCE-152-DESIGN §3). A tree write asks gate() with
// the effects it computed on the server; the answer is «go ahead», «out of your scope», or a request that waits for
// approval. Approved requests run through the same service method again, as their author, under the policy version
// they were filed with: every other check (access, privacy D-101, #147 restrictions, the data's current state) runs
// again at that moment, and the method's own transaction makes the work all or nothing.

type Db = Pool | PoolClient;
/** `family`: the family the effect belongs to when it is not the person's own (a family page, its events, its chat link). */
type LocalDecision = 'new_son' | 'new_daughter';
export interface Effect { category: Category; target: string; family?: string; decision?: { family: string; action: LocalDecision } }
export interface Pending { pending: { id: string; approval: Approval; category: Category } }
type Executor = (author: string, args: unknown[]) => Promise<unknown>;
interface FamilyNeed { family: string; version: number; approval: Approval; category: Category; scope: Scope; decision?: LocalDecision | LocalDecision[]; clarifiedAt?: string; contextChanged?: boolean }
interface RecordedVote { account_id: string; answer: string; at: Date; reviewed: string[] | null }
interface Running { requestId: string; op: string; families: FamilyNeed[] }

const ID = /^[0-9a-f-]{36}$/;
const OUTCOME_UNCONFIRMED = 'execution_outcome_unconfirmed';
const running = new AsyncLocalStorage<Running>();

export const MODE_LABEL: Record<Mode, string> = { flexible: 'مرنة', balanced: 'متوازنة', conservative: 'محافظة', custom: 'مخصص' };

@Injectable()
export class GovernanceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(GovernanceService.name);
  private readonly executors = new Map<string, Executor>();
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  onApplicationBootstrap(): void {
    void runOperation('governance_resume', () => this.resumeQueuedExecutions()).catch(e => {
      this.logger.warn('Could not resume queued governance decisions at startup');
      log.error('governance_resume_failed', { operation: 'governance_resume' }, e);
    });
  }

  private async resumeQueuedExecutions(): Promise<void> {
    const schema = await this.pool.query<{ requests: string | null }>("select to_regclass('gov_request')::text as requests");
    if (!schema.rows[0]?.requests) return;
    const { rows } = await this.pool.query<{ id: string }>(
      "select id from gov_request where state = 'executing' and (execution_queued or execution_receipt) order by created_at, id",
    );
    for (const { id } of rows) await this.execute(id);
  }

  /** A service registers how one of its operations is run again once approved. */
  register(op: string, fn: Executor): void { this.executors.set(op, fn); }

  // ── Policy ────────────────────────────────────────────────────────────────────────────────────────────────────

  async policy(c: Db, family: string): Promise<{ version: number; mode: Mode; rules: Rules }> {
    const r = (await c.query<{ version: number; mode: Mode; rules: Rules }>(
      'select version, mode, rules from family_policy where family_id = $1 order by version desc limit 1', [family])).rows[0];
    return r ? { ...r, rules: complete(r.mode, r.rules) } : { version: 0, mode: 'flexible', rules: TEMPLATES.flexible };
  }

  private async rulesAt(c: Db, family: string, version: number): Promise<Rules> {
    if (version === 0) return TEMPLATES.flexible;
    const r = (await c.query<{ rules: Rules; mode: string }>('select rules, mode from family_policy where family_id = $1 and version = $2', [family, version])).rows[0];
    if (!r) throw new ConflictException({ error: 'policy_missing' });
    return complete(r.mode, r.rules);
  }

  /** The implicit «مرنة» of a family with no saved policy is written as version 1 before a request refers to it. */
  private async pinVersion(c: PoolClient, family: string): Promise<number> {
    const p = await this.policy(c, family);
    if (p.version > 0) return p.version;
    await c.query(`insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'flexible', $2) on conflict do nothing`, [family, JSON.stringify(TEMPLATES.flexible)]);
    return 1;
  }

  async isModerator(c: Db, account: string, family: string): Promise<boolean> {
    return !!(await c.query(
      `select 1 from role_assignment where account_id = $1 and ends is null and starts <= now()
          and (role = 'super_admin' or (role = 'family_moderator' and scope_id = $2)) limit 1`, [account, family])).rowCount;
  }

  /**
   * Who approves for this family and category. Direct help (D-219, #152 §4): the fund's authorized treasurer approves
   * publishing; only when the family has no active treasurer does the moderator review it, for publishing only.
   */
  async approves(c: Db, account: string, family: string, category: Category): Promise<boolean> {
    if (category === 'direct_help') {
      const tr = (await c.query<{ account_id: string }>(
        `select ra.account_id from fund f join role_assignment ra on ra.scope_id = f.id and ra.role = 'fund_treasurer' and ra.ends is null and ra.starts <= now()
          where f.group_id = $1 and f.status = 'enabled'`, [family])).rows.map(x => x.account_id);
      if (tr.length) return tr.includes(account);
    }
    return this.isModerator(c, account, family);
  }

  /** «إعدادات العائلة»: the moderator of this family or the super admin. */
  async settings(account: string, family: string) {
    if (!ID.test(family)) throw new NotFoundException({ error: 'not_found' });
    const g = (await this.pool.query<{ name: string }>(`select name from kin_group where id = $1 and kind = 'family'`, [family])).rows[0];
    if (!g) throw new NotFoundException({ error: 'not_found' });
    const can = await this.isModerator(this.pool, account, family);
    const member = can || !!(await this.pool.query(
      `select 1 from membership m join person p on p.id = m.person_id where p.account_id = $1 and m.group_id = $2 and m.status = 'active'`, [account, family])).rowCount;
    if (!member) throw new NotFoundException({ error: 'not_found' });
    const p = await this.policy(this.pool, family);
    return { family, name: g.name, mode: p.mode, modeLabel: MODE_LABEL[p.mode], version: p.version, rules: p.rules, canEdit: can, templates: TEMPLATES };
  }

  async saveSettings(account: string, family: string, b: Record<string, unknown>) {
    if (!ID.test(family)) throw new NotFoundException({ error: 'not_found' });
    const built = buildRules(b.mode ?? b.base, b.rules);
    if ('error' in built) throw new BadRequestException({ error: built.error });
    await tx(this.pool, async c => {
      if (!(await this.isModerator(c, account, family))) throw new ForbiddenException({ error: 'not_moderator' });
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`policy:${family}`]);
      const cur = await this.policy(c, family);
      // D-299: with several moderators a save names the version it was made from; another moderator's save in between is refused, not overwritten.
      if (b.expectedVersion !== undefined && b.expectedVersion !== cur.version) throw new ConflictException({ error: 'policy_changed', version: cur.version });
      const mode = modeOf(built);
      if (cur.version > 0 && JSON.stringify(cur.rules) === JSON.stringify(built)) return;
      await c.query('insert into family_policy (family_id, version, mode, rules, author_account_id) values ($1, $2, $3, $4, $5)',
        [family, cur.version + 1, mode, JSON.stringify(built), account]);
      await c.query('insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, $2, $3, $4)',
        [account, 'governance.policy', `group:${family}`, JSON.stringify({ from: cur.mode, to: mode, version: cur.version + 1 })]);
    });
    return this.settings(account, family);
  }

  // ── The decision ──────────────────────────────────────────────────────────────────────────────────────────────

  /** The families an effect reaches: every active family of the person, else the families he is attached to. */
  async familiesOf(c: Db, person: string): Promise<string[]> {
    const r = await c.query<{ id: string }>(
      `select g.id from membership m join kin_group g on g.id = m.group_id and g.kind = 'family' and g.merged_into is null
        where m.person_id = $1 and m.status = 'active'
       union select family_id from person_family_link where person_id = $1`, [person]);
    return [...new Set(r.rows.map(x => x.id))];
  }

  private inScope(kin: Kinship | null, me: string, target: string, scope: Scope): boolean {
    if (me === target) return true;
    if (!kin) return false;
    const d = kin.degree(me, target);
    switch (scope) {
      case 'SELF': return false;
      case 'DEGREE_1': return d !== null && d <= 1;
      case 'DEGREE_2': return d !== null && d <= 2;
      case 'CLOSE': return kin.close(me, target);
      // «الجميع» are the family's eligible members; the calling service has already required that the actor may see
      // and edit this person (a verified relative, D-101), which is that boundary.
      case 'ALL': return true;
      case 'MODERATOR': return false;
    }
  }

  /**
   * Called by a tree write before it does anything. Returns null to go ahead, or the request it filed. Throws when the
   * actor is outside the scope of any rule involved. A moderator (or the super admin) acts directly in his family.
   */
  async gate(actor: string, op: string, args: unknown[], effects: Effect[], summary: Record<string, unknown>, inTx?: PoolClient): Promise<Pending | null> {
    if (!effects.length) return null;
    const ctx = running.getStore();
    const me = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [actor])).rows[0]?.id;
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(me);
    if (ctx && ctx.op === op) {
      // Running an approved request: the author must still be within the scope of the version it was filed under.
      for (const f of ctx.families) {
        const rules = await this.rulesAt(this.pool, f.family, f.version);
        for (const e of effects) {
          let fams = e.family ? [e.family] : await this.familiesOf(this.pool, e.target);
          if (!fams.length) fams = await this.familiesOf(this.pool, me); // same fallback as at submission
          if (!fams.includes(f.family)) continue;
          if (!(await this.isModerator(this.pool, actor, f.family)) && !this.inScope(kin, me, e.target, rules[e.category].scope)) throw new ForbiddenException({ error: 'governance_scope' });
          // An effect whose category needs a stricter tier than the one this request was approved under is not covered
          // (same-family escalation); a moderator-level approver acts directly and is not subject to it.
          if (APPROVAL_RANK[rules[e.category].approval] > APPROVAL_RANK[f.approval] && !(await this.approves(this.pool, actor, f.family, e.category))) throw new ForbiddenException({ error: 'governance_stale' });
        }
      }
      // #175: the approval covers the whole effect it was filed for. An effect that now also reaches a family the request
      // was not filed for (the data changed after approval) is not covered: it runs only if that family would let this
      // author act directly. Otherwise it stays nonapplicable, with a generic code and nothing written.
      for (const e of effects) {
        let fams = e.family ? [e.family] : await this.familiesOf(this.pool, e.target);
        if (!fams.length) fams = await this.familiesOf(this.pool, me);
        for (const family of fams) {
          if (ctx.families.some(f => f.family === family)) continue;
          if (await this.approves(this.pool, actor, family, e.category)) continue;
          const rule = (await this.policy(this.pool, family)).rules[e.category];
          if (!this.inScope(kin, me, e.target, rule.scope) || rule.approval !== 'DIRECT') throw new ForbiddenException({ error: 'governance_stale' });
        }
      }
      return null;
    }
    const { needs } = await this.plan(actor, me, kin, effects, inTx);
    const key = createHash('sha256').update(JSON.stringify([op, args], (k, v) => (k === 'sealedRef' ? undefined : v))).digest('hex');
    const target = effects[0]!.target;
    const within = <T>(fn: (c: PoolClient) => Promise<T>) => (inTx ? fn(inTx) : tx(this.pool, fn));
    return within(async c => {
      const same = (await c.query<{ id: string; approval: Approval; category: Category; state: string; families: FamilyNeed[]; same_preview: boolean }>(
        `select id, approval, category, state, families, (summary = $3::jsonb and target_person_id = $4) as same_preview
           from gov_request where author_account_id = $1 and idempotency_key = $2 and state in ('pending', 'executing') for update`,
        [actor, key, JSON.stringify(summary), target])).rows[0];
      if (same) {
        if (same.state === 'pending' && !same.families.some(n => n.contextChanged)) {
          if (same.same_preview) {
            await this.clarify(c, same.id, actor, target, kin, same.families, needs);
          } else {
            // The submitted input is identical but the authoritative preview changed. Preserve the old
            // request/votes and require a separately filed decision; do not silently replace their subject.
            const held = same.families.map(n => ({ ...n, contextChanged: true }));
            await c.query('update gov_request set families = $2 where id = $1', [same.id, JSON.stringify(held)]);
            await c.query(`insert into audit_log (actor_account_id, action, object_ref)
              values ($1, 'governance.context_changed', $2)`, [actor, `gov:${same.id}`]);
          }
        }
        return { pending: { id: same.id, approval: same.approval, category: same.category } };
      }
      if (!needs.length) return null;
      for (const n of needs) n.version = n.version || await this.pinVersion(c, n.family);
      const strictest = needs.reduce((a, b) => (APPROVAL_RANK[b.approval] > APPROVAL_RANK[a.approval] ? b : a));
      const r = await c.query<{ id: string }>(
        `insert into gov_request (family_id, policy_version, families, category, approval, op, args, target_person_id, summary, author_account_id, idempotency_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
        [strictest.family, strictest.version, JSON.stringify(needs), strictest.category, strictest.approval, op, JSON.stringify(args), target, JSON.stringify(summary), actor, key]);
      const rid = r.rows[0]!.id;
      for (const a of await this.notifyList(c, needs, target, actor, kin)) {
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'gov_request', $2, $3) on conflict do nothing`, [a, `gov:${rid}`, `gov:${rid}`]);
      }
      return { pending: { id: rid, approval: strictest.approval, category: strictest.category } };
    });
  }

  /**
   * The approvals a tree write would need, without filing anything (WP2 preview, contract C2). It applies the same
   * restriction and scope checks as gate() and throws the same refusals; it only reads.
   */
  async plan(actor: string, me: string, kin: Kinship | null, effects: Effect[], inTx?: PoolClient): Promise<{ needs: FamilyNeed[] }> {
    // #147 at submission too: a restricted member gets the same generic refusal, never a request (§1 order of rules).
    const tree = effects.filter(e => e.category !== 'content'); // #147 restricts tree edits; content has its own reports and hiding
    const ownData = tree.every(e => ['facts', 'status_first', 'status_sensitive', 'name_paternal', 'name_completion'].includes(e.category));
    if (tree.length) await assertEditAllowed(inTx ?? this.pool, actor, [...new Set(tree.map(e => e.target))].map(personId => ({ personId })), { relational: !ownData });
    const needs: FamilyNeed[] = [];
    const perFamily = new Map<string, (LocalDecision | undefined)[]>();
    for (const e of effects) {
      let fams = e.family ? [e.family] : await this.familiesOf(this.pool, e.target);
      if (!fams.length) fams = await this.familiesOf(this.pool, me);
      for (const family of fams) {
        const local = perFamily.get(family) ?? [];
        local.push(e.decision?.family === family ? e.decision.action : undefined);
        perFamily.set(family, local);
        if (await this.approves(this.pool, actor, family, e.category)) continue; // D-216: who can approve acts directly in his scope
        const p = await this.policy(this.pool, family);
        const rule = p.rules[e.category];
        if (!this.inScope(kin, me, e.target, rule.scope)) throw new ForbiddenException({ error: 'governance_scope', category: e.category });
        if (rule.approval === 'DIRECT') continue;
        const prev = needs.find(n => n.family === family);
        if (!prev) needs.push({ family, version: p.version, approval: rule.approval, category: e.category, scope: rule.scope });
        else if (APPROVAL_RANK[rule.approval] > APPROVAL_RANK[prev.approval]) Object.assign(prev, { approval: rule.approval, category: e.category, scope: rule.scope });
      }
    }
    // Persist only complete, producer-attributed context. Global summary text is never used to build it.
    for (const need of needs) {
      const local = perFamily.get(need.family);
      if (local?.length && local.every((d): d is LocalDecision => !!d)) need.decision = local.length === 1 ? local[0] : local;
    }
    return { needs };
  }

  /** Whether a tree write by this actor would be filed for approval instead of applied (read-only). */
  async wouldGate(actor: string, effects: Effect[], inTx?: PoolClient): Promise<boolean> {
    if (!effects.length) return false;
    const me = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [actor])).rows[0]?.id;
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(me);
    return (await this.plan(actor, me, kin, effects, inTx)).needs.length > 0;
  }

  /** Re-submitting the unchanged action can supply missing provenance, never replace its pinned policy or votes. */
  private async clarify(c: PoolClient, id: string, actor: string, target: string, kin: Kinship | null, pinned: FamilyNeed[], computed: FamilyNeed[]) {
    const exact = (need: FamilyNeed) => computed.find(n => n.family === need.family && n.version === need.version
      && n.category === need.category && n.approval === need.approval && n.scope === need.scope);
    if (pinned.length !== computed.length || !pinned.every(n => exact(n) && (!n.decision
      || JSON.stringify(n.decision) === JSON.stringify(exact(n)?.decision)))) return;
    const clarifiedAt = (await c.query<{ at: Date }>('select clock_timestamp() as at')).rows[0]!.at.toISOString();
    const names: string[] = [];
    const families = pinned.map(n => {
      const decision = exact(n)?.decision;
      if (n.decision || !decision) return n;
      names.push(n.family);
      return { ...n, decision, clarifiedAt };
    });
    if (!names.length) return;
    await c.query('update gov_request set families = $2 where id = $1', [id, JSON.stringify(families)]);
    await c.query(`insert into audit_log (actor_account_id, action, object_ref, detail)
      values ($1, 'governance.context_clarified', $2, $3)`, [actor, `gov:${id}`, JSON.stringify({ families: names })]);
    const req = { families, target_person_id: target, author_account_id: actor };
    for (const account of await this.notifyList(c, families.filter(n => names.includes(n.family)), target, actor, kin)) {
      const scope = await this.reviewScope(c, account, req);
      if (scope.summary.action === 'family_scope' && !scope.full) continue;
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key)
        values ($1, 'gov_request', $2, $3) on conflict do nothing`, [account, `gov:${id}`, `gov-context:${id}:${clarifiedAt}`]);
    }
  }

  /**
   * D-219: family content (posts, memories, the family page and its events, chat links, gatherings, an unregistered
   * person's biography) is published directly in «مرنة» and after the moderator's approval in «متوازنة» and «محافظة».
   * The current version stays while an edit waits. `family` is given for a family page; otherwise the content belongs to
   * the families of `person` (default: the author himself). Pages of a tribe or a branch are not governed here.
   */
  async gateContent(actor: string, op: string, args: unknown[], where: { family?: string; person?: string }, summary: Record<string, unknown>, inTx?: PoolClient): Promise<Pending | null> {
    if (where.family) {
      const k = (await this.pool.query<{ kind: string }>('select kind from kin_group where id = $1', [where.family])).rows[0]?.kind;
      if (k !== 'family') return null;
    }
    const me = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [actor])).rows[0]?.id;
    if (!me) return null;
    return this.gate(actor, op, args, [{ category: 'content', target: where.person ?? me, ...(where.family ? { family: where.family } : {}) }], summary, inTx);
  }

  /** Who is told: the moderators, and for «قريبان» the close relatives of the person who may approve (not everyone). */
  private async notifyList(c: Db, needs: FamilyNeed[], target: string, author: string, kin: Kinship | null): Promise<string[]> {
    const out = new Set<string>();
    for (const n of needs) {
      const tr = n.category === 'direct_help' ? (await c.query<{ account_id: string }>(
        `select ra.account_id from fund f join role_assignment ra on ra.scope_id = f.id and ra.role = 'fund_treasurer' and ra.ends is null
          where f.group_id = $1 and f.status = 'enabled'`, [n.family])).rows : [];
      const mods = tr.length ? tr : (await c.query<{ account_id: string }>(`select account_id from role_assignment where role = 'family_moderator' and scope_id = $1 and ends is null`, [n.family])).rows;
      mods.forEach(x => out.add(x.account_id));
      if (n.approval === 'TWO_RELATIVES') {
        for (const v of await this.memberVoters(c, n, target, author, kin)) if (kin?.close(target, v.person) || v.person === target) out.add(v.account);
      }
    }
    out.delete(author);
    return [...out];
  }

  /** The members of this family who may approve under «قريبان»: within the rule's scope of the person, not the author. */
  private async memberVoters(c: Db, n: FamilyNeed, target: string, author: string, kin: Kinship | null): Promise<{ account: string; person: string }[]> {
    const r = await c.query<{ account_id: string; person_id: string }>(
      `select p.account_id, p.id as person_id from membership m join person p on p.id = m.person_id join account a on a.id = p.account_id and a.status = 'active'
        where m.group_id = $1 and m.status = 'active' and p.account_id <> $2`, [n.family, author]);
    return r.rows.filter(x => x.person_id === target || (kin ? this.inScope(kin, x.person_id, target, n.scope === 'ALL' ? 'ALL' : n.scope) : false))
      .map(x => ({ account: x.account_id, person: x.person_id }));
  }

  // ── Requests: mine, to approve, vote, withdraw ────────────────────────────────────────────────────────────────

  private async need(c: Db, id: string) {
    const r = (await c.query<{ id: string; families: FamilyNeed[]; target_person_id: string; author_account_id: string; state: string; op: string; args: unknown[] }>(
      'select id, families, target_person_id, author_account_id, state, op, args from gov_request where id = $1', [id])).rows[0];
    if (!r) throw new NotFoundException({ error: 'not_found' });
    return r;
  }

  private async recordedVotes(c: Db, id: string): Promise<RecordedVote[]> {
    return (await c.query<RecordedVote>(
      `select v.account_id, v.answer, v.at, (
         select a.detail->'families' from audit_log a
         where a.actor_account_id = v.account_id and a.action = 'governance.vote'
           and a.object_ref = 'gov:' || v.request_id and a.at = v.at
         order by a.id desc limit 1
       ) as reviewed from gov_vote v where v.request_id = $1`, [id],
    )).rows;
  }

  /** Where each family stands: approved by its moderator, or by enough eligible relatives who still qualify now. */
  private async progress(c: Db, req: { id: string; families: FamilyNeed[]; target_person_id: string; author_account_id: string }, existingVotes?: RecordedVote[]) {
    const votes = req.families.some(n => n.contextChanged)
      ? [] : (existingVotes ?? await this.recordedVotes(c, req.id));
    const kin = await this.kinship.engineFor(req.target_person_id);
    const out: { family: string; approval: Approval; yes: number; need: number; done: boolean; escalated: boolean }[] = [];
    for (const n of req.families) {
      const localVotes = votes.filter(v => this.voteAppliesToFamily(v, n, req.families));
      let mod = false;
      for (const v of localVotes) if (v.answer === 'yes' && v.account_id !== req.author_account_id && await this.approves(c, v.account_id, n.family, n.category)) mod = true;
      if (n.approval === 'MODERATOR_APPROVAL') { out.push({ family: n.family, approval: n.approval, yes: mod ? 1 : 0, need: 1, done: mod, escalated: false }); continue; }
      const eligible = new Set((await this.memberVoters(c, n, req.target_person_id, req.author_account_id, kin)).map(x => x.account));
      const yes = localVotes.filter(v => v.answer === 'yes' && eligible.has(v.account_id)).length;
      const escalated = eligible.size < 2; // too few relatives: the moderator approves (§1 «TWO_RELATIVES»)
      out.push({ family: n.family, approval: n.approval, yes: mod ? 2 : yes, need: 2, done: mod || (!escalated && yes >= 2), escalated });
    }
    return out;
  }

  private async mayVoteForFamily(c: Db, account: string, req: { target_person_id: string; author_account_id: string }, need: FamilyNeed, kin: Kinship | null): Promise<boolean> {
    if (await this.approves(c, account, need.family, need.category)) return true;
    return need.approval === 'TWO_RELATIVES'
      && (await this.memberVoters(c, need, req.target_person_id, req.author_account_id, kin)).some(v => v.account === account);
  }

  private async reviewScope(c: Db, account: string, req: { families: FamilyNeed[]; target_person_id: string; author_account_id: string }) {
    const families: FamilyNeed[] = [];
    if (account !== req.author_account_id) {
      const kin = await this.kinship.engineFor(req.target_person_id);
      for (const need of req.families) if (await this.mayVoteForFamily(c, account, req, need, kin)) families.push(need);
    }
    const full = families.length > 0 && families.length === req.families.length;
    const decisions = families.length > 0 && families.every(n => n.decision)
      ? families.flatMap(n => n.decision ?? []) : [];
    const local = decisions.every(d => d === 'new_son' || d === 'new_daughter') ? decisions : [];
    const summary = local.length > 1 ? { action: 'family_scope_compound', localActions: local }
      : local[0] === 'new_son' ? { action: 'family_scope_new_son' }
        : local[0] === 'new_daughter' ? { action: 'family_scope_new_daughter' }
          : { action: 'family_scope' };
    const canDecide = !req.families.some(n => n.contextChanged) && (full || summary.action !== 'family_scope');
    return { families, full, summary, canDecide };
  }

  private voteAppliesToFamily(vote: RecordedVote, need: FamilyNeed, pinned: FamilyNeed[]): boolean {
    // A single pinned family supplies unambiguous legacy scope. Mixed requests need vote-time evidence.
    const reviewed = vote.reviewed;
    if (reviewed === null) return pinned.length === 1;
    if (!reviewed.includes(need.family)) return false;
    if (!need.clarifiedAt || vote.at.getTime() >= Date.parse(need.clarifiedAt)) return true;
    // Only a reviewer who saw the full action when voting had context before local clarification.
    return pinned.every(family => reviewed.includes(family.family));
  }

  async vote(account: string, id: string, answer: unknown): Promise<{ state: string }> {
    if (answer !== 'yes' && answer !== 'no') throw new BadRequestException({ error: 'answer_invalid' });
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    const outcome = await tx(this.pool, async c => {
      await c.query('select 1 from gov_request where id = $1 for update', [id]);
      const req = await this.need(c, id);
      const scope = await this.reviewScope(c, account, req);
      if (!scope.families.length) throw new ForbiddenException({ error: 'not_an_approver' });
      // D-101 at the decision too, not only in the list: a reviewer who may not see the person cannot decide on them (same generic refusal).
      const voter = (await c.query<{ id: string }>('select id from person where account_id = $1', [account])).rows[0]?.id;
      const vkin = voter ? await this.kinship.engineFor(voter) : null;
      if (voter && vkin && (await hiddenFrom(this.pool, vkin, voter, [req.target_person_id])).size) throw new ForbiddenException({ error: 'not_an_approver' });
      if (req.state !== 'pending') return { state: req.state, run: req.state === 'executing' && answer === 'yes' };
      if (!scope.canDecide) throw new ConflictException({ error: 'governance_context_required' });
      const previous = (await c.query<{ answer: string; at: Date }>(
        'select answer, at from gov_vote where request_id = $1 and account_id = $2', [id, account],
      )).rows[0];
      await c.query(`insert into audit_log (actor_account_id, action, object_ref, detail)
        values ($1, 'governance.vote', $2, $3)`, [account, `gov:${id}`, JSON.stringify({ answer, previous, families: scope.families.map(n => n.family) })]);
      const asMod = await (async () => { for (const n of req.families) if (await this.approves(c, account, n.family, n.category)) return true; return false; })();
      await c.query(`insert into gov_vote (request_id, account_id, answer, as_moderator) values ($1, $2, $3, $4)
                     on conflict (request_id, account_id) do update set answer = excluded.answer, at = now()`, [id, account, answer, asMod]);
      if (answer === 'no') {
        await c.query(`update gov_request set state = 'rejected', decided_at = now() where id = $1`, [id]);
        await this.tellAuthor(c, req.author_account_id, id);
        return { state: 'rejected', run: false };
      }
      const prog = await this.progress(c, req);
      if (!prog.every(p => p.done)) return { state: 'pending', run: false };
      await c.query(`update gov_request set state = 'executing', execution_queued = true where id = $1`, [id]);
      return { state: 'executing', run: true };
    });
    if (!outcome.run) return { state: outcome.state };
    return { state: await this.execute(id) };
  }

  /** Claim once. Any run without a receipt may have committed an effect and must not be replayed. */
  private async execute(id: string): Promise<string> {
    const req = (await this.pool.query<{ families: FamilyNeed[]; op: string; args: unknown[]; author_account_id: string }>(
      `update gov_request set execution_queued = false, failure = $2
        where id = $1 and state = 'executing' and execution_queued and not execution_receipt
        returning families, op, args, author_account_id`,
      [id, OUTCOME_UNCONFIRMED],
    )).rows[0];
    if (!req) return this.settleExecution(id);

    const fn = this.executors.get(req.op);
    let failure: string | null = fn ? null : 'op_unknown';
    if (fn) {
      try {
        await running.run({ requestId: id, op: req.op, families: req.families }, () => fn(req.author_account_id, req.args));
      } catch (e) {
        const body = e instanceof HttpException ? e.getResponse() as { error?: string } : null;
        // Only the governance re-checks guarantee rejection before the governed write.
        if (!(e instanceof EditNotAllowed) && body?.error !== 'governance_scope' && body?.error !== 'governance_stale') {
          log.warn('governance_outcome_unconfirmed', { op: req.op }, e);
          return 'executing';
        }
        failure = e instanceof EditNotAllowed ? 'not_allowed' : (body?.error ?? 'failed');
      }
    }
    // An executor returned successfully or raised a proven pre-write refusal. This durable receipt can be settled
    // again after a restart without invoking the executor. A crash before it is written leaves the request actionable.
    await this.recordExecution(id, failure);
    return this.settleExecution(id);
  }

  /** Call at the end of the transaction that writes the entire covered domain effect. */
  async recordDomainEffect(c: PoolClient, op: 'relatives.add' | 'relatives.setFacts'): Promise<void> {
    const ctx = running.getStore();
    if (!ctx || ctx.op !== op) return;
    const receipt = await c.query(
      `update gov_request set execution_receipt = true, failure = null
        where id = $1 and op = $2 and state = 'executing' and not execution_queued and not execution_receipt`,
      [ctx.requestId, op],
    );
    if (receipt.rowCount !== 1) throw new ConflictException({ error: 'governance_receipt_unavailable' });
  }

  private async recordExecution(id: string, failure: string | null): Promise<void> {
    await this.pool.query(
      `update gov_request set execution_receipt = true, failure = $2 where id = $1 and state = 'executing'
        and not execution_queued and not execution_receipt`,
      [id, failure],
    );
  }

  private async settleExecution(id: string): Promise<string> {
    return tx(this.pool, async c => {
      const settled = (await c.query<{ state: string; author_account_id: string }>(
        `update gov_request
            set state = case when failure is null then 'applied' else 'failed' end, decided_at = now()
          where id = $1 and state = 'executing' and execution_receipt
          returning state, author_account_id`,
        [id],
      )).rows[0];
      if (!settled) return (await this.need(c, id)).state;
      await this.tellAuthor(c, settled.author_account_id, id);
      return settled.state;
    });
  }

  private async tellAuthor(c: Db, author: string, id: string) {
    await c.query(`delete from inbox_item where kind = 'gov_request' and object_ref = $1`, [`gov:${id}`]);
    await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'gov_result', $2, $3) on conflict do nothing`, [author, `gov:${id}`, `gov_result:${id}`]);
  }

  async withdraw(account: string, id: string): Promise<{ state: string }> {
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const r = await c.query<{ state: string; author_account_id: string }>('select state, author_account_id from gov_request where id = $1 for update', [id]);
      const req = r.rows[0];
      if (!req || req.author_account_id !== account) throw new NotFoundException({ error: 'not_found' });
      if (req.state !== 'pending') return { state: req.state };
      await c.query(`update gov_request set state = 'withdrawn', decided_at = now() where id = $1`, [id]);
      await c.query(`delete from inbox_item where kind = 'gov_request' and object_ref = $1`, [`gov:${id}`]);
      return { state: 'withdrawn' };
    });
  }

  /** «طلباتي»: what I asked for, where each stands. */
  async mine(account: string) {
    const r = await this.pool.query<{ id: string; category: Category; approval: Approval; state: string; failure: string | null; summary: Record<string, unknown>; created_at: string; decided_at: string | null; families: FamilyNeed[]; target_person_id: string; author_account_id: string }>(
      `select id, category, approval, state,
              case when state = 'executing' and not execution_queued and not execution_receipt then $2 else failure end as failure,
              summary, created_at, decided_at, families, target_person_id, author_account_id
         from gov_request where author_account_id = $1 order by created_at desc limit 100`, [account, OUTCOME_UNCONFIRMED]);
    const out = [];
    for (const x of r.rows) {
      const prog = x.state === 'pending' ? await this.progress(this.pool, x) : [];
      out.push({ id: x.id, category: x.category, approval: x.approval, state: x.state, failure: x.failure, summary: x.summary, at: x.created_at, decidedAt: x.decided_at,
        clarificationPending: x.state === 'pending' && (x.families.some(n => n.contextChanged) || (x.families.length > 1 && x.families.some(n => !n.decision))),
        progress: prog.length ? { yes: Math.min(...prog.map(p => p.yes)), need: Math.max(...prog.map(p => p.need)), escalated: prog.some(p => p.escalated) } : null });
    }
    return out;
  }

  /** «الموافقات»: requests waiting for me, as a moderator or as an eligible relative. Never one whose person is hidden from me. */
  async toApprove(account: string) {
    const me = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [account])).rows[0]?.id;
    if (!me) return [];
    const r = await this.pool.query<{ id: string; category: Category; approval: Approval; summary: Record<string, unknown>; created_at: string; families: FamilyNeed[]; target_person_id: string; author_account_id: string; author: string }>(
      `select q.id, q.category, q.approval, q.summary, q.created_at, q.families, q.target_person_id, q.author_account_id,
              (select n.given from person ap join person_name n on n.person_id = ap.id where ap.account_id = q.author_account_id) as author
         from gov_request q
        where q.state = 'pending' and q.author_account_id <> $1
          and exists (select 1 from jsonb_array_elements(q.families) f
                       where exists (select 1 from membership m where m.person_id = $2 and m.group_id = (f->>'family')::uuid and m.status = 'active')
                          or exists (select 1 from role_assignment ra where ra.account_id = $1 and ra.ends is null
                                       and (ra.role = 'super_admin' or (ra.role = 'family_moderator' and ra.scope_id = (f->>'family')::uuid))))
        order by q.created_at limit 100`, [account, me]);
    const kin = await this.kinship.engineFor(me);
    const out = [];
    for (const x of r.rows) {
      if (kin && (await hiddenFrom(this.pool, kin, me, [x.target_person_id])).size) continue; // D-101
      const scope = await this.reviewScope(this.pool, account, x);
      if (!scope.families.length) continue;
      const localRule = scope.families.reduce((a, b) => APPROVAL_RANK[b.approval] > APPROVAL_RANK[a.approval] ? b : a);
      const localIds = new Set(scope.families.map(n => n.family));
      const votes = await this.recordedVotes(this.pool, x.id);
      const prior = votes.find(v => v.account_id === account);
      const applicableCount = prior && !x.families.some(n => n.contextChanged)
        ? scope.families.filter(n => this.voteAppliesToFamily(prior, n, x.families)).length : 0;
      const prog = (await this.progress(this.pool, x, votes)).filter(p => localIds.has(p.family));
      out.push({ id: x.id, category: scope.full ? x.category : localRule.category,
        approval: scope.full ? x.approval : localRule.approval, summary: scope.full ? x.summary : scope.summary,
        at: x.created_at, author: scope.full ? x.author : null, canDecide: scope.canDecide,
        mine: prior && applicableCount === scope.families.length ? prior.answer : null,
        ...(prior?.answer === 'yes' && applicableCount > 0 && applicableCount < scope.families.length ? { partiallyApproved: true } : {}),
        progress: { yes: Math.min(...prog.map(p => p.yes)), need: Math.max(...prog.map(p => p.need)), escalated: prog.some(p => p.escalated) } });
    }
    return out;
  }
}

export { CATEGORIES };

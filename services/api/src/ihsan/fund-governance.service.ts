import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { verify } from '@node-rs/argon2';
import type { Request } from 'express';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { SessionsService } from '../identity/sessions.service';
import { RolesService } from '../roles/roles.service';
import { lineageGroup, personOfAccount } from '../persons/persons';
import { open, seal } from '../relatives/notes.crypto';
import { normalizeIban } from './ihsan.service';

// Fund governance (#152 phase 3, D-221 to D-224). Independent of the family's governance. Every step is checked again on
// the server under a lock, audited, and never moves money: Qurba records a transfer made outside it (D-022, D-100).

type Db = Pool | PoolClient;
export type Selection = 'family' | 'moderator';
export type FundApproval = 'dual' | 'single';
const ID = /^[0-9a-f-]{36}$/;
const bad = (error: string) => new BadRequestException({ error });
export const REAUTH_MINUTES = 15;
const money = (x: unknown): number | null => {
  const n = typeof x === 'number' ? x : Number(String(x ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null;
};
/** D-222: «single» is implemented and tested, but enabled only where the deployment declares it permitted. */
export const singleAllowed = () => process.env.FUND_SINGLE_APPROVAL === 'allowed';

@Injectable()
export class FundGovernanceService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(SessionsService) private readonly sessions: SessionsService) {}

  // ── Policy ──
  async policy(c: Db, family: string): Promise<{ version: number; selection: Selection; approval: FundApproval }> {
    const r = (await c.query<{ version: number; selection: Selection; approval: FundApproval }>(
      'select version, selection, approval from fund_policy where family_id = $1 order by version desc limit 1', [family])).rows[0];
    return r ?? { version: 0, selection: 'family', approval: 'dual' };
  }
  private async moderates(c: Db, account: string, family: string) {
    return !!(await c.query(`select 1 from role_assignment where account_id = $1 and ends is null and (role = 'super_admin' or (role = 'family_moderator' and scope_id = $2)) limit 1`, [account, family])).rowCount;
  }
  private async myFamily(account: string) {
    const me = await personOfAccount(this.pool, account);
    if (!me) throw new ForbiddenException({ error: 'no_person' });
    const family = await lineageGroup(this.pool, me.personId);
    if (!family) throw new ConflictException({ error: 'no_family' });
    return { me, family };
  }
  async settings(account: string) {
    const { family } = await this.myFamily(account);
    const p = await this.policy(this.pool, family);
    return { ...p, canEdit: await this.moderates(this.pool, account, family), singleAllowed: singleAllowed() };
  }
  /** «إعدادات الصندوق»: the family's moderator or the super admin; the family's governance never changes it (D-221). */
  async saveSettings(account: string, b: Record<string, unknown>) {
    const { family } = await this.myFamily(account);
    if (b.selection !== 'family' && b.selection !== 'moderator') throw bad('selection_invalid');
    if (b.approval !== 'dual' && b.approval !== 'single') throw bad('approval_invalid');
    if (b.approval === 'single' && !singleAllowed()) throw new ConflictException({ error: 'single_not_permitted' });
    await tx(this.pool, async c => {
      if (!(await this.moderates(c, account, family))) throw new ForbiddenException({ error: 'not_moderator' });
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`fund_policy:${family}`]);
      const cur = await this.policy(c, family);
      // D-299: a save names the version it was made from; another moderator's save in between is refused, not overwritten.
      if (b.expectedVersion !== undefined && b.expectedVersion !== cur.version) throw new ConflictException({ error: 'policy_changed', version: cur.version });
      if (cur.version > 0 && cur.selection === b.selection && cur.approval === b.approval) return;
      await c.query('insert into fund_policy (family_id, version, selection, approval, author_account_id) values ($1, $2, $3, $4, $5)', [family, cur.version + 1, b.selection, b.approval, account]);
      await this.roles.audit(c, account, 'fund.policy', `group:${family}`, { selection: b.selection, approval: b.approval, version: cur.version + 1 });
    });
    return this.settings(account);
  }

  // ── The first treasurer designated by the moderator (D-221) ──
  async designate(account: string, personId: unknown) {
    const { family } = await this.myFamily(account);
    if (typeof personId !== 'string' || !ID.test(personId)) throw bad('person_invalid');
    return tx(this.pool, async c => {
      if (!(await this.moderates(c, account, family))) throw new ForbiddenException({ error: 'not_moderator' });
      if ((await this.policy(c, family)).selection !== 'moderator') throw new ConflictException({ error: 'selection_by_family' });
      const p = (await c.query<{ account_id: string | null }>('select account_id from person where id = $1', [personId])).rows[0];
      if (!p || (await lineageGroup(c, personId)) !== family) throw bad('not_in_family');
      if (!p.account_id) throw bad('not_registered');
      if (p.account_id === account) throw bad('self_nomination');
      const fund = (await c.query<{ id: string }>(`select id from fund where group_id = $1 and status <> 'suspended' limit 1`, [family])).rows[0];
      if (fund && (await this.holders(c, fund.id, 'fund_treasurer')).length) throw new ConflictException({ error: 'fund_has_treasurer' });
      await c.query(`update fund_nomination set state = 'closed', decided_at = now() where group_id = $1 and via in ('family', 'moderator') and state = 'open'`, [family]);
      const id = (await c.query<{ id: string }>(
        `insert into fund_nomination (group_id, fund_id, nominee_person_id, nominee_account_id, nominated_by, via) values ($1, $2, $3, $4, $5, 'moderator') returning id`,
        [family, fund?.id ?? null, personId, p.account_id, account])).rows[0]!.id;
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'fund_nomination', $2, $3) on conflict do nothing`, [p.account_id, `nomination:${id}`, `nomination:${id}`]);
      await this.roles.audit(c, account, 'fund.designate', `nomination:${id}`, { person: personId });
      return { id };
    });
  }

  // ── Roles of a fund ──
  private async holders(c: Db, fund: string, role: 'fund_treasurer' | 'fund_reviewer'): Promise<string[]> {
    return (await c.query<{ account_id: string }>(`select account_id from role_assignment where role = $2 and scope_id = $1 and ends is null and starts <= now()`, [fund, role])).rows.map(x => x.account_id);
  }
  /** The enabled fund this account serves as a treasurer (or, with `reviewer`, also as a financial reviewer). */
  private async fundRole(c: Db, account: string, reviewer = false): Promise<{ id: string; family: string; treasurer: boolean }> {
    const r = (await c.query<{ id: string; group_id: string; role: string }>(
      `select f.id, f.group_id, ra.role from role_assignment ra join fund f on f.id = ra.scope_id and f.status = 'enabled'
        where ra.account_id = $1 and ra.ends is null and ra.starts <= now() and ra.role in ('fund_treasurer', 'fund_reviewer')
        order by (ra.role = 'fund_treasurer') desc limit 1`, [account])).rows[0];
    if (!r || (!reviewer && r.role !== 'fund_treasurer')) throw new ForbiddenException({ error: 'treasurer_only' });
    return { id: r.id, family: r.group_id, treasurer: r.role === 'fund_treasurer' };
  }
  private async authorized(c: Db, fund: string, account: string) {
    return (await this.holders(c, fund, 'fund_treasurer')).includes(account) || (await this.holders(c, fund, 'fund_reviewer')).includes(account);
  }
  private async notify(c: Db, accounts: string[], kind: string, ref: string) {
    for (const a of new Set(accounts)) await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, $2, $3, $4) on conflict do nothing`, [a, kind, ref, `${kind}:${ref}:${a}`]);
  }

  // ── Spending: request → approval → record (D-222) ──
  async requestDisbursement(account: string, caseId: string, b: Record<string, unknown>) {
    const fund = await this.fundRole(this.pool, account);
    const amount = money(b.amount);
    if (!amount) throw bad('amount_invalid');
    if (b.purpose !== 'sadaqa' && b.purpose !== 'zakat') throw bad('purpose_invalid');
    if (!ID.test(caseId)) throw new NotFoundException({ error: 'not_found' });
    if (b.secondApproverPersonId !== undefined) throw bad('approval_is_separate'); // an id sent with the request is never an approval
    const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 300) : null;
    return tx(this.pool, async c => {
      if (!(await c.query('select 1 from fund_case where id = $1 and fund_id = $2', [caseId, fund.id])).rowCount) throw new NotFoundException({ error: 'not_found' });
      const p = await this.policy(c, fund.family);
      const mode: FundApproval = p.approval === 'single' && singleAllowed() ? 'single' : 'dual';
      const r = await c.query<{ id: string }>(
        `insert into disbursement_request (fund_id, case_id, purpose, amount_sar, note, mode, policy_version, requested_by, state, approved_by, approved_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
        [fund.id, caseId, b.purpose, amount, note, mode, p.version, account, mode === 'single' ? 'approved' : 'pending', mode === 'single' ? account : null, mode === 'single' ? new Date() : null]);
      const id = r.rows[0]!.id;
      await this.roles.audit(c, account, 'fund.disbursement_request', `disbursement:${id}`, { amount, purpose: b.purpose, mode });
      if (mode === 'dual') {
        const others = [...await this.holders(c, fund.id, 'fund_treasurer'), ...await this.holders(c, fund.id, 'fund_reviewer')].filter(a => a !== account);
        await this.notify(c, others, 'fund_approval', `disbursement:${id}`);
      }
      return { id, state: mode === 'single' ? 'approved' : 'pending', mode };
    });
  }

  private async lockRequest(c: PoolClient, id: string) {
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    const r = (await c.query<{ id: string; fund_id: string; case_id: string; purpose: 'sadaqa' | 'zakat'; amount_sar: string; mode: FundApproval; requested_by: string; state: string; approved_by: string | null; note: string | null }>(
      'select * from disbursement_request where id = $1 for update', [id])).rows[0];
    if (!r) throw new NotFoundException({ error: 'not_found' });
    return r;
  }

  /** The independent second approval: another treasurer or a financial reviewer of the same fund, never the requester. */
  async approveDisbursement(account: string, id: string) {
    return tx(this.pool, async c => {
      const r = await this.lockRequest(c, id);
      if (!(await this.authorized(c, r.fund_id, account))) throw new NotFoundException({ error: 'not_found' });
      if (r.state !== 'pending') return { state: r.state };
      if (r.requested_by === account) throw new ForbiddenException({ error: 'self_approval' });
      await c.query(`update disbursement_request set state = 'approved', approved_by = $2, approved_at = now() where id = $1`, [id, account]);
      await this.roles.audit(c, account, 'fund.disbursement_approve', `disbursement:${id}`);
      return { state: 'approved' };
    });
  }

  async rejectDisbursement(account: string, id: string, reason: unknown) {
    return tx(this.pool, async c => {
      const r = await this.lockRequest(c, id);
      if (!(await this.authorized(c, r.fund_id, account))) throw new NotFoundException({ error: 'not_found' });
      if (r.state !== 'pending' && r.state !== 'approved') return { state: r.state };
      const state = r.requested_by === account ? 'cancelled' : 'rejected';
      await c.query('update disbursement_request set state = $2, decided_by = $3, reason = $4 where id = $1', [id, state, account, typeof reason === 'string' ? reason.trim().slice(0, 300) || null : null]);
      await this.roles.audit(c, account, `fund.disbursement_${state}`, `disbursement:${id}`);
      return { state };
    });
  }

  /**
   * «سجّل الصرف الذي تم خارج قربى»: the only step that changes the ledger, once. Checked again under the fund's lock: the
   * request and its approval, that the requester and the approver still hold their roles, the balance of the same purpose
   * (zakat from zakat, D-023). An approval whose author lost the role sends the request back for a new approval.
   */
  async recordDisbursement(account: string, id: string, b: Record<string, unknown>) {
    const transfer = typeof b.transferRef === 'string' && b.transferRef.trim() ? b.transferRef.trim().slice(0, 80) : null;
    const result = await tx(this.pool, async c => {
      const r0 = (await c.query<{ fund_id: string }>('select fund_id from disbursement_request where id = $1', [ID.test(id) ? id : '00000000-0000-0000-0000-000000000000'])).rows[0];
      if (!r0) throw new NotFoundException({ error: 'not_found' });
      await c.query('select 1 from fund where id = $1 for update', [r0.fund_id]);
      const r = await this.lockRequest(c, id);
      if (!(await this.holders(c, r.fund_id, 'fund_treasurer')).includes(account)) throw new ForbiddenException({ error: 'treasurer_only' });
      if (r.state === 'recorded') return { state: 'recorded' };
      if (r.state !== 'approved') throw new ConflictException({ error: 'not_approved' });
      const requesterOk = (await this.holders(c, r.fund_id, 'fund_treasurer')).includes(r.requested_by);
      const approverOk = r.mode === 'single' ? r.approved_by === r.requested_by && requesterOk : !!r.approved_by && r.approved_by !== r.requested_by && await this.authorized(c, r.fund_id, r.approved_by);
      if (!requesterOk || !approverOk) {
        await c.query(`update disbursement_request set state = 'pending', approved_by = null, approved_at = null where id = $1`, [id]);
        // Commit the reset before reporting the conflict; throwing here would roll it back.
        return null;
      }
      const bal = await this.balance(c, r.fund_id, r.purpose);
      if (Number(r.amount_sar) > bal) throw new ConflictException({ error: 'insufficient_balance' });
      const d = await c.query<{ id: string }>(
        'insert into disbursement (case_id, purpose, amount_sar, approved_by_1, approved_by_2, approval_note, request_id) values ($1, $2, $3, $4, $5, $6, $7) returning id',
        [r.case_id, r.purpose, r.amount_sar, r.requested_by, r.mode === 'single' ? null : r.approved_by, r.note, id]);
      await c.query(`update disbursement_request set state = 'recorded', recorded_by = $2, recorded_at = now(), transfer_ref = $3 where id = $1`, [id, account, transfer]);
      await this.roles.audit(c, account, 'fund.disburse', `case:${r.case_id}`, { request: id, disbursement: d.rows[0]!.id, amount: Number(r.amount_sar), purpose: r.purpose, mode: r.mode });
      return { state: 'recorded', disbursementId: d.rows[0]!.id };
    });
    if (result === null) throw new ConflictException({ error: 'approval_stale' });
    return result;
  }

  private async balance(c: Db, fund: string, purpose: 'sadaqa' | 'zakat'): Promise<number> {
    const r = (await c.query<{ inn: string; out: string }>(
      `select coalesce((select sum(k.amount_sar) from contribution k join fund_case fc on fc.id = k.case_id where fc.fund_id = $1 and k.state = 'matched' and k.purpose = $2), 0) as inn,
              coalesce((select sum(d.amount_sar) from disbursement d join fund_case fc on fc.id = d.case_id where fc.fund_id = $1 and d.purpose = $2), 0) as out`, [fund, purpose])).rows[0]!;
    return Number(r.inn) - Number(r.out);
  }

  /** For the fund's treasurers and reviewers only. */
  async disbursements(account: string) {
    const fund = await this.fundRole(this.pool, account, true);
    const r = await this.pool.query<{ id: string; case_id: string; purpose: string; amount_sar: string; note: string | null; mode: string; state: string; requested_by: string; approved_by: string | null; created_at: Date; recorded_at: Date | null; transfer_ref: string | null }>(
      `select id, case_id, purpose, amount_sar, note, mode, state, requested_by, approved_by, created_at, recorded_at, transfer_ref from disbursement_request where fund_id = $1 order by created_at desc limit 200`, [fund.id]);
    const name = async (a: string | null) => a ? (await this.pool.query<{ given: string }>('select n.given from person p join person_name n on n.person_id = p.id where p.account_id = $1', [a])).rows[0]?.given ?? null : null;
    const out = [];
    for (const x of r.rows) out.push({ id: x.id, caseId: x.case_id, purpose: x.purpose, amount: Number(x.amount_sar), note: x.note, mode: x.mode, state: x.state,
      requestedBy: await name(x.requested_by), approvedBy: await name(x.approved_by), mine: x.requested_by === account,
      canApprove: x.state === 'pending' && x.requested_by !== account, canRecord: x.state === 'approved' && fund.treasurer,
      createdAt: x.created_at.toISOString(), recordedAt: x.recorded_at?.toISOString() ?? null, transferRef: x.transfer_ref });
    return out;
  }

  // ── Re-authentication and bank account changes (D-223) ──
  /** A treasurer confirms who he is: his password, or a sign-in on this device in the last minutes. */
  async reauth(req: Request, password: unknown) {
    const s = await this.sessions.require(req);
    const cred = (await this.pool.query<{ password_hash: string }>(`select password_hash from credential where account_id = $1 and kind = 'password' and revoked_at is null`, [s.accountId])).rows[0];
    const ok = !!cred && typeof password === 'string' && await verify(cred.password_hash, password).catch(() => false);
    await this.roles.audit(this.pool, s.accountId, ok ? 'fund.reauth' : 'fund.reauth_failed', null);
    if (!ok) throw new ForbiddenException({ error: 'reauth_failed' });
    await this.pool.query('update session set stepped_up_at = now() where id = $1', [s.sessionId]);
    return { ok: true };
  }
  private async fresh(sessionId: string) {
    return !!(await this.pool.query(`select 1 from session where id = $1 and (stepped_up_at > now() - make_interval(mins => $2) or created_at > now() - make_interval(mins => $2))`, [sessionId, REAUTH_MINUTES])).rowCount;
  }

  async requestAccountChange(req: Request, b: Record<string, unknown>) {
    const s = await this.sessions.require(req);
    const account = s.accountId;
    const fund = await this.fundRole(this.pool, account);
    if (!(await this.fresh(s.sessionId))) throw new ForbiddenException({ error: 'reauth_required' });
    if (b.purpose !== 'sadaqa' && b.purpose !== 'zakat') throw bad('purpose_invalid');
    const iban = normalizeIban(b.iban);
    const bank = typeof b.bank === 'string' ? b.bank.trim().slice(0, 60) : '';
    if (!iban || !bank) throw bad('account_invalid');
    return tx(this.pool, async c => {
      await c.query('select 1 from fund where id = $1 for update', [fund.id]);
      const others = (await c.query<{ iban_ct: Buffer; iban_iv: Buffer; iban_tag: Buffer; purpose: string }>('select purpose, iban_ct, iban_iv, iban_tag from fund_account where fund_id = $1', [fund.id])).rows;
      // Zakat keeps its own account (D-023): never the same account as the other purpose.
      if (others.some(o => o.purpose !== b.purpose && open({ ciphertext: o.iban_ct, iv: o.iban_iv, tag: o.iban_tag }) === iban)) throw bad('zakat_needs_own_account');
      const old = (await c.query<{ bank: string; iban_ct: Buffer; iban_iv: Buffer; iban_tag: Buffer }>('select bank, iban_ct, iban_iv, iban_tag from fund_account where fund_id = $1 and purpose = $2', [fund.id, b.purpose])).rows[0];
      const p = await this.policy(c, fund.family);
      const mode: FundApproval = p.approval === 'single' && singleAllowed() ? 'single' : 'dual';
      const n = seal(iban);
      const id = (await c.query<{ id: string }>(
        `insert into fund_account_change (fund_id, purpose, bank, iban_ct, iban_iv, iban_tag, old_bank, old_ct, old_iv, old_tag, mode, requested_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) on conflict do nothing returning id`,
        [fund.id, b.purpose, bank, n.ciphertext, n.iv, n.tag, old?.bank ?? null, old?.iban_ct ?? null, old?.iban_iv ?? null, old?.iban_tag ?? null, mode, account])).rows[0]?.id;
      if (!id) throw new ConflictException({ error: 'change_pending' });
      await this.roles.audit(c, account, 'fund.account_change_request', `fund:${fund.id}`, { purpose: b.purpose, mode }); // never the account itself
      if (mode === 'single') return { id, state: await this.applyChange(c, id, account) };
      const approvers = [...await this.holders(c, fund.id, 'fund_treasurer'), ...await this.holders(c, fund.id, 'fund_reviewer')].filter(a => a !== account);
      await this.notify(c, approvers, 'fund_approval', `account_change:${id}`);
      return { id, state: 'pending' };
    });
  }

  private async applyChange(c: PoolClient, id: string, decider: string): Promise<string> {
    const ch = (await c.query<{ fund_id: string; purpose: string; bank: string; iban_ct: Buffer; iban_iv: Buffer; iban_tag: Buffer }>('select * from fund_account_change where id = $1', [id])).rows[0]!;
    await c.query('delete from fund_account where fund_id = $1 and purpose = $2', [ch.fund_id, ch.purpose]);
    await c.query('insert into fund_account (fund_id, purpose, bank, iban_ct, iban_iv, iban_tag) values ($1, $2, $3, $4, $5, $6)', [ch.fund_id, ch.purpose, ch.bank, ch.iban_ct, ch.iban_iv, ch.iban_tag]);
    await c.query(`update fund_account_change set state = 'applied', decided_by = $2, decided_at = now() where id = $1`, [id, decider]);
    await this.roles.audit(c, decider, 'fund.account_change_applied', `fund:${ch.fund_id}`, { purpose: ch.purpose });
    // A notice to those concerned, with nothing that reveals the account (D-223).
    const fam = (await c.query<{ group_id: string }>('select group_id from fund where id = $1', [ch.fund_id])).rows[0]!.group_id;
    const told = [...await this.holders(c, ch.fund_id, 'fund_treasurer'), ...await this.holders(c, ch.fund_id, 'fund_reviewer'),
      ...(await c.query<{ account_id: string }>(`select account_id from role_assignment where role = 'family_moderator' and scope_id = $1 and ends is null`, [fam])).rows.map(x => x.account_id)];
    await this.notify(c, told, 'fund_account_changed', `fund:${ch.fund_id}:${id}`);
    return 'applied';
  }

  async decideAccountChange(req: Request, id: string, approve: unknown) {
    const s = await this.sessions.require(req);
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const ch = (await c.query<{ fund_id: string; requested_by: string; state: string }>('select fund_id, requested_by, state from fund_account_change where id = $1 for update', [id])).rows[0];
      if (!ch || !(await this.authorized(c, ch.fund_id, s.accountId))) throw new NotFoundException({ error: 'not_found' });
      if (ch.state !== 'pending') return { state: ch.state };
      if (approve !== true) {
        await c.query(`update fund_account_change set state = $2, decided_by = $3, decided_at = now() where id = $1`, [id, ch.requested_by === s.accountId ? 'cancelled' : 'rejected', s.accountId]);
        return { state: ch.requested_by === s.accountId ? 'cancelled' : 'rejected' };
      }
      if (ch.requested_by === s.accountId) throw new ForbiddenException({ error: 'self_approval' });
      if (!(await this.fresh(s.sessionId))) throw new ForbiddenException({ error: 'reauth_required' });
      if (!(await this.holders(c, ch.fund_id, 'fund_treasurer')).includes(ch.requested_by)) throw new ConflictException({ error: 'approval_stale' });
      return { state: await this.applyChange(c, id, s.accountId) };
    });
  }

  /** Pending account changes, for the fund's treasurers and reviewers: the bank only, never the account number. */
  async accountChanges(account: string) {
    const fund = await this.fundRole(this.pool, account, true);
    const r = await this.pool.query<{ id: string; purpose: string; bank: string; old_bank: string | null; state: string; requested_by: string; created_at: Date }>(
      `select id, purpose, bank, old_bank, state, requested_by, created_at from fund_account_change where fund_id = $1 and state = 'pending' order by created_at`, [fund.id]);
    return r.rows.map(x => ({ id: x.id, purpose: x.purpose, bank: x.bank, oldBank: x.old_bank, mine: x.requested_by === account, createdAt: x.created_at.toISOString() }));
  }

  // ── Treasurer succession (D-224) ──
  /**
   * The family's moderator (or the super admin) ends a treasurer's role on death, resignation or the end of his term.
   * His pending requests and his invitations are closed, approvals he gave and not yet recorded go back for a new
   * approval, and every record stays attributed to him. No financial right passes to the moderator.
   */
  async succession(account: string, b: Record<string, unknown>) {
    if (b.reason !== 'death' && b.reason !== 'resignation' && b.reason !== 'term_end') throw bad('reason_invalid');
    if (typeof b.personId !== 'string' || !ID.test(b.personId)) throw bad('person_invalid');
    const target = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [b.personId])).rows[0]?.account_id;
    if (!target) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const f = (await c.query<{ id: string; group_id: string }>(
        `select f.id, f.group_id from role_assignment ra join fund f on f.id = ra.scope_id where ra.account_id = $1 and ra.role = 'fund_treasurer' and ra.ends is null limit 1`, [target])).rows[0];
      if (!f) throw new NotFoundException({ error: 'not_treasurer' });
      if (!(await this.moderates(c, account, f.group_id))) throw new ForbiddenException({ error: 'not_moderator' });
      await c.query('select 1 from fund where id = $1 for update', [f.id]);
      await c.query(`update role_assignment set ends = now() where account_id = $1 and scope_id = $2 and role = 'fund_treasurer' and ends is null`, [target, f.id]);
      await c.query('insert into fund_succession (fund_id, previous_account_id, reason, started_by) values ($1, $2, $3, $4)', [f.id, target, b.reason, account]);
      const cancelled = await c.query(`update disbursement_request set state = 'cancelled', reason = 'succession' where fund_id = $1 and requested_by = $2 and state in ('pending', 'approved')`, [f.id, target]);
      const reopened = await c.query(`update disbursement_request set state = 'pending', approved_by = null, approved_at = null where fund_id = $1 and approved_by = $2 and state = 'approved'`, [f.id, target]);
      await c.query(`update fund_account_change set state = 'cancelled', decided_at = now() where fund_id = $1 and requested_by = $2 and state = 'pending'`, [f.id, target]);
      await c.query(`update fund_nomination set state = 'closed', decided_at = now() where nominated_by = $1 and via = 'treasurer' and state = 'open'`, [target]);
      await this.roles.audit(c, account, 'fund.succession', `fund:${f.id}`, { previous: target, reason: b.reason, cancelled: cancelled.rowCount, reopened: reopened.rowCount });
      const remaining = await this.holders(c, f.id, 'fund_treasurer');
      await this.notify(c, remaining, 'fund_succession', `fund:${f.id}`);
      return { remaining: remaining.length, selection: (await this.policy(c, f.group_id)).selection };
    });
  }
}

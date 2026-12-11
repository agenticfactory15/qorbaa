import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AccessService } from '../access/access.service';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount, lineageGroup } from '../persons/persons';
import { open, seal } from '../relatives/notes.crypto';
import { RolesService } from '../roles/roles.service';
import { fundSummary } from './fund-summary';

// Ihsan and the family fund (FR-060–065, D-021–D-024, D-082, D-089, D-100: a private family fund, no licence needed).
// - Money never moves through the app: donors transfer at their bank and declare it; the treasurer matches it (D-022).
// - Nothing is visible to members until the fund is enabled. No licence number is entered or shown (owner, 2026-11-24).
// - Help requests are confidential and treasurer-only; a referral is unreadable until its subject consents (D-024).
// - The needs board shows anonymised cases only. Donors choose who sees their name, down to nobody (D-082).
// - Zakat only where the fund has a separate zakat account (D-023). No tuition category (D-021).

export const CATEGORIES = ['debt', 'bills', 'orphan', 'services', 'empowerment'] as const;
export type Category = (typeof CATEGORIES)[number];
const VIS = ['public', 'beneficiary_only', 'treasurer_only', 'hidden'] as const;
const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const money = (x: unknown): number | null => { const n = typeof x === 'number' ? x : Number(String(x ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))); return Number.isFinite(n) && n > 0 && n <= 10_000_000 ? Math.round(n * 100) / 100 : null; };
const PURGE_DAYS = 90; // narrative purged 90 days after closure (E-08); financial records are kept

/**
 * The fund's registered name, as whoever sets it up writes it. The owner lifted D-023's naming rule (a living person's
 * triple name, never a family or tribe) for family funds on 2026-11-24: any name is accepted, with only a sanity check
 * on its length and characters (letters, digits, spaces and common punctuation; at least one letter).
 */
export const LEGAL_NAME_MAX = 120;
export function checkLegalName(name: string): string | null {
  const n = name.replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > LEGAL_NAME_MAX) return 'legal_name_invalid';
  if (!/^[\p{L}\p{M}\p{N} .,'"()\-_&/،ـ]+$/u.test(n) || !/\p{L}/u.test(n)) return 'legal_name_invalid';
  return null;
}
export const normalizeIban = (x: unknown): string | null => { const s = String(x ?? '').replace(/\s+/g, '').toUpperCase(); return /^SA\d{22}$/.test(s) ? s : null; };

@Injectable()
export class IhsanService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(AccessService) private readonly access: AccessService) {}

  // ---------- super admin: set up and enable (D-073, D-089) ----------
  async adminCreateFund(admin: string, b: Record<string, unknown>) {
    if (!isId(b.groupId)) throw bad('group_invalid');
    const g = (await this.pool.query<{ name: string; kind: string }>('select name, kind from kin_group where id = $1', [b.groupId])).rows[0];
    if (!g || g.kind !== 'family') throw bad('group_invalid');
    const legalName = typeof b.legalName === 'string' ? b.legalName.replace(/\s+/g, ' ').trim() : '';
    const err = checkLegalName(legalName);
    if (err) throw bad(err);
    const accounts = Array.isArray(b.accounts) ? b.accounts as { purpose?: unknown; bank?: unknown; iban?: unknown }[] : [];
    const sadaqa = accounts.find(a => a.purpose === 'sadaqa');
    if (!sadaqa) throw bad('sadaqa_account_required');
    const clean = accounts.map(a => {
      if (a.purpose !== 'sadaqa' && a.purpose !== 'zakat') throw bad('account_invalid');
      const iban = normalizeIban(a.iban);
      if (!iban || typeof a.bank !== 'string' || !a.bank.trim()) throw bad('account_invalid');
      return { purpose: a.purpose, bank: a.bank.trim().slice(0, 60), iban };
    });
    if (new Set(clean.map(a => a.iban)).size !== clean.length) throw bad('zakat_needs_own_account'); // zakat never in the sadaqa account
    if (!isId(b.treasurerPersonId)) throw bad('treasurer_invalid');
    const tr = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [b.treasurerPersonId])).rows[0];
    if (!tr?.account_id) throw bad('treasurer_invalid');
    return tx(this.pool, async c => {
      // No licence number (owner, 2026-11-24): fund.ncnp_licence_no stays in the schema, never written or shown.
      const f = await c.query<{ id: string }>(`insert into fund (group_id, legal_name) values ($1, $2) returning id`, [b.groupId, legalName]);
      const id = f.rows[0]!.id;
      for (const a of clean) { const s = seal(a.iban); await c.query('insert into fund_account (fund_id, purpose, bank, iban_ct, iban_iv, iban_tag) values ($1, $2, $3, $4, $5, $6)', [id, a.purpose, a.bank, s.ciphertext, s.iv, s.tag]); }
      await c.query(`insert into role_assignment (account_id, role, scope_type, scope_id, granted_by) values ($1, 'fund_treasurer', 'fund', $2, $3)`, [tr.account_id, id, admin]);
      await this.roles.audit(c, admin, 'fund.create', `fund:${id}`, { legalName, accounts: clean.map(a => a.purpose) });
      return { id, status: 'draft' };
    });
  }

  async adminSetStatus(admin: string, fundId: string, status: 'enabled' | 'suspended') {
    if (!isId(fundId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const f = (await c.query<{ id: string }>('select id from fund where id = $1 for update', [fundId])).rows[0];
      if (!f) throw new NotFoundException({ error: 'not_found' });
      if (status === 'enabled') {
        // D-100: a private family fund, enabled without a licence number (none is entered any more).
        await c.query(`update fund set status = 'enabled', licence_verified_at = now(), verified_by = $2 where id = $1`, [fundId, admin]);
      } else await c.query(`update fund set status = 'suspended' where id = $1`, [fundId]);
      await this.roles.audit(c, admin, `fund.${status}`, `fund:${fundId}`);
      return { status };
    });
  }

  async adminList() {
    const r = await this.pool.query<{ id: string; legal_name: string; status: string; family: string }>(
      'select f.id, f.legal_name, f.status, g.name as family from fund f join kin_group g on g.id = f.group_id order by f.created_at');
    return r.rows.map(x => ({ id: x.id, legalName: x.legal_name, status: x.status, family: x.family }));
  }

  // ---------- members ----------
  /** The enabled fund of the member's family, or null: Ihsan stays invisible without it. */
  private async fundOf(accountId: string): Promise<{ fund: { id: string; group_id: string; legal_name: string }; me: { personId: string; gender: 'm' | 'f' } } | null> {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) return null;
    const familyIds = await this.access.activeLineageFamilyIds(me.personId);
    if (!familyIds.length) return null;
    const r = await this.pool.query<{ id: string; group_id: string; legal_name: string }>(
      `select f.id, f.group_id, f.legal_name from fund f
        where f.status = 'enabled' and f.group_id = any($1::uuid[])
        order by f.created_at limit 1`, [familyIds]);
    return r.rows[0] ? { fund: r.rows[0], me } : null;
  }
  private async requireFund(accountId: string) {
    const f = await this.fundOf(accountId);
    if (!f) throw new NotFoundException({ error: 'not_available' });
    return f;
  }
  private async treasurerOf(fundId: string): Promise<string[]> {
    const r = await this.pool.query<{ account_id: string }>(`select account_id from role_assignment where role = 'fund_treasurer' and scope_id = $1 and ends is null`, [fundId]);
    return r.rows.map(x => x.account_id);
  }
  private async notify(c: Pool | PoolClient, accounts: string[], kind: string, ref: string, key: string) {
    for (const a of accounts) await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, $2, $3, $4) on conflict do nothing`, [a, kind, ref, key]);
  }

  async home(accountId: string) {
    const { fund } = await this.requireFund(accountId);
    const acc = await this.pool.query<{ purpose: string; bank: string; iban_ct: Buffer; iban_iv: Buffer; iban_tag: Buffer }>('select * from fund_account where fund_id = $1 order by purpose desc', [fund.id]);
    const cases = await this.pool.query<{ id: string; public_title: string; category: Category; target_sar: string; state: string; raised: string }>(
      `select c.id, c.public_title, c.category, c.target_sar, c.state,
              coalesce((select sum(amount_sar) from contribution k where k.case_id = c.id and k.state = 'matched'), 0) as raised
         from fund_case c where c.fund_id = $1 and c.state <> 'closed' order by c.created_at desc`, [fund.id]);
    return {
      fund: { legalName: fund.legal_name, accounts: acc.rows.map(a => ({ purpose: a.purpose, bank: a.bank, iban: open({ ciphertext: a.iban_ct, iv: a.iban_iv, tag: a.iban_tag }) })) },
      cases: cases.rows.map(c => ({ id: c.id, title: c.public_title, category: c.category, target: Number(c.target_sar), raised: Number(c.raised), state: c.state })),
      isTreasurer: await this.roles.has(accountId, 'fund_treasurer', fund.id),
      hasZakat: acc.rows.some(a => a.purpose === 'zakat'),
      summary: await fundSummary(this.pool, fund.id), // #31: every verified member of the family
    };
  }

  /**
   * Request help for oneself, or refer a relative (FR-063). Category, the amount needed, description and consent are
   * required: the person asking knows the amount, the treasurer does not (owner, 2026-11-24). The amount stays with the
   * confidential request (treasurer and requester); the needs board shows only the anonymised case's target.
   */
  async request(accountId: string, b: Record<string, unknown>) {
    const { fund, me } = await this.requireFund(accountId);
    if (!CATEGORIES.includes(b.category as Category)) throw bad('category_invalid');
    const needed = money(b.amount);
    if (!needed || needed > 1_000_000) throw bad('amount_invalid');
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (text.length < 10 || text.length > 3000) throw bad('text_invalid');
    if (b.consent !== true) throw bad('consent_required');
    let subject = me.personId;
    let consent: 'not_needed' | 'pending' = 'not_needed';
    let subjectAccount: string | null = null;
    if (b.forPersonId !== undefined && b.forPersonId !== me.personId) {
      if (!isId(b.forPersonId) || !(await this.access.lineageMember(b.forPersonId, fund.group_id)) || !(await this.kinship.connected(me.personId, b.forPersonId))) throw bad('person_invalid');
      subject = b.forPersonId;
      subjectAccount = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [subject])).rows[0]?.account_id ?? null;
      // A registered relative decides himself; nobody reads the referral before he agrees (D-024).
      if (subjectAccount) consent = 'pending';
    }
    const s = seal(text);
    return tx(this.pool, async c => {
      const r = await c.query<{ id: string }>(
        `insert into help_request (fund_id, requester_account_id, subject_person_id, category, text_ct, text_iv, text_tag, consent_by_subject, amount_sar) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [fund.id, accountId, subject, b.category, s.ciphertext, s.iv, s.tag, consent, needed]);
      const id = r.rows[0]!.id;
      await c.query(`insert into help_request_event (request_id, state) values ($1, 'received')`, [id]);
      if (consent === 'pending') await this.notify(c, [subjectAccount!], 'referral_consent', `help:${id}`, `ref:${id}`);
      else await this.notify(c, await this.treasurerOf(fund.id), 'help_request', `help:${id}`, `help:${id}`);
      return { id, state: 'received', consent };
    });
  }

  async myRequests(accountId: string) {
    const r = await this.pool.query<{ id: string; category: Category; state: string; consent_by_subject: string; created_at: Date; subject_person_id: string; requester_account_id: string; amount_sar: string | null; case_target: string | null; target_note_ct: Buffer | null; target_note_iv: Buffer | null; target_note_tag: Buffer | null }>(
      `select h.id, h.category, h.state, h.consent_by_subject, h.created_at, h.subject_person_id, h.requester_account_id, h.amount_sar,
              h.target_note_ct, h.target_note_iv, h.target_note_tag,
              (select c.target_sar from fund_case c where c.request_id = h.id order by c.created_at limit 1) as case_target
         from help_request h where h.requester_account_id = $1 order by h.created_at desc`, [accountId]);
    const me = await personOfAccount(this.pool, accountId);
    const out = [];
    for (const x of r.rows) {
      const ev = await this.pool.query<{ state: string; at: Date }>('select state, at from help_request_event where request_id = $1 order by at', [x.id]);
      // A referral about someone else: the referrer learns only that it was received or withdrawn, never how the fund
      // handled another person's need (D-024, security review #10).
      const referral = !!me && x.subject_person_id !== me.personId;
      const timeline = ev.rows.filter(e => !referral || ['received', 'withdrawn'].includes(e.state)).map(e => ({ state: e.state, at: e.at.toISOString() }));
      // The amount he asked for is his own entry; the case's target and the treasurer's reason for changing it are
      // shown only to someone asking for himself (a referrer never learns how the fund handled the need).
      const note = !referral && x.target_note_ct ? open({ ciphertext: x.target_note_ct, iv: x.target_note_iv!, tag: x.target_note_tag! }) : null;
      out.push({
        id: x.id, category: x.category, state: referral && x.state !== 'withdrawn' ? 'received' : x.state, consent: x.consent_by_subject, createdAt: x.created_at.toISOString(), timeline, referral,
        amount: x.amount_sar === null ? null : Number(x.amount_sar),
        ...(!referral && x.case_target !== null ? { caseTarget: Number(x.case_target), targetNote: note } : {}),
      });
    }
    return out;
  }

  /** Referrals about me waiting for my consent. The referrer is never named (UX-SPEC §5 «Discretion»). */
  async referralsForMe(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) return [];
    const r = await this.pool.query<{ id: string; category: Category; text_ct: Buffer; text_iv: Buffer; text_tag: Buffer; amount_sar: string | null }>(
      `select id, category, text_ct, text_iv, text_tag, amount_sar from help_request where subject_person_id = $1 and consent_by_subject = 'pending' and state = 'received'`, [me.personId]);
    return r.rows.map(x => ({ id: x.id, category: x.category, text: open({ ciphertext: x.text_ct, iv: x.text_iv, tag: x.text_tag }), amount: x.amount_sar === null ? null : Number(x.amount_sar) }));
  }

  async answerReferral(accountId: string, id: string, answer: unknown) {
    if (answer !== 'yes' && answer !== 'no') throw bad('answer_invalid');
    const me = await personOfAccount(this.pool, accountId);
    if (!me || !isId(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const h = (await c.query<{ fund_id: string; consent_by_subject: string }>('select fund_id, consent_by_subject from help_request where id = $1 and subject_person_id = $2 for update', [id, me.personId])).rows[0];
      if (!h || h.consent_by_subject !== 'pending') throw new NotFoundException({ error: 'not_found' });
      if (answer === 'no') {
        // Refused: the narrative is deleted at once; only that a request existed remains.
        await c.query(`update help_request set consent_by_subject = 'refused', state = 'withdrawn', text_ct = null, text_iv = null, text_tag = null, amount_sar = null, updated_at = now() where id = $1`, [id]);
        await c.query(`insert into help_request_event (request_id, state) values ($1, 'withdrawn')`, [id]);
        return { state: 'withdrawn' };
      }
      await c.query(`update help_request set consent_by_subject = 'given', updated_at = now() where id = $1`, [id]);
      await this.notify(c, await this.treasurerOf(h.fund_id), 'help_request', `help:${id}`, `help:${id}`);
      return { state: 'received' };
    });
  }

  /** Withdrawal (after the screen's confirmation step) deletes the details (FR-063). */
  async withdraw(accountId: string, id: string) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(
      `update help_request set state = 'withdrawn', text_ct = null, text_iv = null, text_tag = null, amount_sar = null, updated_at = now()
        where id = $1 and requester_account_id = $2 and state in ('received', 'reviewing')`, [id, accountId]);
    if (!r.rowCount) throw new ConflictException({ error: 'cannot_withdraw' });
    await this.pool.query(`insert into help_request_event (request_id, state) values ($1, 'withdrawn')`, [id]);
    return { state: 'withdrawn' };
  }

  async caseView(accountId: string, caseId: string) {
    const { fund } = await this.requireFund(accountId);
    if (!isId(caseId)) throw new NotFoundException({ error: 'not_found' });
    const c = (await this.pool.query<{ id: string; public_title: string; category: Category; target_sar: string; state: string }>('select * from fund_case where id = $1 and fund_id = $2', [caseId, fund.id])).rows[0];
    if (!c) throw new NotFoundException({ error: 'not_found' });
    const k = await this.pool.query<{ amount_sar: string; state: string; visibility: string; account_id: string | null; anonymous_code: string; given: string | null }>(
      `select k.amount_sar, k.state, k.visibility, k.account_id, k.anonymous_code,
              (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = k.account_id) as given
         from contribution k where k.case_id = $1 order by k.created_at`, [caseId]);
    const owner = await this.isOwner(accountId, caseId);
    return {
      id: c.id, title: c.public_title, category: c.category, target: Number(c.target_sar), state: c.state,
      raised: k.rows.filter(x => x.state === 'matched').reduce((s, x) => s + Number(x.amount_sar), 0),
      // Names: «يظهر اسمي» to everyone; «للمستفيد فقط» to the case owner; never the others (D-082).
      donors: k.rows.filter(x => x.state === 'matched' && (x.visibility === 'public' || (owner && x.visibility === 'beneficiary_only'))).map(x => x.given ?? ''),
      mine: k.rows.filter(x => x.account_id === accountId).map(x => ({ amount: Number(x.amount_sar), state: x.state, code: x.anonymous_code })),
      owner,
    };
  }

  /** The case owner: the subject of the request if registered, otherwise its requester. */
  private async isOwner(accountId: string, caseId: string): Promise<boolean> {
    const r = await this.pool.query<{ requester: string; subject_acc: string | null }>(
      `select h.requester_account_id as requester, p.account_id as subject_acc from fund_case c join help_request h on h.id = c.request_id join person p on p.id = h.subject_person_id where c.id = $1`, [caseId]);
    const x = r.rows[0];
    return !!x && (x.subject_acc ?? x.requester) === accountId;
  }

  /** The donor declares his own bank transfer (FR-061). Nothing is paid here. */
  async contribute(accountId: string, caseId: string, b: Record<string, unknown>) {
    const { fund } = await this.requireFund(accountId);
    if (!isId(caseId)) throw new NotFoundException({ error: 'not_found' });
    const c = (await this.pool.query<{ state: string }>(`select state from fund_case where id = $1 and fund_id = $2`, [caseId, fund.id])).rows[0];
    if (!c || c.state !== 'open') throw new NotFoundException({ error: 'not_found' });
    const amount = money(b.amount);
    if (!amount) throw bad('amount_invalid');
    const ref = typeof b.transferReference === 'string' ? b.transferReference.trim() : '';
    if (ref.length < 3 || ref.length > 60) throw bad('reference_invalid');
    if (b.purpose !== 'sadaqa' && b.purpose !== 'zakat') throw bad('purpose_invalid');
    if (b.purpose === 'zakat' && !(await this.pool.query(`select 1 from fund_account where fund_id = $1 and purpose = 'zakat'`, [fund.id])).rowCount) throw bad('no_zakat_account');
    if (!VIS.includes(b.visibility as (typeof VIS)[number])) throw bad('visibility_invalid');
    const hidden = b.visibility === 'hidden';
    const code = `Q-${randomBytes(4).toString('hex').toUpperCase()}`;
    const s = hidden ? seal(accountId) : null;
    return tx(this.pool, async t => {
      await t.query(
        `insert into contribution (case_id, account_id, account_ct, account_iv, account_tag, purpose, amount_sar, transfer_reference, anonymous_code, visibility)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [caseId, hidden ? null : accountId, s?.ciphertext ?? null, s?.iv ?? null, s?.tag ?? null, b.purpose, amount, ref, code, b.visibility]);
      await this.notify(t, await this.treasurerOf(fund.id), 'contribution_declared', `fund:${fund.id}`, `contrib:${code}`);
      return { code, state: 'declared' };
    });
  }

  // ---------- confidential messages (FR-062) ----------
  async helperThread(accountId: string, caseId: string) {
    const v = await this.caseView(accountId, caseId);
    if (v.owner) throw new ForbiddenException({ error: 'owner_side' });
    const t = (await this.pool.query<{ id: string }>('select id from anon_thread where case_id = $1 and helper_account_id = $2', [caseId, accountId])).rows[0];
    const m = t ? (await this.pool.query<{ side: string; body: string; at: Date }>('select side, body, at from anon_message where thread_id = $1 order by at', [t.id])).rows : [];
    return m.map(x => ({ mine: x.side === 'helper', body: x.body, at: x.at.toISOString() }));
  }
  async helperSend(accountId: string, caseId: string, body: unknown) {
    const v = await this.caseView(accountId, caseId);
    if (v.owner) throw new ForbiddenException({ error: 'owner_side' });
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text || text.length > 1000) throw bad('body_invalid');
    if (/(\+?\d[\d\s-]{7,})|@|wa\.me/.test(text)) throw bad('no_contact_details'); // relayed without names or numbers
    await this.pool.query('insert into anon_thread (case_id, helper_account_id) values ($1, $2) on conflict do nothing', [caseId, accountId]);
    const t = (await this.pool.query<{ id: string }>('select id from anon_thread where case_id = $1 and helper_account_id = $2', [caseId, accountId])).rows[0]!;
    await this.pool.query(`insert into anon_message (thread_id, side, body) values ($1, 'helper', $2)`, [t.id, text]);
    return { ok: true };
  }
  async ownerThreads(accountId: string, caseId: string) {
    await this.requireFund(accountId);
    if (!isId(caseId) || !(await this.isOwner(accountId, caseId))) throw new NotFoundException({ error: 'not_found' });
    const t = await this.pool.query<{ id: string }>('select id from anon_thread where case_id = $1 order by created_at', [caseId]);
    const out = [];
    for (const [i, x] of t.rows.entries()) {
      const m = await this.pool.query<{ side: string; body: string; at: Date }>('select side, body, at from anon_message where thread_id = $1 order by at', [x.id]);
      out.push({ id: x.id, label: `فاعل خير ${i + 1}`, messages: m.rows.map(y => ({ mine: y.side === 'owner', body: y.body, at: y.at.toISOString() })) });
    }
    return out;
  }
  async ownerReply(accountId: string, threadId: string, body: unknown) {
    if (!isId(threadId)) throw new NotFoundException({ error: 'not_found' });
    const t = (await this.pool.query<{ case_id: string }>('select case_id from anon_thread where id = $1', [threadId])).rows[0];
    if (!t || !(await this.isOwner(accountId, t.case_id))) throw new NotFoundException({ error: 'not_found' });
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text || text.length > 1000) throw bad('body_invalid');
    if (/(\+?\d[\d\s-]{7,})|@|wa\.me/.test(text)) throw bad('no_contact_details');
    await this.pool.query(`insert into anon_message (thread_id, side, body) values ($1, 'owner', $2)`, [threadId, text]);
    return { ok: true };
  }

  // ---------- treasurer console (FR-064): every read of a case is audited ----------
  private async treasurerFund(accountId: string) {
    const { fund } = await this.requireFund(accountId);
    if (!(await this.roles.has(accountId, 'fund_treasurer', fund.id))) throw new ForbiddenException({ error: 'not_treasurer' });
    return fund;
  }

  async tRequests(accountId: string) {
    const fund = await this.treasurerFund(accountId);
    const r = await this.pool.query<{ id: string; category: Category; state: string; consent_by_subject: string; text_ct: Buffer | null; text_iv: Buffer; text_tag: Buffer; created_at: Date; requester: string; subject: string; referral: boolean; amount_sar: string | null; case_id: string | null; case_target: string | null }>(
      `select h.id, h.category, h.state, h.consent_by_subject, h.text_ct, h.text_iv, h.text_tag, h.created_at, h.amount_sar,
              (select c.id from fund_case c where c.request_id = h.id order by c.created_at limit 1) as case_id,
              (select c.target_sar from fund_case c where c.request_id = h.id order by c.created_at limit 1) as case_target,
              (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = h.requester_account_id) as requester,
              (select given from person_name where person_id = h.subject_person_id) as subject,
              h.subject_person_id <> coalesce((select id from person where account_id = h.requester_account_id), h.subject_person_id) as referral
         from help_request h where h.fund_id = $1 and h.consent_by_subject <> 'pending' and h.state not in ('withdrawn') order by h.created_at desc`, [fund.id]);
    await this.roles.audit(this.pool, accountId, 'fund.read_requests', `fund:${fund.id}`, { count: r.rowCount });
    return r.rows.map(x => ({
      id: x.id, category: x.category, state: x.state, createdAt: x.created_at.toISOString(), requester: x.requester, subject: x.subject, referral: x.referral,
      text: x.text_ct ? open({ ciphertext: x.text_ct, iv: x.text_iv, tag: x.text_tag }) : null,
      amount: x.amount_sar === null ? null : Number(x.amount_sar), // what the requester said he needs (owner, 2026-11-24)
      caseId: x.case_id, caseTarget: x.case_target === null ? null : Number(x.case_target),
    }));
  }

  async tSetState(accountId: string, id: string, state: unknown) {
    const fund = await this.treasurerFund(accountId);
    if (!['reviewing', 'approved', 'helped', 'closed', 'declined'].includes(state as string)) throw bad('state_invalid');
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const r = await c.query<{ requester_account_id: string }>(
        `update help_request set state = $3, updated_at = now(), purge_after = case when $3 in ('closed', 'declined') then now() + make_interval(days => $4) else null end
          where id = $1 and fund_id = $2 and state not in ('withdrawn') returning requester_account_id`, [id, fund.id, state, PURGE_DAYS]);
      if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
      await c.query('insert into help_request_event (request_id, state) values ($1, $2)', [id, state]);
      await this.notify(c, [r.rows[0]!.requester_account_id], 'help_request_state', `help:${id}`, `state:${id}:${state}`);
      await this.roles.audit(c, accountId, 'fund.request_state', `help:${id}`, { state });
      return { state };
    });
  }

  /**
   * Opens the anonymised case for an approved request. Its target is the amount the requester asked for; the treasurer
   * does not invent one (owner, 2026-11-24). He may set another target only with a reason, which is kept sealed with
   * the request and shown to the requester. Older requests without an amount still need a target from him.
   * One case per request: opening it twice returns the same case.
   */
  async tOpenCase(accountId: string, requestId: string, b: Record<string, unknown>) {
    const fund = await this.treasurerFund(accountId);
    const title = typeof b.publicTitle === 'string' ? b.publicTitle.trim() : '';
    if (title.length < 3 || title.length > 120) throw bad('title_invalid');
    const given = b.target === undefined || b.target === null || b.target === '' ? null : money(b.target);
    if (given === null && b.target !== undefined && b.target !== null && b.target !== '') throw bad('amount_invalid');
    if (!isId(requestId)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const h = (await c.query<{ category: Category; state: string; amount_sar: string | null }>(
        `select category, state, amount_sar from help_request where id = $1 and fund_id = $2 and consent_by_subject <> 'pending' for update`, [requestId, fund.id])).rows[0];
      if (!h || !['reviewing', 'approved'].includes(h.state)) throw new ConflictException({ error: 'request_not_approved' });
      const existing = (await c.query<{ id: string }>(`select id from fund_case where request_id = $1 and state <> 'closed' order by created_at limit 1`, [requestId])).rows[0];
      if (existing) return { id: existing.id };
      const asked = h.amount_sar === null ? null : Number(h.amount_sar);
      const target = given ?? asked;
      if (!target) throw bad('amount_invalid'); // an older request without an amount: the treasurer enters one
      const changed = asked !== null && target !== asked;
      const reason = typeof b.reason === 'string' ? b.reason.replace(/\s+/g, ' ').trim() : '';
      if (changed && (reason.length < 3 || reason.length > 300)) throw bad('target_reason_required');
      if (changed) {
        const n = seal(reason);
        await c.query('update help_request set target_note_ct = $2, target_note_iv = $3, target_note_tag = $4, updated_at = now() where id = $1', [requestId, n.ciphertext, n.iv, n.tag]);
      }
      const r = await c.query<{ id: string }>('insert into fund_case (fund_id, request_id, public_title, category, target_sar, created_by) values ($1, $2, $3, $4, $5, $6) returning id', [fund.id, requestId, title, h.category, target, accountId]);
      await this.roles.audit(c, accountId, 'fund.open_case', `case:${r.rows[0]!.id}`, { request: requestId, ...(changed ? { targetChanged: true } : {}) });
      return { id: r.rows[0]!.id };
    });
  }

  async tContributions(accountId: string) {
    const fund = await this.treasurerFund(accountId);
    const r = await this.pool.query<{ id: string; case_title: string; purpose: string; amount_sar: string; transfer_reference: string; anonymous_code: string; visibility: string; state: string; given: string | null; created_at: Date }>(
      `select k.id, c.public_title as case_title, k.purpose, k.amount_sar, k.transfer_reference, k.anonymous_code, k.visibility, k.state, k.created_at,
              (select pn.given from person p join person_name pn on pn.person_id = p.id where p.account_id = k.account_id) as given
         from contribution k join fund_case c on c.id = k.case_id where c.fund_id = $1 order by k.created_at desc`, [fund.id]);
    await this.roles.audit(this.pool, accountId, 'fund.read_contributions', `fund:${fund.id}`);
    // «لا يظهر لأحد، ولا لأمين الصندوق»: only the anonymous code (D-082).
    return r.rows.map(x => ({ id: x.id, case: x.case_title, purpose: x.purpose, amount: Number(x.amount_sar), reference: x.transfer_reference, code: x.anonymous_code, state: x.state, donor: x.visibility === 'hidden' ? null : x.given, createdAt: x.created_at.toISOString() }));
  }

  async tMatch(accountId: string, id: string, state: unknown) {
    const fund = await this.treasurerFund(accountId);
    if (state !== 'matched' && state !== 'rejected') throw bad('state_invalid');
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(
      `update contribution k set state = $3, matched_by = $4, matched_at = now() from fund_case c where k.id = $1 and c.id = k.case_id and c.fund_id = $2 and k.state = 'declared'`, [id, fund.id, state, accountId]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
    await this.roles.audit(this.pool, accountId, `fund.contribution_${state}`, `contribution:${id}`);
    return { state };
  }

  async tDisburse(accountId: string, caseId: string, b: Record<string, unknown>) {
    const fund = await this.treasurerFund(accountId);
    const amount = money(b.amount);
    if (!amount) throw bad('amount_invalid');
    if (b.purpose !== 'sadaqa' && b.purpose !== 'zakat') throw bad('purpose_invalid');
    if (!isId(caseId)) throw new NotFoundException({ error: 'not_found' });
    const c = (await this.pool.query('select 1 from fund_case where id = $1 and fund_id = $2', [caseId, fund.id])).rowCount;
    if (!c) throw new NotFoundException({ error: 'not_found' });
    let second: string | null = null;
    if (b.secondApproverPersonId !== undefined) {
      if (!isId(b.secondApproverPersonId)) throw bad('approver_invalid');
      second = (await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [b.secondApproverPersonId])).rows[0]?.account_id ?? null;
      // A second approver must hold a role in this fund (treasurer or reviewer) (security review #7).
      if (!second || second === accountId || !((await this.roles.has(second, 'fund_treasurer', fund.id)) || (await this.roles.has(second, 'fund_reviewer', fund.id)))) throw bad('approver_invalid');
    }
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 300) : null;
    return tx(this.pool, async t => {
      // Lock the fund so two disbursements cannot both pass the balance check (security review #7).
      await t.query('select 1 from fund where id = $1 for update', [fund.id]);
      // Zakat out only from zakat in, sadaqa from sadaqa: separate ledgers (D-023).
      const bal = await this.ledger(fund.id, t);
      if (amount > bal[b.purpose as 'sadaqa' | 'zakat'].balance) throw new ConflictException({ error: 'insufficient_balance' });
      const r = await t.query<{ id: string }>('insert into disbursement (case_id, purpose, amount_sar, approved_by_1, approved_by_2, approval_note) values ($1, $2, $3, $4, $5, $6) returning id', [caseId, b.purpose, amount, accountId, second, note]);
      await this.roles.audit(t, accountId, 'fund.disburse', `case:${caseId}`, { amount, purpose: b.purpose, second: !!second });
      return { id: r.rows[0]!.id };
    });
  }

  private async ledger(fundId: string, db: Pool | PoolClient = this.pool) {
    const r = await db.query<{ purpose: 'sadaqa' | 'zakat'; inn: string; out: string }>(
      `select p.purpose,
              coalesce((select sum(k.amount_sar) from contribution k join fund_case c on c.id = k.case_id where c.fund_id = $1 and k.state = 'matched' and k.purpose = p.purpose), 0) as inn,
              coalesce((select sum(d.amount_sar) from disbursement d join fund_case c on c.id = d.case_id where c.fund_id = $1 and d.purpose = p.purpose), 0) as out
         from (values ('sadaqa'), ('zakat')) as p(purpose)`, [fundId]);
    const o = { sadaqa: { in: 0, out: 0, balance: 0 }, zakat: { in: 0, out: 0, balance: 0 } };
    for (const x of r.rows) o[x.purpose] = { in: Number(x.inn), out: Number(x.out), balance: Number(x.inn) - Number(x.out) };
    return o;
  }
  async tLedger(accountId: string) {
    const fund = await this.treasurerFund(accountId);
    return this.ledger(fund.id);
  }
  async tThreads(accountId: string, caseId: string) {
    const fund = await this.treasurerFund(accountId);
    if (!isId(caseId)) throw new NotFoundException({ error: 'not_found' });
    const t = await this.pool.query<{ id: string }>('select t.id from anon_thread t join fund_case c on c.id = t.case_id where c.id = $1 and c.fund_id = $2', [caseId, fund.id]);
    await this.roles.audit(this.pool, accountId, 'fund.read_messages', `case:${caseId}`); // the treasurer can read for safety, audited
    const out = [];
    for (const [i, x] of t.rows.entries()) {
      const m = await this.pool.query<{ side: string; body: string; at: Date }>('select side, body, at from anon_message where thread_id = $1 order by at', [x.id]);
      out.push({ label: `فاعل خير ${i + 1}`, messages: m.rows.map(y => ({ side: y.side, body: y.body, at: y.at.toISOString() })) });
    }
    return out;
  }

  /** The family group a member could set a fund up for (used by the admin console). */
  async groupOfPerson(personId: string) { return lineageGroup(this.pool, personId); }
}

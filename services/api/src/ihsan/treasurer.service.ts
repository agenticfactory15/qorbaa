import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { lineageGroup, personOfAccount } from '../persons/persons';
import { seal } from '../relatives/notes.crypto';
import { RolesService } from '../roles/roles.service';
import { checkLegalName, normalizeIban } from './ihsan.service';
import { fundSummary } from './fund-summary';

// Enabling an existing family fund through its treasurer (#31). The fund may already exist outside Qurba; nothing here
// founds one. A verified member names its treasurer; three different verified members of the same family confirm (the
// nomination counts for its author); the nominee accepts; only then he holds the role, enables the fund in Qurba, enters
// its summary and adds other treasurers, who accept too. «ليس هو» is recorded and blocks the grant while it is not
// outweighed (objections must stay fewer than confirmations). Every step is checked on the server and audited.

export const CONFIRMATIONS_NEEDED = 3;
const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const amount = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null;
  const n = typeof x === 'number' ? x : Number(String(x).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) throw bad('amount_invalid');
  return Math.round(n * 100) / 100;
};

interface NomRow { id: string; group_id: string; fund_id: string | null; nominee_person_id: string; nominee_account_id: string; nominated_by: string; via: 'family' | 'treasurer' | 'moderator'; nominee_answer: string; state: string }

@Injectable()
export class TreasurerService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(RolesService) private readonly roles: RolesService) {}

  /** A verified member and his family (the lineage family group: funds of branches are never mixed). */
  private async member(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new ForbiddenException({ error: 'no_person' });
    const group = await lineageGroup(this.pool, me.personId);
    if (!group) throw new ConflictException({ error: 'no_family' });
    const comp = (await this.kinship.componentOf(me.personId)).component;
    return { ...me, group, comp };
  }
  private async fundOfGroup(c: Pool | PoolClient, group: string) {
    return (await c.query<{ id: string; status: string; legal_name: string }>(`select id, status, legal_name from fund where group_id = $1 and status <> 'suspended' limit 1`, [group])).rows[0] ?? null;
  }
  private async treasurers(c: Pool | PoolClient, fundId: string): Promise<string[]> {
    return (await c.query<{ account_id: string }>(`select account_id from role_assignment where role = 'fund_treasurer' and scope_id = $1 and ends is null`, [fundId])).rows.map(r => r.account_id);
  }
  /** «خالد بن سعد بن ... الاصطناعي»: the father line (up to six names), then the family, so the right person is named. */
  private async nasab(personId: string): Promise<string> {
    const kin = await this.kinship.engineFor(personId);
    const ids = [personId];
    for (let cur = kin?.parents(personId).find(p => kin.male(p)); cur && kin && ids.length < 6; cur = kin.parents(cur).find(p => kin.male(p))) ids.push(cur);
    const r = await this.pool.query<{ person_id: string; given: string; family: string | null }>('select person_id, given, family from person_name where person_id = any($1::uuid[])', [ids]);
    const by = new Map(r.rows.map(x => [x.person_id, x]));
    const names = ids.map(i => by.get(i)?.given ?? '؟');
    const family = by.get(personId)?.family;
    return names[0] + (names.length > 1 ? (kin && !kin.male(personId) ? ' بنت ' : ' بن ') + names.slice(1).join(' بن ') : '') + (family ? ` ${family}` : '');
  }
  private async nameOfAccount(accountId: string): Promise<string | null> {
    const p = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [accountId])).rows[0];
    return p ? this.nasab(p.id) : null;
  }
  private async notify(c: Pool | PoolClient, account: string, kind: string, ref: string) {
    await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, $2, $3, $4) on conflict do nothing`, [account, kind, ref, `${kind}:${ref}`]);
  }

  /** What every verified member sees in إحسان before the fund is enabled: who is named, how many confirmed, his own answer. */
  async status(accountId: string) {
    const me = await this.member(accountId);
    const fund = await this.fundOfGroup(this.pool, me.group);
    const tr = fund ? await this.treasurers(this.pool, fund.id) : [];
    const r = await this.pool.query<NomRow & { given: string; confirms: number; objections: number; mine: string | null }>(
      `select n.*, pn.given,
              (select count(*)::int from fund_nomination_vote v where v.nomination_id = n.id and v.answer = 'confirm') as confirms,
              (select count(*)::int from fund_nomination_vote v where v.nomination_id = n.id and v.answer = 'not_him') as objections,
              (select v.answer from fund_nomination_vote v where v.nomination_id = n.id and v.account_id = $2) as mine
         from fund_nomination n join person_name pn on pn.person_id = n.nominee_person_id
        where n.group_id = $1 and n.state = 'open' order by n.created_at`, [me.group, accountId]);
    const kin = (await this.kinship.engineFor(me.personId))!;
    const family = (await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [me.group])).rows[0]!.name;
    const isTreasurer = tr.includes(accountId);
    const mineInv = r.rows.filter(n => n.nominee_account_id === accountId && n.nominee_answer === 'pending');
    // A treasurer sees, by full name, whom the treasurers invited and who has not answered yet (owner, 2026-11-24).
    const pendingTreasurers = isTreasurer
      ? await Promise.all(r.rows.filter(n => n.via === 'treasurer' && n.nominee_answer === 'pending').map(async n => ({ id: n.id, name: await this.nasab(n.nominee_person_id), invitedBy: await this.nameOfAccount(n.nominated_by) })))
      : [];
    return {
      family,
      // «صندوق الأسرة لم يُفعّل في قُربى بعد»: not a claim that the fund does not exist.
      state: fund?.status === 'enabled' ? 'enabled' : tr.length ? 'awaiting_activation' : 'not_activated',
      isTreasurer,
      needed: CONFIRMATIONS_NEEDED,
      nominations: r.rows.filter(n => n.via === 'family').map(n => ({
        id: n.id, name: n.given, title: n.nominee_person_id === me.personId ? 'أنت' : kin.title(me.personId, n.nominee_person_id),
        confirms: n.confirms, objections: n.objections, mine: n.mine, accepted: n.nominee_answer === 'accepted',
        isNominee: n.nominee_account_id === accountId,
      })),
      // Invitations to this member to become a treasurer (named by the family, or added by a treasurer).
      // An invitation from a treasurer names him, so the invitee knows who asked.
      invitations: await Promise.all(mineInv.map(async n => ({ id: n.id, via: n.via, ...(n.via === 'treasurer' ? { invitedBy: await this.nameOfAccount(n.nominated_by) } : {}) }))),
      ...(isTreasurer ? { pendingTreasurers } : {}),
    };
  }

  /** «أرشّح أمين الصندوق»: a registered member of the same family, not oneself. The nomination is its author's confirmation. */
  async nominate(accountId: string, personId: unknown) {
    const me = await this.member(accountId);
    if (!isId(personId)) throw bad('person_invalid');
    if (personId === me.personId) throw bad('self_nomination');
    const p = (await this.pool.query<{ account_id: string | null; component_id: string | null }>('select account_id, component_id from person where id = $1', [personId])).rows[0];
    // In the same family (lineage group) and in Qurba with an account, so he can accept.
    if (!p || p.component_id !== me.comp || (await lineageGroup(this.pool, personId)) !== me.group) throw bad('not_in_family');
    if (!p.account_id) throw bad('not_registered');
    const nominee = p.account_id;
    return tx(this.pool, async c => {
      // D-221: in «متوازن» and «محافظ» (or a custom choice) the moderator designates the first treasurer instead.
      const sel = (await c.query<{ selection: string }>('select selection from fund_policy where family_id = $1 order by version desc limit 1', [me.group])).rows[0]?.selection;
      if (sel === 'moderator') throw new ConflictException({ error: 'selection_by_moderator' });
      const fund = await this.fundOfGroup(c, me.group);
      if (fund && (await this.treasurers(c, fund.id)).length) throw new ConflictException({ error: 'fund_has_treasurer' });
      // Naming someone already named confirms the same nomination (no second, competing count for the same person).
      const open = (await c.query<{ id: string }>(`select id from fund_nomination where group_id = $1 and nominee_person_id = $2 and state = 'open'`, [me.group, personId])).rows[0];
      const id = open?.id ?? (await c.query<{ id: string }>(
        `insert into fund_nomination (group_id, nominee_person_id, nominee_account_id, nominated_by, via) values ($1, $2, $3, $4, 'family') returning id`,
        [me.group, personId, nominee, accountId])).rows[0]!.id;
      await c.query(`insert into fund_nomination_vote (nomination_id, account_id, answer) values ($1, $2, 'confirm') on conflict (nomination_id, account_id) do update set answer = 'confirm', at = now()`, [id, accountId]);
      if (!open) await this.notify(c, nominee, 'fund_nomination', `nomination:${id}`);
      await this.roles.audit(c, accountId, open ? 'fund.nomination_confirm' : 'fund.nominate', `nomination:${id}`, { person: personId });
      await this.maybeGrant(c, id);
      return { id };
    });
  }

  private async openNomination(c: Pool | PoolClient, id: unknown, me: { group: string }) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    const n = (await c.query<NomRow>('select * from fund_nomination where id = $1 for update', [id])).rows[0];
    if (!n || n.group_id !== me.group) throw new NotFoundException({ error: 'not_found' }); // never another family's
    if (n.state !== 'open') throw new ConflictException({ error: 'nomination_closed' });
    return n;
  }

  /** «أؤكد» or «ليس هو»: one answer per member account; changing it replaces it. */
  async vote(accountId: string, id: unknown, answer: unknown) {
    const me = await this.member(accountId);
    if (answer !== 'confirm' && answer !== 'not_him') throw bad('answer_invalid');
    return tx(this.pool, async c => {
      const n = await this.openNomination(c, id, me);
      if (n.via !== 'family') throw new NotFoundException({ error: 'not_found' });
      if (n.nominee_account_id === accountId) throw new ForbiddenException({ error: 'own_nomination' }); // he accepts; he does not confirm himself
      await c.query(`insert into fund_nomination_vote (nomination_id, account_id, answer) values ($1, $2, $3) on conflict (nomination_id, account_id) do update set answer = excluded.answer, at = now()`, [n.id, accountId, answer]);
      await this.roles.audit(c, accountId, answer === 'confirm' ? 'fund.nomination_confirm' : 'fund.nomination_object', `nomination:${n.id}`);
      return { state: await this.maybeGrant(c, n.id) };
    });
  }

  /** Withdrawing one's confirmation or objection before the grant. */
  async unvote(accountId: string, id: unknown) {
    const me = await this.member(accountId);
    return tx(this.pool, async c => {
      const n = await this.openNomination(c, id, me);
      await c.query('delete from fund_nomination_vote where nomination_id = $1 and account_id = $2', [n.id, accountId]);
      await this.roles.audit(c, accountId, 'fund.nomination_withdraw_vote', `nomination:${n.id}`);
      return { state: 'open' };
    });
  }

  /** The nominee accepts or declines. Declining ends the nomination whatever the confirmations. */
  async answer(accountId: string, id: unknown, accept: unknown) {
    const me = await this.member(accountId);
    return tx(this.pool, async c => {
      const n = await this.openNomination(c, id, me);
      if (n.nominee_account_id !== accountId) throw new ForbiddenException({ error: 'nominee_only' });
      if (accept === true) {
        await c.query(`update fund_nomination set nominee_answer = 'accepted' where id = $1`, [n.id]);
        await this.roles.audit(c, accountId, 'fund.nomination_accept', `nomination:${n.id}`);
        return { state: await this.maybeGrant(c, n.id) };
      }
      await c.query(`update fund_nomination set nominee_answer = 'declined', state = 'declined', decided_at = now() where id = $1`, [n.id]);
      await this.roles.audit(c, accountId, 'fund.nomination_decline', `nomination:${n.id}`);
      return { state: 'declined' };
    });
  }

  /**
   * The grant, checked after every answer: three different confirmations (fewer objections than confirmations) and the
   * nominee's acceptance for a family nomination; acceptance alone for a treasurer's addition. The first family grant
   * creates the fund's record in Qurba (a draft until the treasurer enables it) and closes the other nominations.
   */
  private async maybeGrant(c: PoolClient, id: string): Promise<string> {
    const n = (await c.query<NomRow>('select * from fund_nomination where id = $1', [id])).rows[0]!;
    if (n.state !== 'open' || n.nominee_answer !== 'accepted') return 'open';
    if (n.via === 'family') {
      const v = (await c.query<{ confirms: number; objections: number }>(
        `select count(*) filter (where answer = 'confirm')::int as confirms, count(*) filter (where answer = 'not_him')::int as objections from fund_nomination_vote where nomination_id = $1`, [id])).rows[0]!;
      if (v.confirms < CONFIRMATIONS_NEEDED || v.objections >= v.confirms) return 'open';
    }
    let fund = n.fund_id ? { id: n.fund_id } : await this.fundOfGroup(c, n.group_id);
    if ((n.via === 'family' || n.via === 'moderator') && fund && (await this.treasurers(c, fund.id)).length) return 'open'; // someone was granted first
    if (!fund) {
      const comp = (await c.query<{ component_id: string | null }>('select component_id from person where id = $1', [n.nominee_person_id])).rows[0]?.component_id ?? null;
      fund = (await c.query<{ id: string }>(`insert into fund (group_id, component_id, legal_name) values ($1, $2, '') returning id`, [n.group_id, comp])).rows[0]!;
    }
    await c.query(`insert into role_assignment (account_id, role, scope_type, scope_id, granted_by) values ($1, 'fund_treasurer', 'fund', $2, $3)`, [n.nominee_account_id, fund.id, n.nominated_by]);
    await c.query(`update fund_nomination set state = 'granted', fund_id = $2, decided_at = now() where id = $1`, [id, fund.id]);
    if (n.via === 'family') await c.query(`update fund_nomination set state = 'closed', decided_at = now() where group_id = $1 and via = 'family' and state = 'open' and id <> $2`, [n.group_id, id]);
    await this.notify(c, n.nominee_account_id, 'fund_granted', `fund:${fund.id}`);
    await this.roles.audit(c, null, 'fund.treasurer_granted', `fund:${fund.id}`, { account: n.nominee_account_id, nomination: id, via: n.via });
    return 'granted';
  }

  private async treasurerFund(accountId: string) {
    const me = await this.member(accountId);
    const fund = await this.fundOfGroup(this.pool, me.group);
    if (!fund || !(await this.treasurers(this.pool, fund.id)).includes(accountId)) throw new ForbiddenException({ error: 'treasurer_only' });
    return { me, fund };
  }

  /**
   * The treasurer enables the existing fund in Qurba: its registered name (any name, owner 2026-11-24) and its accounts
   * (zakat in its own account, D-023). No licence number is asked for or kept.
   */
  async activate(accountId: string, b: Record<string, unknown>) {
    const { fund } = await this.treasurerFund(accountId);
    // D-223: once enabled, its accounts change only through a re-authenticated, approved change.
    if (fund.status === 'enabled') throw new ConflictException({ error: 'use_account_change' });
    const legalName = typeof b.legalName === 'string' ? b.legalName.replace(/\s+/g, ' ').trim() : '';
    const err = checkLegalName(legalName);
    if (err) throw bad(err);
    const accounts = Array.isArray(b.accounts) ? b.accounts as { purpose?: unknown; bank?: unknown; iban?: unknown }[] : [];
    if (!accounts.some(a => a.purpose === 'sadaqa')) throw bad('sadaqa_account_required');
    const clean = accounts.map(a => {
      const iban = normalizeIban(a.iban);
      if ((a.purpose !== 'sadaqa' && a.purpose !== 'zakat') || !iban || typeof a.bank !== 'string' || !a.bank.trim()) throw bad('account_invalid');
      return { purpose: a.purpose, bank: a.bank.trim().slice(0, 60), iban };
    });
    if (new Set(clean.map(a => a.purpose)).size !== clean.length) throw bad('account_invalid');
    if (new Set(clean.map(a => a.iban)).size !== clean.length) throw bad('zakat_needs_own_account');
    return tx(this.pool, async c => {
      await c.query('delete from fund_account where fund_id = $1', [fund.id]);
      for (const a of clean) { const s = seal(a.iban); await c.query('insert into fund_account (fund_id, purpose, bank, iban_ct, iban_iv, iban_tag) values ($1, $2, $3, $4, $5, $6)', [fund.id, a.purpose, a.bank, s.ciphertext, s.iv, s.tag]); }
      // D-100: a private family fund, enabled by its confirmed treasurer; no licence number (fund.ncnp_licence_no unused).
      await c.query(`update fund set legal_name = $2, status = 'enabled', licence_verified_at = now(), verified_by = $3 where id = $1`, [fund.id, legalName, accountId]);
      await this.roles.audit(c, accountId, 'fund.activate', `fund:${fund.id}`, { accounts: clean.map(a => a.purpose) });
      return { status: 'enabled' };
    });
  }

  /** The summary every verified member sees, entered by a treasurer (shown as entered by hand, with its date and source). */
  async setFigures(accountId: string, b: Record<string, unknown>) {
    const { fund } = await this.treasurerFund(accountId);
    const asOf = typeof b.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.asOf) && !Number.isNaN(Date.parse(b.asOf)) && Date.parse(b.asOf) <= Date.now() + 86_400_000 ? b.asOf : null;
    if (!asOf) throw bad('date_invalid');
    const source = typeof b.source === 'string' ? b.source.trim().slice(0, 200) : '';
    if (source.length < 3) throw bad('source_required');
    const balance = amount(b.balance), contributions = amount(b.contributions), disbursements = amount(b.disbursements);
    if (balance === null) throw bad('amount_invalid');
    await this.pool.query(
      `update fund set balance_sar = $2, contributions_sar = $3, disbursements_sar = $4, figures_as_of = $5, figures_source = $6, figures_updated_at = now(), figures_updated_by = $7 where id = $1`,
      [fund.id, balance, contributions, disbursements, asOf, source, accountId]);
    await this.roles.audit(this.pool, accountId, 'fund.figures', `fund:${fund.id}`);
    return this.summary(fund.id);
  }

  async summary(fundId: string) { return fundSummary(this.pool, fundId); }

  /** An enabled treasurer adds another: an invitation the person accepts; no new confirmations needed. */
  async addTreasurer(accountId: string, personId: unknown) {
    const { me, fund } = await this.treasurerFund(accountId);
    if (!isId(personId)) throw bad('person_invalid');
    const p = (await this.pool.query<{ account_id: string | null; component_id: string | null }>('select account_id, component_id from person where id = $1', [personId])).rows[0];
    if (!p || p.component_id !== me.comp) throw bad('not_in_family');
    if (!p.account_id) throw bad('not_registered');
    if ((await this.treasurers(this.pool, fund.id)).includes(p.account_id)) throw new ConflictException({ error: 'already_treasurer' });
    return tx(this.pool, async c => {
      // The full name goes back to the treasurer, so he sees exactly whom he invited (owner, 2026-11-24).
      const name = await this.nasab(personId);
      const open = (await c.query<{ id: string }>(`select id from fund_nomination where group_id = $1 and nominee_person_id = $2 and state = 'open'`, [me.group, personId])).rows[0];
      if (open) return { id: open.id, name, already: true };
      const id = (await c.query<{ id: string }>(
        `insert into fund_nomination (group_id, fund_id, nominee_person_id, nominee_account_id, nominated_by, via) values ($1, $2, $3, $4, $5, 'treasurer') returning id`,
        [me.group, fund.id, personId, p.account_id, accountId])).rows[0]!.id;
      // An inbox item («يحتاجك»/التنبيهات, with a link to accept) and, through its trigger, a push (013_push.sql).
      await this.notify(c, p.account_id!, 'fund_nomination', `nomination:${id}`);
      await this.roles.audit(c, accountId, 'fund.add_treasurer', `nomination:${id}`, { person: personId });
      return { id, name, already: false };
    });
  }
}

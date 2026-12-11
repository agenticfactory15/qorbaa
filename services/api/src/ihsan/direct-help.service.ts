import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AccessService, kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import type { Kinship } from '@qurba/kinship';
import { titled } from '../kinship/address';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';
import { createHmac } from 'node:crypto';
import { notesKey, open, seal } from '../relatives/notes.crypto';
import { RolesService } from '../roles/roles.service';
import { GovernanceService } from '../governance/governance.service';

// Direct help without the fund (#31): a bill shared with the relatives the requester chooses; one relative says he will
// pay it outside Qurba; the requester confirms. One helper at a time (no double payment), and nothing is shown as paid
// until the requester confirms it. Available whether or not the family fund is enabled.

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const STATE_TEXT: Record<string, string> = {
  open: 'لم يتكفل بها أحد بعد', pledged: 'تكفّل بها أحد الأقارب، وسيسددها خارج قُربى',
  declared_paid: 'أعلن المتكفّل أنه سدد، وينتظر جواب صاحبها (لم تتحقق قُربى من السداد)', confirmed: 'أكّد صاحبها أنها سُددت', withdrawn: 'سحبها صاحبها',
};

interface Row {
  id: string; family_id: string | null; requester_account_id: string; requester_person_id: string; biller: string; ref_ct: Buffer; ref_iv: Buffer; ref_tag: Buffer; amount_sar: string;
  audience: 'close' | 'verified'; state: string; helper_account_id: string | null; created_at: Date;
  show_name: boolean; note: string | null; household: number | null; orphans: number | null; received_sar: string;
}
const money = (v: unknown) => Number(String(v ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[٫,]/g, '.'));
const intOrNull = (v: unknown, min: number, max: number) => {
  if (v === undefined || v === null || v === '') return null;
  const n = money(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad('number_invalid');
  return n;
};

@Injectable()
export class DirectHelpService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(GovernanceService) private readonly gov: GovernanceService, @Inject(AccessService) private readonly access: AccessService) {
    // #152: approved for publishing, the request runs again as its author; the bill reference travels sealed, never in clear.
    gov.register('direct.create', (a, x) => {
      const { sealedRef, refKey: _k, ...rest } = x[0] as Record<string, unknown> & { sealedRef: { ciphertext: string; iv: string; tag: string } };
      const reference = open({ ciphertext: Buffer.from(sealedRef.ciphertext, 'base64'), iv: Buffer.from(sealedRef.iv, 'base64'), tag: Buffer.from(sealedRef.tag, 'base64') });
      return this.create(a, { ...rest, reference });
    });
  }

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const kin = (await this.kinship.engineFor(p.personId))!;
    const familyId = await this.access.activeLineageFamilyId(p.personId);
    const familyIds = await this.access.activeLineageFamilyIds(p.personId);
    return { ...p, kin, familyId, familyIds };
  }

  async create(accountId: string, b: Record<string, unknown>) {
    const me = await this.me(accountId);
    const biller = typeof b.biller === 'string' ? b.biller.replace(/\s+/g, ' ').trim() : '';
    const ref = typeof b.reference === 'string' ? b.reference.replace(/\s+/g, '').trim() : '';
    const amount = Number(String(b.amount ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
    if (biller.length < 2 || biller.length > 60) throw bad('biller_invalid');
    if (!/^[A-Za-z0-9-]{4,40}$/.test(ref)) throw bad('reference_invalid');
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw bad('amount_invalid');
    if (b.audience !== 'close' && b.audience !== 'verified') throw bad('audience_invalid');
    // Owner's notes 8, 9, 26: his name only if he chooses; a short explanation; household size and orphans (optional).
    const note = typeof b.note === 'string' && b.note.trim() ? b.note.replace(/\s+/g, ' ').trim() : null;
    if (note && note.length > 300) throw bad('note_invalid');
    // Owner's note 19 (2026-11-17): the household comes from his tree, not typed: himself, his living spouses, and his
    // living children who are not married; orphans: those children whose father has died. Typed numbers are ignored.
    const { household, orphans } = this.householdOf(me.kin, me.personId, await this.alive(me.kin, me.personId));
    // #152 (§4): in «متوازنة» and «محافظة» the fund's treasurer approves publishing (the moderator only when there is none).
    const sealedRef = (() => { const x = seal(ref); return { ciphertext: x.ciphertext.toString('base64'), iv: x.iv.toString('base64'), tag: x.tag.toString('base64') }; })();
    const gated = await this.gov.gate(accountId, 'direct.create', [{ ...b, reference: undefined, sealedRef, refKey: createHmac('sha256', notesKey()).update(ref).digest('hex') }], [{ category: 'direct_help', target: me.personId }],
      { action: 'direct_help', biller, amount: Math.round(amount * 100) / 100 });
    if (gated) return gated as never;
    const s = seal(ref);
    const r = await this.pool.query<{ id: string }>(
      `insert into direct_help (family_id, requester_account_id, requester_person_id, biller, ref_ct, ref_iv, ref_tag, amount_sar, audience, show_name, note, household, orphans)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
      [me.familyId, accountId, me.personId, biller, s.ciphertext, s.iv, s.tag, Math.round(amount * 100) / 100, b.audience, b.showName === true, note, household, orphans]);
    await this.roles.audit(this.pool, accountId, 'direct_help.create', `direct_help:${r.rows[0]!.id}`);
    return { id: r.rows[0]!.id };
  }

  private async alive(kin: Kinship, personId: string): Promise<Set<string>> {
    const ids = [...new Set([...kin.children(personId), ...kin.marriages(personId).map(m => m.spouse), ...kin.children(personId).flatMap(c => kin.marriages(c).map(m => m.spouse)), ...kin.children(personId).flatMap(c => kin.parents(c))])];
    return new Set((await this.pool.query<{ id: string }>(`select id from person where id = any($1::uuid[]) and life_status <> 'deceased'`, [ids])).rows.map(r => r.id));
  }
  householdOf(kin: Kinship, me: string, alive: Set<string>) {
    const spouses = [...new Set(kin.marriages(me).map(m => m.spouse))].filter(x => alive.has(x));
    const kids = kin.children(me).filter(c => alive.has(c) && !kin.marriages(c).length);
    const orphans = kids.filter(c => { const f = kin.parents(c).find(p => kin.male(p)); return !!f && f !== me ? !alive.has(f) : false; }).length;
    return { household: 1 + spouses.length + kids.length, orphans };
  }
  /** For the form: what the tree says about his household (owner's note 19). */
  async household(accountId: string) {
    const me = await this.me(accountId);
    return this.householdOf(me.kin, me.personId, await this.alive(me.kin, me.personId));
  }

  /** Bills this member may see: his own, and those of relatives whose chosen audience includes him. */
  async list(accountId: string) {
    const me = await this.me(accountId);
    const r = await this.pool.query<Row & { given: string }>(
      `select d.*, pn.given from direct_help d join person_name pn on pn.person_id = d.requester_person_id
        where (d.state in ('open', 'pledged', 'declared_paid') or d.requester_account_id = $2 or d.helper_account_id = $2)
          and (d.requester_account_id = $2 or d.helper_account_id = $2
               or d.family_id = any($1::uuid[])
               or (d.audience = 'close' and d.requester_person_id = any($3::uuid[]))
               or (d.family_id is null and ${SAME_LINEAGE_FAMILY_SQL('d.requester_person_id', '$4::uuid')}))
        order by d.created_at desc limit 50`, [me.familyIds, accountId, kinNodes(me.kin, me.personId), me.personId]);
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, r.rows.map(x => x.requester_person_id)); // D-101
    const pays = (await this.pool.query<{ help_id: string; id: string; helper_account_id: string; declared_sar: string; answer: string; received_sar: string | null; declared_at: Date; show_name: boolean; helper_given: string | null; helper_person: string | null }>(
      `select y.help_id, y.id, y.helper_account_id, y.declared_sar, y.answer, y.received_sar, y.declared_at, y.show_name, pn.given as helper_given, hp.id as helper_person
         from direct_help_payment y left join person hp on hp.account_id = y.helper_account_id left join person_name pn on pn.person_id = hp.id
        where y.help_id = any($1::uuid[]) order by y.declared_at`, [r.rows.map(x => x.id)])).rows;
    const visibleRows: (Row & { given: string })[] = [];
    for (const x of r.rows) {
      if ((await this.canSee(me, x, accountId)) && (x.requester_account_id === accountId || x.helper_account_id === accountId || !hidden.has(x.requester_person_id))) {
        visibleRows.push(x);
      }
    }
    return visibleRows.map(x => {
      const mine = x.requester_account_id === accountId;
      // Owner's note 8: a requester who did not choose to show his name is «أحد أقاربك», without his kinship title either.
      const named = mine || x.show_name;
      const myPays = pays.filter(p => p.help_id === x.id && (mine || p.helper_account_id === accountId));
      return {
      id: x.id, requester: mine ? 'أنت' : named ? x.given : (x.audience === 'close' ? 'أحد أقاربك المقرّبين' : 'أحد أقاربك'), title: mine || !named ? null : me.kin.title(me.personId, x.requester_person_id),
      showName: x.show_name, note: x.note, createdAt: x.created_at.toISOString(), household: x.household, orphans: x.orphans,
      received: Number(x.received_sar), remaining: Math.max(0, Math.round((Number(x.amount_sar) - Number(x.received_sar)) * 100) / 100),
      // Owner's note 22: the helper is «فاعل خير من أقاربك» unless he chose to show his name to the person he helped.
      payments: myPays.map(p => ({ id: p.id, declared: Number(p.declared_sar), answer: p.answer, received: p.received_sar === null ? null : Number(p.received_sar), mine: p.helper_account_id === accountId,
        showName: p.show_name, declaredAt: p.declared_at.toISOString(), helper: p.helper_account_id === accountId ? 'أنت' : p.show_name && p.helper_person ? titled(me.kin, me.personId, p.helper_person, p.helper_given ?? '') : 'فاعل خير من أقاربك' })),
      biller: x.biller, amount: Number(x.amount_sar), state: x.state, stateText: STATE_TEXT[x.state],
      // The bill number only while it can still be paid, and only to the requester and the one who took it on.
      reference: x.state === 'pledged' && x.helper_account_id === accountId || x.requester_account_id === accountId ? open({ ciphertext: x.ref_ct, iv: x.ref_iv, tag: x.ref_tag }) : null,
      mine, helping: x.helper_account_id === accountId, audience: x.audience,
      };
    });
  }
  private async canSee(me: { personId: string; familyIds: string[]; kin: Kinship }, x: Row, accountId: string): Promise<boolean> {
    if (x.requester_account_id === accountId || x.helper_account_id === accountId) return true;
    if (x.state !== 'open') return false; // once taken, the others see it no more
    if (x.audience === 'verified') {
      if (x.family_id) {
        if (!me.familyIds.includes(x.family_id)) return false;
      } else {
        const reqFams = await this.access.activeLineageFamilyIds(x.requester_person_id);
        if (!reqFams.some(fid => me.familyIds.includes(fid))) return false;
      }
      return me.kin.connected(me.personId, x.requester_person_id);
    }
    const sameFam = x.family_id ? me.familyIds.includes(x.family_id) : false;
    if (!sameFam && !(await this.access.inScope(me.personId, x.requester_person_id))) return false;
    return me.kin.close(me.personId, x.requester_person_id);
  }

  private async load(c: PoolClient, id: unknown) {
    if (!isId(id)) throw new NotFoundException({ error: 'not_found' });
    return (await c.query<Row>('select * from direct_help where id = $1 for update', [id])).rows[0];
  }

  /** «سأسددها»: one helper only; a second is told it is taken (no double payment). */
  async pledge(accountId: string, id: unknown) {
    const me = await this.me(accountId);
    return tx(this.pool, async c => {
      const x = await this.load(c, id);
      if (!x || !(await this.canSee(me, x, accountId)) || x.requester_account_id === accountId) throw new NotFoundException({ error: 'not_found' });
      const r = await c.query(`update direct_help set state = 'pledged', helper_account_id = $2, pledged_at = now() where id = $1 and state = 'open'`, [x.id, accountId]);
      if (!r.rowCount) throw new ConflictException({ error: 'already_taken' });
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'direct_help', $2, $3) on conflict do nothing`, [x.requester_account_id, `direct_help:${x.id}`, `pledged:${x.id}`]);
      await this.roles.audit(c, accountId, 'direct_help.pledge', `direct_help:${x.id}`);
      return { state: 'pledged', reference: open({ ciphertext: x.ref_ct, iv: x.ref_iv, tag: x.ref_tag }) };
    });
  }

  /**
   * The helper says he paid (outside Qurba), all or part (owner's note 10); the requester answers received, partly
   * received (how much) or not received (note 25). What is still owed goes back to the relatives. Each step once, in order.
   */
  async step(accountId: string, id: unknown, what: unknown, b: Record<string, unknown> = {}) {
    return tx(this.pool, async c => {
      const x = await this.load(c, id);
      if (!x) throw new NotFoundException({ error: 'not_found' });
      const go = async (from: string[], to: string, who: string | null, extra: string) => {
        if (who !== accountId) throw new ForbiddenException({ error: 'not_allowed' });
        const r = await c.query(`update direct_help set state = $2 ${extra} where id = $1 and state = any($3::text[])`, [x.id, to, from]);
        if (!r.rowCount) throw new ConflictException({ error: 'wrong_state' });
        await this.roles.audit(c, accountId, `direct_help.${to}`, `direct_help:${x.id}`);
        return { state: to };
      };
      const remaining = Math.round((Number(x.amount_sar) - Number(x.received_sar)) * 100) / 100;
      if (what === 'paid') {
        const amt = b.amount === undefined ? remaining : Math.round(money(b.amount) * 100) / 100;
        if (!Number.isFinite(amt) || amt <= 0 || amt > remaining) throw bad('amount_invalid');
        const r = await go(['pledged'], 'declared_paid', x.helper_account_id, ', declared_at = now()');
        const pay = await c.query<{ id: string }>('insert into direct_help_payment (help_id, helper_account_id, declared_sar, show_name) values ($1, $2, $3, $4) returning id', [x.id, accountId, amt, b.showName === true]);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'direct_help', $2, $3) on conflict do nothing`, [x.requester_account_id, `direct_help:${x.id}`, `paid:${pay.rows[0]!.id}`]);
        return r;
      }
      if (what === 'confirm' || what === 'answer') {
        if (x.requester_account_id !== accountId) throw new ForbiddenException({ error: 'not_allowed' });
        const ans = what === 'confirm' ? 'received' : b.answer;
        if (ans !== 'received' && ans !== 'partial' && ans !== 'not_received') throw bad('answer_invalid');
        const pay = (await c.query<{ id: string; declared_sar: string; helper_account_id: string }>(`select id, declared_sar, helper_account_id from direct_help_payment where help_id = $1 and answer = 'pending' for update`, [x.id])).rows[0];
        if (!pay || x.state !== 'declared_paid') throw new ConflictException({ error: 'wrong_state' });
        const declared = Number(pay.declared_sar);
        let got = ans === 'received' ? declared : ans === 'not_received' ? 0 : Math.round(money(b.amount) * 100) / 100;
        // Owner's note 23: «part of it arrived» with the whole declared amount is simply «arrived»; more than declared is refused.
        if (ans === 'partial' && (!Number.isFinite(got) || got <= 0 || got > declared)) throw bad('received_invalid');
        if (ans === 'partial' && got === declared) { got = declared; }
        const final = ans === 'partial' && got === declared ? 'received' : ans;
        await c.query(`update direct_help_payment set answer = $2, received_sar = $3, answered_at = now() where id = $1`, [pay.id, final, got]);
        const total = Math.round((Number(x.received_sar) + got) * 100) / 100;
        const done = total >= Number(x.amount_sar);
        await c.query(`update direct_help set received_sar = $2, state = $3, helper_account_id = case when $3 = 'confirmed' then helper_account_id else null end,
                         pledged_at = case when $3 = 'confirmed' then pledged_at else null end, confirmed_at = case when $3 = 'confirmed' then now() else confirmed_at end where id = $1`,
          [x.id, total, done ? 'confirmed' : 'open']);
        await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'direct_help', $2, $3) on conflict do nothing`, [pay.helper_account_id, `direct_help:${x.id}`, `answer:${pay.id}`]);
        await this.roles.audit(c, accountId, `direct_help.${final}`, `direct_help:${x.id}`);
        return { state: done ? 'confirmed' : 'open', received: total, remaining: Math.max(0, Math.round((Number(x.amount_sar) - total) * 100) / 100) };
      }
      if (what === 'release') return go(['pledged'], 'open', x.helper_account_id, ', helper_account_id = null, pledged_at = null');
      if (what === 'withdraw') return go(['open', 'pledged'], 'withdrawn', x.requester_account_id, '');
      throw bad('step_invalid');
    });
  }
}

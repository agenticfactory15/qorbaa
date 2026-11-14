import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from '../persons/persons';
import { hiddenFrom } from '../policy/presence';
import { open, seal } from '../relatives/notes.crypto';
import { RolesService } from '../roles/roles.service';

// Direct help without the fund (#31): a bill shared with the relatives the requester chooses; one relative says he will
// pay it outside Qurba; the requester confirms. One helper at a time (no double payment), and nothing is shown as paid
// until the requester confirms it. Available whether or not the family fund is enabled.

const bad = (error: string) => new BadRequestException({ error });
const isId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x);
const STATE_TEXT: Record<string, string> = {
  open: 'لم يتكفل بها أحد بعد', pledged: 'تكفّل بها أحد الأقارب، وسيسددها خارج قُربى',
  declared_paid: 'أعلن المتكفّل أنه سددها، وتنتظر تأكيد صاحبها (لم تتحقق قُربى من السداد)', confirmed: 'أكّد صاحبها أنها سُددت', withdrawn: 'سحبها صاحبها',
};

interface Row { id: string; requester_account_id: string; requester_person_id: string; biller: string; ref_ct: Buffer; ref_iv: Buffer; ref_tag: Buffer; amount_sar: string; audience: 'close' | 'verified'; state: string; helper_account_id: string | null; created_at: Date }

@Injectable()
export class DirectHelpService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService, @Inject(RolesService) private readonly roles: RolesService) {}

  private async me(accountId: string) {
    const p = await personOfAccount(this.pool, accountId);
    if (!p) throw new ForbiddenException({ error: 'no_person' });
    const kin = (await this.kinship.engineFor(p.personId))!;
    return { ...p, kin, comp: (await this.kinship.componentOf(p.personId)).component };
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
    const s = seal(ref);
    const r = await this.pool.query<{ id: string }>(
      `insert into direct_help (component_id, requester_account_id, requester_person_id, biller, ref_ct, ref_iv, ref_tag, amount_sar, audience) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [me.comp, accountId, me.personId, biller, s.ciphertext, s.iv, s.tag, Math.round(amount * 100) / 100, b.audience]);
    await this.roles.audit(this.pool, accountId, 'direct_help.create', `direct_help:${r.rows[0]!.id}`);
    return { id: r.rows[0]!.id };
  }

  /** Bills this member may see: his own, and those of relatives whose chosen audience includes him. */
  async list(accountId: string) {
    const me = await this.me(accountId);
    const r = await this.pool.query<Row & { given: string }>(
      `select d.*, pn.given from direct_help d join person_name pn on pn.person_id = d.requester_person_id
        where d.component_id = $1 and (d.state in ('open', 'pledged', 'declared_paid') or d.requester_account_id = $2 or d.helper_account_id = $2)
        order by d.created_at desc limit 50`, [me.comp, accountId]);
    const hidden = await hiddenFrom(this.pool, me.kin, me.personId, r.rows.map(x => x.requester_person_id)); // D-101
    return r.rows.filter(x => this.sees(me, x, accountId) && (x.requester_account_id === accountId || !hidden.has(x.requester_person_id))).map(x => ({
      id: x.id, requester: x.requester_account_id === accountId ? 'أنت' : x.given, title: x.requester_account_id === accountId ? null : me.kin.title(me.personId, x.requester_person_id),
      biller: x.biller, amount: Number(x.amount_sar), state: x.state, stateText: STATE_TEXT[x.state],
      // The bill number only while it can still be paid, and only to the requester and the one who took it on.
      reference: x.state === 'pledged' && x.helper_account_id === accountId || x.requester_account_id === accountId ? open({ ciphertext: x.ref_ct, iv: x.ref_iv, tag: x.ref_tag }) : null,
      mine: x.requester_account_id === accountId, helping: x.helper_account_id === accountId, audience: x.audience,
    }));
  }
  private sees(me: { personId: string; kin: { close(a: string, b: string): boolean; connected(a: string, b: string): boolean } }, x: Row, accountId: string) {
    if (x.requester_account_id === accountId || x.helper_account_id === accountId) return true;
    if (x.state !== 'open') return false; // once taken, the others see it no more
    return x.audience === 'verified' ? me.kin.connected(me.personId, x.requester_person_id) : me.kin.close(me.personId, x.requester_person_id);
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
      if (!x || !this.sees(me, x, accountId) || x.requester_account_id === accountId) throw new NotFoundException({ error: 'not_found' });
      const r = await c.query(`update direct_help set state = 'pledged', helper_account_id = $2, pledged_at = now() where id = $1 and state = 'open'`, [x.id, accountId]);
      if (!r.rowCount) throw new ConflictException({ error: 'already_taken' });
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'direct_help', $2, $3) on conflict do nothing`, [x.requester_account_id, `direct_help:${x.id}`, `pledged:${x.id}`]);
      await this.roles.audit(c, accountId, 'direct_help.pledge', `direct_help:${x.id}`);
      return { state: 'pledged', reference: open({ ciphertext: x.ref_ct, iv: x.ref_iv, tag: x.ref_tag }) };
    });
  }

  /** The helper says he paid (outside Qurba); the requester confirms. Each step once, in order. */
  async step(accountId: string, id: unknown, what: unknown) {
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
      if (what === 'paid') return go(['pledged'], 'declared_paid', x.helper_account_id, ', declared_at = now()');
      if (what === 'confirm') return go(['declared_paid'], 'confirmed', x.requester_account_id, ', confirmed_at = now()');
      if (what === 'release') return go(['pledged'], 'open', x.helper_account_id, ', helper_account_id = null, pledged_at = null');
      if (what === 'withdraw') return go(['open', 'pledged'], 'withdrawn', x.requester_account_id, '');
      throw bad('step_invalid');
    });
  }
}

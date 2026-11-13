import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { appOrigin } from '../identity/mail';
import { BULK_MAX, INVITES_PER_DAY, InvitesService } from '../invites/invites.service';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount } from './persons';
import { RelativesService } from './relatives.service';

// Invite from any person in the tree, and in bulk (FR-094, UX-SPEC §8.1). The app never sends messages: it prepares each
// personal WhatsApp text (D-009, wa.me) and the member sends them one by one. The shared text equals the preview.

export interface PreparedInvite { personId: string; name: string; link: string; text: string }
export interface Invitable { personId: string; name: string; father: string | null; title: string | null; degree: number | null; invitedBefore: boolean }

/** D-080 recovery text: no personal data beyond the name, and it says what will be asked. */
export const recoveryText = (name: string, inviter: string, link: string) =>
  `السلام عليكم يا ${name}، هذا رابط لاستعادة دخولك إلى «قُربى»، وسيُطلب منك اسم والدك للتحقق: ${link} — ${inviter}`;

/** UX-SPEC §8.1 invitation text. */
export const inviteText = (invitee: string, inviter: string, link: string) =>
  `السلام عليكم يا ${invitee}، أدعوك إلى «قُربى» لنبقى على صلة ونعرف أخبار العائلة أولًا بأول. هذا رابطك الخاص: ${link} — ${inviter}`;

@Injectable()
export class InviteSendService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(KinshipService) private readonly kinship: KinshipService,
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(RelativesService) private readonly relatives: RelativesService,
  ) {}

  private async sentToday(accountId: string): Promise<number> {
    const r = await this.pool.query<{ n: number }>(`select count(*)::int as n from invite where inviter_account_id = $1 and created_at > now() - interval '1 day'`, [accountId]);
    return r.rows[0]!.n;
  }

  async prepare(accountId: string, personIds: unknown): Promise<PreparedInvite[]> {
    if (!Array.isArray(personIds) || !personIds.length || !personIds.every(x => typeof x === 'string')) throw new BadRequestException({ error: 'persons_invalid' });
    const ids = [...new Set(personIds as string[])];
    if (ids.length > BULK_MAX) throw new BadRequestException({ error: 'too_many_selected' });
    if ((await this.sentToday(accountId)) + ids.length > INVITES_PER_DAY) throw new HttpException({ error: 'daily_limit' }, HttpStatus.TOO_MANY_REQUESTS);
    const me = await personOfAccount(this.pool, accountId);
    const myName = (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [me?.personId])).rows[0]?.given ?? '';
    const out: PreparedInvite[] = [];
    for (const id of ids) {
      await this.relatives.access(accountId, id); // only his verified relatives
      const p = (await this.pool.query<{ given: string; account_id: string | null; life_status: string }>(
        'select pn.given, p.account_id, p.life_status from person p join person_name pn on pn.person_id = p.id where p.id = $1', [id])).rows[0]!;
      if (p.account_id) throw new ConflictException({ error: 'already_joined', personId: id });
      if (p.life_status === 'deceased') throw new ConflictException({ error: 'deceased', personId: id });
      const token = await this.invites.createPersonal(accountId, id, p.given);
      const link = `${appOrigin()}/i/${token}`;
      out.push({ personId: id, name: p.given, link, text: inviteText(p.given, myName, link) });
    }
    return out;
  }

  /** D-080: a verified relative prepares a recovery link for a registered member. Counts toward the daily limit. */
  async prepareRecovery(accountId: string, personId: string): Promise<PreparedInvite> {
    const { me, kin } = await this.relatives.access(accountId, personId);
    if (me.personId === personId) throw new BadRequestException({ error: 'not_for_self' });
    // Only a close relative (D-047) may issue a recovery link (security review #1; interim until the owner decides).
    if (!kin.close(personId, me.personId)) throw new ConflictException({ error: 'close_relatives_only' });
    if ((await this.sentToday(accountId)) + 1 > INVITES_PER_DAY) throw new HttpException({ error: 'daily_limit' }, HttpStatus.TOO_MANY_REQUESTS);
    const p = (await this.pool.query<{ given: string; account_id: string | null }>('select pn.given, p.account_id from person p join person_name pn on pn.person_id = p.id where p.id = $1', [personId])).rows[0]!;
    if (!p.account_id) throw new ConflictException({ error: 'not_registered' });
    const myName = (await this.pool.query<{ given: string }>('select given from person_name where person_id = $1', [me.personId])).rows[0]?.given ?? '';
    const link = `${appOrigin()}/i/${await this.invites.createRecovery(accountId, personId)}`;
    return { personId, name: p.given, link, text: recoveryText(p.given, myName, link) };
  }

  /** Unjoined living relatives, closest first (FR-009 suggested relatives, FR-094 bulk list). */
  async invitable(accountId: string): Promise<Invitable[]> {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) return [];
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) return [];
    const r = await this.pool.query<{ id: string; given: string; invited: boolean }>(
      `select p.id, pn.given,
              exists (select 1 from invite i join person_record pr on pr.id = i.person_record_id where pr.person_id = p.id and i.inviter_account_id = $2) as invited
         from person p join person_name pn on pn.person_id = p.id
        where p.component_id = (select component_id from person where id = $1) and p.account_id is null and p.life_status <> 'deceased'`,
      [me.personId, accountId],
    );
    const names = new Map(r.rows.map(x => [x.id, x.given]));
    const out = r.rows.map(x => {
      const f = kin.parents(x.id).find(p => kin.male(p));
      return { personId: x.id, name: x.given, father: f ? names.get(f) ?? null : null, title: kin.title(me.personId, x.id), degree: kin.degree(me.personId, x.id), invitedBefore: x.invited };
    });
    const fathers = await this.pool.query<{ person_id: string; given: string }>('select person_id, given from person_name where person_id = any($1::uuid[])',
      [out.filter(o => !o.father).map(o => kin.parents(o.personId).find(p => kin.male(p))).filter(Boolean)]);
    const fn = new Map(fathers.rows.map(x => [x.person_id, x.given]));
    for (const o of out) if (!o.father) { const f = kin.parents(o.personId).find(p => kin.male(p)); o.father = f ? fn.get(f) ?? null : null; }
    return out.sort((a, b) => (a.degree ?? 50) - (b.degree ?? 50)).slice(0, 100);
  }
}

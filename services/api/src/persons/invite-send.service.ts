import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { assertPendingInvite } from '../join/claims';
import { hiddenFrom } from '../policy/presence';
import { track } from '../analytics/analytics';
import type { Pool } from 'pg';
import { kinNodes } from '../access/access.service';
import { inScopeIds } from '../access/scope-check';
import { PG } from '../db/db';
import { appOrigin } from '../identity/mail';
import { BULK_MAX, INVITES_PER_DAY, InvitesService } from '../invites/invites.service';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount, signInSaved } from './persons';
import { RelativesService } from './relatives.service';
import { limitedRelatives } from './limited-relatives';

// Invite from any person in the tree, and in bulk (FR-094, UX-SPEC §8.1). The app never sends messages: it prepares each
// personal WhatsApp text (D-009, wa.me) and the member sends them one by one. The shared text equals the preview.

export interface PreparedInvite { personId: string; name: string; link: string; text: string }
export interface Invitable { personId: string; name: string; father: string | null; title: string | null; degree: number | null; invitedBefore: boolean }

/**
 * UX-SPEC §8.1 invitation text. With a relation it opens like a family message (owner's review): «ابني فهد، السلام
 * عليكم…», «ابن عمي سلمان، السلام عليكم…».
 */
export const inviteText = (invitee: string, inviter: string, link: string, relation: string | null = null) =>
  `${relation ? `${relation} ${invitee}، السلام عليكم` : `السلام عليكم يا ${invitee}`}، أدعوك إلى «قُربى» لنبقى على صلة ونعرف أخبار العائلة أولًا بأول. هذا رابطك الخاص: ${link} — ${inviter}`;

const FIRST_PERSON: Record<string, string> = { 'أبوك': 'أبي', 'أخوك': 'أخي', 'حموك': 'حماي' };
/** «ابنك» → «ابني», «ابن عمك» → «ابن عمي», «أبوك» → «أبي»: the engine's titles are addressed to the viewer. */
export function firstPerson(title: string): string {
  return title.split(' ').map(w => FIRST_PERSON[w] ?? (w.endsWith('ك') ? `${w.slice(0, -1)}ي` : w)).join(' ');
}

type Kin = NonNullable<Awaited<ReturnType<KinshipService['engineFor']>>>;
/**
 * How the inviter calls the invitee in the message. A close title from the engine, in the first person; otherwise
 * «ابن عمي / بنت عمي» when the invitee descends from the inviter's father's line, and «ابن خالي / بنت خالي» from his
 * mother's line, however far (owner's review). Null when there is no blood line (then «يا فلان»).
 */
/** #68-25 names far relatives through a nearer one («حفيد عمك»); messages keep the owner's «ابن عمي» for them. */
export const isDistant = (t: string) => /الدرجة|^من |^حفيدة? |^(ابن|بنت) \S+ (أبيك|أمك)$/.test(t);

export function relationWord(kin: Kin, me: string, other: string): string | null {
  const t = kin.title(me, other);
  const son = kin.male(other) ? 'ابن' : 'بنت';
  if (t && !isDistant(t)) return firstPerson(t);
  const ancestors = (start: string | undefined) => { const out = new Set<string>(); const q = start ? [start] : []; while (q.length && out.size < 2000) { const x = q.shift()!; if (out.has(x)) continue; out.add(x); q.push(...kin.parents(x)); } return out; };
  const theirs = ancestors(other);
  const father = kin.parents(me).find(x => kin.male(x)), mother = kin.parents(me).find(x => !kin.male(x));
  for (let a = father; a; a = kin.parents(a).find(x => kin.male(x))) if (theirs.has(a)) return `${son} عمي`;
  for (const a of ancestors(mother)) if (theirs.has(a)) return `${son} خالي`;
  return null;
}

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
      await assertPendingInvite(this.pool, this.kinship, accountId, id); // D-272: only one's own spouse and children while pending
      let crossRelation: string | null = null;
      try {
        await this.relatives.access(accountId, id);
      } catch (error) {
        if (!(error instanceof NotFoundException) || !me) throw error;
        const { relatives } = await limitedRelatives(this.pool, me.personId, accountId);
        const linked = relatives.find(person => person.id === id && person.invitable);
        if (!linked) throw error;
        crossRelation = linked.relation;
      }
      if (id === me?.personId) throw new BadRequestException({ error: 'not_for_self' });
      if (me) {
        const linked = (await this.pool.query<{ matched_person_id: string }>('select matched_person_id from person_family_link where person_id = $1 and matched_person_id is not null', [id])).rows[0];
        if (linked) {
          const { focusedPerson } = await limitedRelatives(this.pool, me.personId, accountId, { id: linked.matched_person_id, local: false });
          if (!focusedPerson || focusedPerson.veiled) throw new NotFoundException({ error: 'not_found' });
        }
      }
      const p = (await this.pool.query<{ given: string; saved: boolean; life_status: string }>(
        `select pn.given, ${signInSaved('p.account_id')} as saved, p.life_status from person p join person_name pn on pn.person_id = p.id where p.id = $1`, [id])).rows[0]!;
      // Joined for good only once he saved his sign-in (D-092); before that a new invitation reopens his account.
      if (p.saved) throw new ConflictException({ error: 'already_joined', personId: id });
      if (p.life_status === 'deceased') throw new ConflictException({ error: 'deceased', personId: id });
      const token = await this.invites.createPersonal(accountId, id, p.given);
      const hosts = process.env.FAMILY_APPS_ENABLED === '1' ? (await this.pool.query<{ subdomain_label: string }>(
        `update family_app fa set first_exposed_at = coalesce(fa.first_exposed_at, now())
          from membership m join kin_group g on g.id = m.group_id
         where m.person_id = $1 and m.basis = 'lineage' and m.status = 'active'
           and g.kind = 'family' and g.archived_at is null and g.merged_into is null
           and fa.kin_group_id = g.id and fa.status = 'published' and fa.entitlement_state in ('trial','active','grace')
         returning fa.subdomain_label`, [id])).rows : [];
      const destination = new URL(appOrigin());
      if (hosts.length === 1) destination.hostname = `${hosts[0]!.subdomain_label}.${destination.hostname}`;
      const link = `${destination.origin}/i/${token}`;
      const kin = me ? await this.kinship.engineFor(me.personId) : null;
      out.push({ personId: id, name: p.given, link, text: inviteText(p.given, myName, link, crossRelation ?? (kin && me ? relationWord(kin, me.personId, id) : null)) });
    }
    track(accountId, 'invites_prepared', { count: out.length });
    return out;
  }

  /** Unjoined living relatives, closest first (FR-009 suggested relatives, FR-094 bulk list). */
  async invitable(accountId: string): Promise<Invitable[]> {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) return [];
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) return [];
    const candidates = kinNodes(kin, me.personId).filter(x => x !== me.personId);
    const scoped = await inScopeIds(this.pool, kin, me.personId, candidates, { allowUnattachedFamilyNodes: true });
    const scopedIds = [...scoped];
    const r = scopedIds.length
      ? await this.pool.query<{ id: string; given: string; invited: boolean }>(
        `select p.id, pn.given,
                exists (select 1 from invite i join person_record pr on pr.id = i.person_record_id where pr.person_id = p.id and i.inviter_account_id = $2) as invited
           from person p join person_name pn on pn.person_id = p.id
          where p.id = any($1::uuid[]) and p.id <> $3 and not ${signInSaved('p.account_id')} and p.life_status <> 'deceased'`,
        [scopedIds, accountId, me.personId],
      )
      : { rows: [] as { id: string; given: string; invited: boolean }[] };
    const hidden = await hiddenFrom(this.pool, kin, me.personId, r.rows.map(x => x.id)); // D-101
    r.rows.splice(0, r.rows.length, ...r.rows.filter(x => !hidden.has(x.id)));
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

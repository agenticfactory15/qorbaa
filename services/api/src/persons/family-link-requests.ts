import { Inject, Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { hiddenFrom } from '../policy/presence';
import { matchRelative } from './relative-match';
import { suggestLinks } from './cross-family-join';
import { changeSet, personOfAccount, type Db, type Gender } from './persons';

/**
 * D-293 (owner, 2026-12-13): a link between two families needs acceptance from both sides. The asker's record stays in
 * his tree; a request goes to the other family. Whether a matching record exists there is never told to the asker, so
 * the answer he gets is the same whether she is absent or protected by her privacy (D-101, REC-15).
 *
 * Who accepts, in order: the person herself or himself when registered; else her or his registered close relatives in
 * that family (for a woman, her mahrams among them: father, sons, brothers); else the family's moderator. Any one of
 * them accepts or declines. On acceptance the record is linked to the matching one as a family reference (D-171), so
 * the restricted cross-family view (D-169, D-172) shows what it shows for any confirmed link.
 */

const ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export interface TypedName { given: string; ancestors: string[]; family: string | null }
interface Row {
  id: string; author_account_id: string; person_id: string; family_id: string; candidate_id: string | null;
  relation: string; typed_name: TypedName; state: string; gender: Gender; created_at: Date;
}

const RELATION_WORD: Record<string, [string, string]> = {
  wife: ['زوجته', 'زوجته'], husband: ['زوجها', 'زوجها'], mother: ['أمه', 'أمها'], father: ['أبوه', 'أبوها'],
  son: ['ابنه', 'ابنها'], daughter: ['ابنته', 'ابنتها'], brother: ['أخوه', 'أخوها'], sister: ['أخته', 'أختها'],
  milk_mother: ['أمه من الرضاع', 'أمها من الرضاع'], relative: ['قريبه', 'قريبها'],
};

/** The name a reviewer reads for a person (given name and father's), as RelativesService.label. */
async function personLabel(c: Db, personId: string): Promise<string> {
  const r = (await c.query<{ given: string; gender: string; father: string | null }>(
    `select n.given, p.gender, (select fn.given from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                        join person f on f.id = a.person_id and f.gender = 'm' join person_name fn on fn.person_id = f.id
                       where r.type = 'PARENT_OF' and b.person_id = p.id and r.status <> 'disputed' limit 1) as father
       from person p join person_name n on n.person_id = p.id where p.id = $1`, [personId])).rows[0];
  return r ? (r.father ? `${r.given} ${r.gender === 'f' ? 'بنت' : 'بن'} ${r.father}` : r.given) : '';
}

/** A family reference (D-171): the record in this tree is linked to its family and, when known, to its record there. */
export async function saveFamilyReference(c: Db, account: string, person: string, family: string, matched: string | null, extra: Record<string, unknown> = {}) {
  const previous = (await c.query<{ change_set_id: string; family_id: string; matched_person_id: string | null }>(
    'select change_set_id, family_id, matched_person_id from person_family_link where person_id = $1', [person])).rows[0];
  if (previous?.family_id === family && previous.matched_person_id === matched) return;
  if (previous) await c.query("update change_set set state = 'reverted' where id = $1", [previous.change_set_id]);
  const changeId = await changeSet(c, account, 'relative.family_reference',
    { person, family, matched, limited: true, previous: previous?.change_set_id, ...extra });
  await c.query(
    `insert into person_family_link (person_id, family_id, matched_person_id, change_set_id) values ($1, $2, $3, $4)
     on conflict (person_id) do update set family_id = excluded.family_id,
       matched_person_id = excluded.matched_person_id, change_set_id = excluded.change_set_id`, [person, family, matched, changeId]);
}
/** «لانا بنت سعد بن محمد الدخيل»: the name as the asker typed it. */
const nasab = (t: TypedName, g: Gender) => [t.ancestors.length ? `${t.given} ${g === 'f' ? 'بنت' : 'بن'} ${t.ancestors.join(' بن ')}` : t.given, t.family].filter(Boolean).join(' ');

/** The matching record in the other family, found without the asker's privacy filter and never returned to him. */
export async function findLinkCandidate(c: Db, node: string, family: string, gender: Gender, typed: TypedName, account: string): Promise<string | null> {
  if (!typed.ancestors.length) return null;
  const r = await matchRelative(c, node, family, gender, typed.given, typed.ancestors, undefined, account);
  return r.kind === 'one' ? r.person.id : null;
}

/** File the request in the asker's transaction and tell the other side. One open request per record. */
export async function fileLinkRequest(c: PoolClient, kinship: KinshipService, o: {
  author: string; person: string; family: string; candidate: string | null; relation: string; typed: TypedName;
}): Promise<string> {
  const id = (await c.query<{ id: string }>(
    `insert into family_link_request (author_account_id, person_id, family_id, candidate_id, relation, typed_name)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (person_id) where state = 'pending' do update set family_id = excluded.family_id, candidate_id = excluded.candidate_id,
       relation = excluded.relation, typed_name = excluded.typed_name, created_at = now()
     returning id`,
    [o.author, o.person, o.family, o.candidate, o.relation, JSON.stringify(o.typed)])).rows[0]!.id;
  await c.query(`insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, 'family_link.request', $2, $3)`,
    [o.author, `flr:${id}`, JSON.stringify({ family: o.family })]);
  for (const account of await linkVerifiers(c, kinship, { author_account_id: o.author, family_id: o.family, candidate_id: o.candidate })) {
    await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'family_link_request', $2, $3) on conflict do nothing`,
      [account, `flr:${id}`, `flr:${id}:${account}`]);
  }
  return id;
}

/** Who may accept for the other family (see the file comment). Never the asker. */
export async function linkVerifiers(c: Db, kinship: KinshipService, req: { author_account_id: string; family_id: string; candidate_id: string | null }): Promise<string[]> {
  const out = new Set<string>();
  if (req.candidate_id) {
    const cand = (await c.query<{ account_id: string | null; gender: Gender }>(
      `select case when a.status = 'active' then p.account_id end as account_id, p.gender
         from person p left join account a on a.id = p.account_id where p.id = $1 and p.removed_at is null`, [req.candidate_id])).rows[0];
    if (cand?.account_id) out.add(cand.account_id);
    else if (cand) {
      const kin = await kinship.engineFor(req.candidate_id);
      if (kin) {
        const siblings = kin.parents(req.candidate_id).flatMap(p => kin.children(p)).filter(x => x !== req.candidate_id);
        const near = [...new Set([...kin.parents(req.candidate_id), ...kin.children(req.candidate_id), ...siblings])]
          .filter(x => cand.gender === 'm' || kin.male(x));
        if (near.length) {
          const rows = (await c.query<{ account_id: string }>(
            `select p.account_id from person p join account a on a.id = p.account_id and a.status = 'active'
               join membership m on m.person_id = p.id and m.group_id = $2 and m.status = 'active'
              where p.id = any($1::uuid[]) and p.removed_at is null`, [near, req.family_id])).rows;
          rows.forEach(r => out.add(r.account_id));
        }
      }
    }
  }
  if (!out.size) {
    const mods = (await c.query<{ account_id: string }>(
      `select account_id from role_assignment where role = 'family_moderator' and scope_id = $1 and ends is null and starts <= now()`, [req.family_id])).rows;
    mods.forEach(r => out.add(r.account_id));
  }
  out.delete(req.author_account_id);
  return [...out];
}

@Injectable()
export class FamilyLinkRequests {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  private async load(c: Db, id: string, lock = false) {
    return (await c.query<Row>(
      `select q.id, q.author_account_id, q.person_id, q.family_id, q.candidate_id, q.relation, q.typed_name, q.state, p.gender, q.created_at
         from family_link_request q join person p on p.id = q.person_id where q.id = $1${lock ? ' for update of q' : ''}`, [id])).rows[0];
  }

  /** A request still without a match is matched again when read: the family may have added or corrected her since. */
  private async rematch(c: Db, q: Row): Promise<Row> {
    if (q.candidate_id || q.state !== 'pending') return q;
    const candidate = await findLinkCandidate(c, q.person_id, q.family_id, q.gender, q.typed_name, q.author_account_id);
    if (!candidate) return q;
    await c.query(`update family_link_request set candidate_id = $2 where id = $1 and state = 'pending' and candidate_id is null`, [q.id, candidate]);
    return { ...q, candidate_id: candidate };
  }

  /** «تأكيدات بانتظارك»: the link requests this member may accept, with what he may see of each. */
  async toVerify(account: string) {
    const me = await personOfAccount(this.pool, account);
    if (!me) return [];
    const rows = (await this.pool.query<Row>(
      `select q.id, q.author_account_id, q.person_id, q.family_id, q.candidate_id, q.relation, q.typed_name, q.state, p.gender, q.created_at
         from family_link_request q join person p on p.id = q.person_id
        where q.state = 'pending' and q.author_account_id <> $1
          and (exists (select from membership m where m.person_id = $2 and m.group_id = q.family_id and m.status = 'active')
            or exists (select from role_assignment ra where ra.account_id = $1 and ra.ends is null and ra.starts <= now()
                         and ra.role = 'family_moderator' and ra.scope_id = q.family_id))
        order by q.created_at limit 50`, [account, me.personId])).rows;
    const kin = await this.kinship.engineFor(me.personId);
    const out = [];
    for (const raw of rows) {
      const q = await this.rematch(this.pool, raw);
      if (!(await linkVerifiers(this.pool, this.kinship, q)).includes(account)) continue;
      const author = await this.authorLabel(q.author_account_id);
      const family = (await this.pool.query<{ name: string }>('select name from kin_group where id = $1', [q.family_id])).rows[0]?.name ?? '';
      const self = q.candidate_id === me.personId;
      // The matching record is named to the verifier only when he may see it himself (D-101 holds for verifiers too).
      const seen = q.candidate_id && (self || (kin && kin.has(q.candidate_id) && !(await hiddenFrom(this.pool, kin, me.personId, [q.candidate_id])).size));
      out.push({
        id: q.id, author, family, relation: (RELATION_WORD[q.relation] ?? RELATION_WORD.relative!)[0],
        typed: nasab(q.typed_name, q.gender),
        gender: q.gender, self, matched: !!q.candidate_id,
        candidate: seen ? { id: q.candidate_id!, label: await personLabel(this.pool, q.candidate_id!) } : null,
        at: q.created_at.toISOString(),
      });
    }
    return out;
  }

  private async authorLabel(account: string): Promise<string> {
    const p = await personOfAccount(this.pool, account);
    if (!p) return 'أحد أعضاء قُربى';
    const label = await personLabel(this.pool, p.personId);
    const fam = (await this.pool.query<{ name: string }>(
      `select g.name from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
        where m.person_id = $1 and m.basis = 'lineage' and m.status = 'active' order by m.group_id limit 1`, [p.personId])).rows[0]?.name;
    return fam ? `${label} من عائلة ${fam}` : label;
  }

  /** Accept («yes»: it is her or him) or decline («no»: not ours, or not accepted). One answer settles the request. */
  async answer(account: string, id: string, answer: unknown): Promise<{ state: string }> {
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    if (answer !== 'yes' && answer !== 'no') throw new BadRequestException({ error: 'answer_invalid' });
    return tx(this.pool, async c => {
      const loaded = await this.load(c, id, true);
      if (!loaded) throw new NotFoundException({ error: 'not_found' });
      const q = await this.rematch(c, loaded);
      if (!(await linkVerifiers(c, this.kinship, q)).includes(account)) throw new NotFoundException({ error: 'not_found' });
      if (q.state !== 'pending') return { state: q.state };
      if (answer === 'yes') {
        if (!q.candidate_id) throw new ConflictException({ error: 'link_candidate_missing' });
        const ok = (await c.query(
          `select from person p join membership m on m.person_id = p.id and m.group_id = $2 and m.status = 'active' and m.basis = 'lineage'
            where p.id = $1 and p.removed_at is null`, [q.candidate_id, q.family_id])).rowCount;
        const source = (await c.query('select from person where id = $1 and removed_at is null for update', [q.person_id])).rowCount;
        if (!ok || !source) throw new ConflictException({ error: 'link_unavailable' });
        await saveFamilyReference(c, q.author_account_id, q.person_id, q.family_id, q.candidate_id, { linkRequest: q.id, approvedBy: account });
        // A registered asker may be recorded in the accepting side's tree already (owner's report, 2026-11-24).
        const asker = await personOfAccount(c, q.author_account_id);
        if (asker) await suggestLinks(c, asker.personId);
      }
      const state = answer === 'yes' ? 'linked' : 'declined';
      await c.query(`update family_link_request set state = $2, decided_by = $3, decided_at = now() where id = $1`, [q.id, state, account]);
      await c.query(`insert into audit_log (actor_account_id, action, object_ref, detail) values ($1, 'family_link.answer', $2, $3)`,
        [account, `flr:${q.id}`, JSON.stringify({ answer })]);
      await c.query(`delete from inbox_item where kind = 'family_link_request' and object_ref = $1`, [`flr:${q.id}`]);
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'family_link_result', $2, $3) on conflict do nothing`,
        [q.author_account_id, `flr:${q.id}`, `flr-result:${q.id}`]);
      return { state };
    });
  }

  /** The asker may withdraw his open request; his record stays in his tree. */
  async withdraw(account: string, id: string): Promise<{ state: string }> {
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    return tx(this.pool, async c => {
      const q = await this.load(c, id, true);
      if (!q || q.author_account_id !== account) throw new NotFoundException({ error: 'not_found' });
      if (q.state !== 'pending') return { state: q.state };
      await c.query(`update family_link_request set state = 'withdrawn', decided_at = now() where id = $1`, [id]);
      await c.query(`delete from inbox_item where kind = 'family_link_request' and object_ref = $1`, [`flr:${id}`]);
      return { state: 'withdrawn' };
    });
  }

  /** The asker's own requests: the name he typed, the family and where each stands (never whether a match exists). */
  async mine(account: string) {
    const rows = (await this.pool.query<{ id: string; person_id: string; relation: string; family: string; typed_name: TypedName; state: string; created_at: Date; decided_at: Date | null }>(
      `select q.id, q.person_id, q.relation, g.name as family, q.typed_name, q.state, q.created_at, q.decided_at
         from family_link_request q join kin_group g on g.id = q.family_id
        where q.author_account_id = $1 order by q.created_at desc limit 50`, [account])).rows;
    return rows.map(r => ({ id: r.id, personId: r.person_id, relation: r.relation, family: r.family, name: r.typed_name.given,
      state: r.state, at: r.created_at.toISOString(), decidedAt: r.decided_at?.toISOString() ?? null }));
  }
}

/** For the inbox: the text the asker or a verifier reads. */
export async function linkInboxText(pool: Db, kinship: KinshipService, account: string, kind: string, id: string): Promise<{ text: string; href: string } | null> {
  if (!ID.test(id)) return null;
  const q = (await pool.query<Row>(`select q.*, p.gender from family_link_request q join person p on p.id = q.person_id where q.id = $1`, [id])).rows[0];
  if (!q) return null;
  const family = (await pool.query<{ name: string }>('select name from kin_group where id = $1', [q.family_id])).rows[0]?.name ?? '';
  if (kind === 'family_link_request') {
    return q.state === 'pending' && (await linkVerifiers(pool, kinship, q)).includes(account)
      ? { text: `طلب ربط من عائلة أخرى بعائلة ${family} ينتظر تحققك.`, href: '/confirmations' } : null;
  }
  if (kind === 'family_link_result' && q.author_account_id === account) {
    if (q.state === 'linked') return { text: `تحققت عائلة ${family} من طلبك، فرُبط ${q.typed_name.given} بشجرتها.`, href: '/tree/family-connections' };
    if (q.state === 'declined') return { text: `لم يُؤكَّد ربط ${q.typed_name.given} بعائلة ${family}. يبقى في شجرتك كما هو.`, href: '/tree/family-connections' };
  }
  return null;
}

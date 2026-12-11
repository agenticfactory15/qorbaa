import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { kinNodes, SAME_LINEAGE_FAMILY_SQL } from '../access/access.service';
import { KinshipService } from '../kinship/kinship.service';
import { refreshComponents } from '../kinship/graph';
import { familyOfPerson, markExecuted } from './executed';

// Sensitive edits (FR-026, D-043): applied as pending, they grant nothing until confirmed by the affected person if he is
// registered, otherwise by two close verified relatives of the affected person (not the author). One «لا» rejects.
// Today the pending kinds are identity links (an imported record mapped to an existing person). Others will join.

type Db = Pool | PoolClient;
export const REQUIRED_YES = 2;

export interface PendingView {
  id: string; kind: string; author: string | null; targetName: string; detail: string; yes: number; required: number; mine: 'yes' | 'no' | null; createdAt: string;
  /** Owner's review: who asked, from which file, and each pair being linked, all with full lineages. */
  authorNasab: string | null;
  targetNasab: string;
  source: { file: string | null; at: string } | null;
  links: { file: string; tree: string; reason: string | null }[];
}

@Injectable()
export class ChangesService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  /** Accounts that may confirm a change about this person (FR-026). */
  async confirmers(targetPersonId: string, authorAccountId: string | null): Promise<{ accounts: string[]; required: number }> {
    const t = await this.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [targetPersonId]);
    const own = t.rows[0]?.account_id;
    if (own) return { accounts: [own], required: 1 };
    const kin = await this.kinship.engineFor(targetPersonId);
    if (!kin) return { accounts: [], required: REQUIRED_YES };
    const ids = kinNodes(kin, targetPersonId);
    const r = await this.pool.query<{ id: string; account_id: string }>(
      `select p.id, p.account_id from person p join account a on a.id = p.account_id and a.status = 'active'
        where p.removed_at is null and p.id = any($2::uuid[]) and p.id <> $1
          and (${SAME_LINEAGE_FAMILY_SQL('p.id', '$1::uuid')} or p.id = any($3::uuid[]))`,
      [targetPersonId, ids, ids.filter(id => kin.close(targetPersonId, id))],
    );
    const accounts = r.rows.filter(x => x.account_id !== authorAccountId && kin.close(targetPersonId, x.id)).map(x => x.account_id);
    return { accounts, required: REQUIRED_YES };
  }

  /** Owner, 2026-11-17: removing a person someone else added waits for the same confirmers as other sensitive edits. */
  async proposeRemoval(c: Db, p: { person: string; author: string; reason: string }): Promise<string> {
    const cs = await c.query<{ id: string }>(
      `insert into change_set (author_account_id, kind, payload_json, reason, sensitivity, state, target_person_id)
       values ($1, 'remove_person', '{}', $2, 'sensitive', 'pending', $3) returning id`, [p.author, p.reason, p.person]);
    const id = cs.rows[0]!.id;
    const { accounts } = await this.confirmers(p.person, p.author);
    for (const a of accounts) await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'confirm_change', $2, $3) on conflict do nothing`, [a, `change:${id}`, `confirm:${id}`]);
    return id;
  }

  /** Opens a pending identity link and tells the people who can confirm it (in-app inbox, D-055). */
  async proposeIdentityLink(c: Db, p: { recordId: string; fromPerson: string; toPerson: string; author: string; reason: string; batchId?: string }): Promise<string> {
    const cs = await c.query<{ id: string }>(
      `insert into change_set (author_account_id, kind, payload_json, reason, sensitivity, state, target_person_id)
       values ($1, 'identity_link', $2, $3, 'sensitive', 'pending', $4) returning id`,
      [p.author, JSON.stringify({ record: p.recordId, batch: p.batchId ?? null }), p.reason, p.toPerson],
    );
    const id = cs.rows[0]!.id;
    await c.query(
      'insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)',
      [p.recordId, p.fromPerson, p.toPerson, id, p.author, p.reason],
    );
    const { accounts } = await this.confirmers(p.toPerson, p.author);
    for (const a of accounts) {
      await c.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'confirm_change', $2, $3) on conflict do nothing`, [a, `change:${id}`, `confirm:${id}`]);
    }
    return id;
  }

  /**
   * Owner, 2026-11-25: a family moderator merges a duplicate at once. The change is recorded and applied in the same
   * transaction; nobody is asked to confirm and no inbox item is made.
   */
  async applyIdentityLinksNow(c: PoolClient, p: { records: string[]; fromPerson: string; toPerson: string; author: string; reason: string; family: string }): Promise<string> {
    const cs = await c.query<{ id: string }>(
      `insert into change_set (author_account_id, kind, payload_json, reason, sensitivity, state, target_person_id)
       values ($1, 'identity_link', $2, $3, 'sensitive', 'pending', $4) returning id`,
      [p.author, JSON.stringify({ record: p.records[0], moderator: true, family: p.family }), p.reason, p.toPerson]);
    const id = cs.rows[0]!.id;
    for (const r of p.records) {
      await c.query('insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason) values ($1, $2, $3, $4, $5, $6)', [r, p.fromPerson, p.toPerson, id, p.author, p.reason]);
    }
    await this.apply(c, id, p.family);
    return id;
  }

  /**
   * #86 (owner, 2026-11-18): «تعديلاتي», the changes this account made to the tree, newest first, with their state
   * (applied, waiting, refused, undone) and, while waiting, how many of the needed confirmations came. Read only: it
   * changes nothing in how changes are confirmed. Who answered is not shown, only that a confirmer refused.
   * Settings (privacy, presence) are not tree edits and are left out.
   */
  async mine(accountId: string): Promise<MyChange[]> {
    const r = await this.pool.query<{ id: string; kind: string; state: string; created_at: Date; reason: string | null; target_person_id: string | null; payload_json: Record<string, unknown> | null; yes: number; no: number }>(
      `select cs.id, cs.kind, cs.state, cs.created_at, cs.reason, cs.target_person_id, cs.payload_json,
              (select count(*) filter (where answer = 'yes') from change_confirmation c where c.change_set_id = cs.id)::int as yes,
              (select count(*) filter (where answer = 'no') from change_confirmation c where c.change_set_id = cs.id)::int as no
         from change_set cs
        where cs.author_account_id = $1 and cs.kind not like 'privacy.%'
        order by cs.created_at desc limit 200`, [accountId]);
    const ids = new Set<string>();
    const subject = (x: (typeof r.rows)[number]) => {
      const p = x.payload_json ?? {};
      const id = x.target_person_id ?? (typeof p.node === 'string' ? p.node : typeof p.person === 'string' ? p.person : null);
      if (id) ids.add(id);
      return id;
    };
    const rows = r.rows.map(x => ({ x, who: subject(x) }));
    const names = new Map((await this.pool.query<{ person_id: string; given: string; family: string | null; removed: boolean }>(
      'select pn.person_id, pn.given, pn.family, p.removed_at is not null as removed from person_name pn join person p on p.id = pn.person_id where pn.person_id = any($1::uuid[])', [[...ids]])).rows.map(n => [n.person_id, n]));
    const out: MyChange[] = [];
    for (const { x, who } of rows) {
      const n = who ? names.get(who) : undefined;
      let need: number | null = null;
      if (x.state === 'pending' && x.target_person_id) need = (await this.confirmers(x.target_person_id, accountId)).required;
      const p = x.payload_json ?? {};
      const diff = x.kind === 'person.facts' && p.before && p.after ? factsDiff(p.before as Record<string, unknown>, p.after as Record<string, unknown>) : [];
      // For an added relative, the person added (the subject above is the one he was added to).
      let added: MyChange['added'] = null;
      if (x.kind.startsWith('relative.add_') || x.kind.startsWith('profile.add_')) {
        const a = (await this.pool.query<{ person_id: string; given: string; family: string | null }>(
          `select distinct pr.person_id, pn.given, pn.family from relation r join person_record pr on pr.id in (r.from_record, r.to_record)
             join person_name pn on pn.person_id = pr.person_id where r.change_set_id = $1 and pr.person_id is distinct from $2 limit 1`, [x.id, who])).rows[0];
        if (a) added = { personId: a.person_id, name: [a.given, a.family ?? ''].filter(Boolean).join(' ') };
      }
      out.push({
        id: x.id, kind: x.kind, added, label: CHANGE_LABEL[x.kind] ?? CHANGE_LABEL[x.kind.split('.')[0] + '.*'] ?? 'تعديل في الشجرة',
        at: x.created_at.toISOString(), state: x.state as MyChange['state'],
        person: who && n ? { personId: who, name: [n.given, n.family ?? ''].filter(Boolean).join(' '), removed: n.removed } : null,
        reason: x.reason, confirmations: x.state === 'pending' ? { yes: x.yes, need: need ?? 1 } : null,
        refused: x.state === 'rejected' ? (x.no > 0 ? 'رفضه أحد من يحق لهم التأكيد.' : 'لم يُعتمد.') : null,
        diff,
      });
    }
    return out;
  }

  /** Pending changes this account may answer. */
  async pendingFor(accountId: string): Promise<PendingView[]> {
    const viewer = (await this.pool.query<{ id: string }>('select id from person where account_id = $1 and removed_at is null', [accountId])).rows[0]?.id;
    if (!viewer) return [];
    const viewerKin = await this.kinship.engineFor(viewer);
    const kinIds = viewerKin ? kinNodes(viewerKin, viewer) : [];
    const r = await this.pool.query<{ id: string; kind: string; target_person_id: string; author_account_id: string | null; reason: string | null; given: string; author_name: string | null; created_at: Date }>(
      `select cs.id, cs.kind, cs.target_person_id, cs.author_account_id, cs.reason, tpn.given, cs.created_at,
              (select apn.given from person ap join person_name apn on apn.person_id = ap.id where ap.account_id = cs.author_account_id) as author_name
         from change_set cs join person_name tpn on tpn.person_id = cs.target_person_id
         join person t on t.id = cs.target_person_id
        where cs.state = 'pending' and cs.sensitivity = 'sensitive'
          and (t.id = any($2::uuid[]) or ${SAME_LINEAGE_FAMILY_SQL('t.id', '$1::uuid')})
        order by cs.created_at`, [viewer, kinIds],
    );
    const out: PendingView[] = [];
    for (const x of r.rows) {
      const { accounts, required } = await this.confirmers(x.target_person_id, x.author_account_id);
      if (!accounts.includes(accountId)) continue; // only the people who may confirm it, including relatives who joined later
      const a = await this.pool.query<{ yes: number; mine: 'yes' | 'no' | null }>(
        `select count(*) filter (where answer = 'yes')::int as yes, max(case when confirmer_account_id = $2 then answer end) as mine
           from change_confirmation where change_set_id = $1`, [x.id, accountId]);
      const author = x.author_account_id ? (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [x.author_account_id])).rows[0]?.id : undefined;
      const batch = await this.pool.query<{ file_name: string | null; created_at: Date }>(
        `select b.file_name, b.created_at from import_batch b where b.id::text = (select payload_json->>'batch' from change_set where id = $1)`, [x.id]);
      const links = await this.pool.query<{ from_person_id: string; to_person_id: string; reason: string | null }>(
        `select from_person_id, to_person_id, reason from identity_link where change_set_id = $1 and state = 'pending' order by at, id`, [x.id]);
      out.push({
        id: x.id, kind: x.kind, author: x.author_name, targetName: x.given, detail: x.reason ?? '', yes: a.rows[0]!.yes, required, mine: a.rows[0]!.mine, createdAt: x.created_at.toISOString(),
        authorNasab: author ? await this.nasab(author) : null,
        targetNasab: await this.nasab(x.target_person_id),
        source: batch.rows[0] ? { file: batch.rows[0].file_name, at: batch.rows[0].created_at.toISOString() } : null,
        // The person himself first, then up his line (a longer lineage is a lower generation).
        links: (await Promise.all(links.rows.map(async l => ({ self: l.to_person_id === x.target_person_id, file: await this.nasab(l.from_person_id), tree: await this.nasab(l.to_person_id), reason: l.reason }))))
          .sort((p, q) => Number(q.self) - Number(p.self) || q.file.split(' ').length - p.file.split(' ').length)
          .map(({ file, tree, reason }) => ({ file, tree, reason })),
      });
    }
    return out;
  }

  /** «فهد بن عبدالله بن إبراهيم الاصطناعي»: up to six names along the fathers, then the family. */
  private async nasab(personId: string): Promise<string> {
    const kin = await this.kinship.engineFor(personId);
    const ids = [personId];
    for (let cur = kin?.parents(personId).find(p => kin.male(p)); cur && kin && ids.length < 6; cur = kin.parents(cur).find(p => kin.male(p))) ids.push(cur);
    const r = await this.pool.query<{ person_id: string; given: string; family: string | null }>('select person_id, given, family from person_name where person_id = any($1::uuid[])', [ids]);
    const by = new Map(r.rows.map(x => [x.person_id, x]));
    const bin = kin && !kin.male(personId) ? ' بنت ' : ' بن ';
    const names = ids.map(i => by.get(i)?.given ?? '؟');
    const family = by.get(personId)?.family;
    return names[0] + (names.length > 1 ? bin + names.slice(1).join(' بن ') : '') + (family ? ` ${family}` : '');
  }

  /** «نعم» or «لا». Applies the change when enough people said yes; one «لا» rejects it. */
  async answer(accountId: string, changeId: string, answer: unknown): Promise<{ state: string }> {
    if (answer !== 'yes' && answer !== 'no') throw new ConflictException({ error: 'answer_invalid' });
    if (!/^[0-9a-f-]{36}$/.test(changeId)) throw new NotFoundException({ error: 'not_found' });
    const cs0 = await this.pool.query<{ target_person_id: string; author_account_id: string | null; state: string }>(
      'select target_person_id, author_account_id, state from change_set where id = $1 and sensitivity = $2', [changeId, 'sensitive']);
    const cs = cs0.rows[0];
    if (!cs) throw new NotFoundException({ error: 'not_found' });
    const { accounts, required } = await this.confirmers(cs.target_person_id, cs.author_account_id);
    if (!accounts.includes(accountId)) throw new ForbiddenException({ error: 'not_a_confirmer' });
    return tx(this.pool, async c => {
      const locked = await c.query<{ state: string }>('select state from change_set where id = $1 for update', [changeId]);
      if (locked.rows[0]!.state !== 'pending') return { state: locked.rows[0]!.state };
      await c.query(
        `insert into change_confirmation (change_set_id, confirmer_account_id, answer) values ($1, $2, $3)
         on conflict (change_set_id, confirmer_account_id) do update set answer = excluded.answer, at = now()`, [changeId, accountId, answer]);
      if (answer === 'no') {
        await c.query(`update change_set set state = 'rejected' where id = $1`, [changeId]);
        await c.query(`update identity_link set state = 'rejected' where change_set_id = $1`, [changeId]);
        return { state: 'rejected' };
      }
      const yes = await c.query<{ n: number }>(`select count(*)::int as n from change_confirmation where change_set_id = $1 and answer = 'yes'`, [changeId]);
      if (yes.rows[0]!.n < required) return { state: 'pending' };
      await this.apply(c, changeId);
      track(accountId, 'link_confirmed');
      return { state: 'applied' };
    });
  }

  /**
   * Owner, 2026-11-26: choosing «من أنت في هذا الملف» is the importer's own confirmation. An identity-link change whose
   * only confirmer is the importer himself (the target is him, and no link of it points at another member) is applied
   * in the import's transaction and recorded as executed. Anything another person must confirm stays pending.
   * Returns true when it was applied.
   */
  async applyImportOwnLinks(c: PoolClient, changeId: string, importer: string): Promise<boolean> {
    const cs = (await c.query<{ target_person_id: string; account_id: string | null }>(
      `select cs.target_person_id, p.account_id from change_set cs join person p on p.id = cs.target_person_id where cs.id = $1 and cs.state = 'pending' and cs.kind = 'identity_link'`, [changeId])).rows[0];
    if (!cs || cs.account_id !== importer) return false;
    const others = await c.query(
      `select 1 from identity_link l join person t on t.id = l.to_person_id where l.change_set_id = $1 and t.account_id is not null and t.account_id <> $2 limit 1`, [changeId, importer]);
    if (others.rowCount) return false;
    await this.apply(c, changeId);
    await c.query(`delete from inbox_item where dedupe_key = $1`, [`confirm:${changeId}`]);
    return true;
  }

  private async apply(c: PoolClient, changeId: string, family?: string): Promise<void> {
    const kind = (await c.query<{ kind: string; target_person_id: string; author_account_id: string | null }>('select kind, target_person_id, author_account_id from change_set where id = $1', [changeId])).rows[0]!;
    // «التعديلات»: the family is read before the work (a removal takes the person out of it); executed_at is set only here.
    const where = family ?? await familyOfPerson(c, kind.target_person_id);
    if (kind.kind === 'remove_person') {
      await removePerson(c, kind.target_person_id, kind.author_account_id);
      await c.query(`update change_set set state = 'applied' where id = $1`, [changeId]);
      await markExecuted(c, changeId, { family: where });
      return;
    }
    const links = await c.query<{ id: string; record_id: string; from_person_id: string; to_person_id: string; fill_facts: boolean }>(
      `select id, record_id, from_person_id, to_person_id, fill_facts from identity_link where change_set_id = $1 and state = 'pending'`, [changeId]);
    for (const l of links.rows) {
      await c.query('update person_record set person_id = $2 where id = $1', [l.record_id, l.to_person_id]);
      if (l.fill_facts) await fillFacts(c, l.from_person_id, l.to_person_id);
      // The family membership goes with the record (owner's report: the family page missed linked people).
      await c.query(`insert into membership (person_id, group_id, basis, status) select $2, group_id, basis, status from membership where person_id = $1 on conflict do nothing`, [l.from_person_id, l.to_person_id]);
      await c.query(`update identity_link set state = 'applied', applied_at = now() where id = $1`, [l.id]);
      await refreshComponents(c, [l.from_person_id, l.to_person_id]); // the imported branch joins the family now, not before
    }
    await c.query(`update change_set set state = 'applied' where id = $1`, [changeId]);
    await markExecuted(c, changeId, { family: where });
  }
}

/**
 * D-149: what the tree lacks, completed from the imported person: birth year, «deceased» where the tree did not know,
 * and the death year. Never over anything the tree has, and never for a member (he keeps his own facts).
 */
export async function fillFacts(c: Db, from: string, to: string): Promise<void> {
  await c.query(`update person t set birth_calendar = f.birth_calendar, birth_year = f.birth_year, birth_precision = f.birth_precision
                   from person f where t.id = $2 and f.id = $1 and t.account_id is null and t.birth_year is null and f.birth_year is not null`, [from, to]);
  await c.query(`update person t set life_status = 'deceased' from person f
                  where t.id = $2 and f.id = $1 and t.account_id is null and t.life_status = 'unknown' and f.life_status = 'deceased'`, [from, to]);
  await c.query(`update person t set death_calendar = f.death_calendar, death_year = f.death_year, death_precision = f.death_precision
                   from person f where t.id = $2 and f.id = $1 and t.account_id is null and t.life_status = 'deceased' and t.death_year is null and f.death_year is not null`, [from, to]);
}

/** Removes an unregistered person: his links go, he leaves the family, and his row stays marked for the history. */
export async function removePerson(c: Db, personId: string, actor: string | null): Promise<void> {
  const near = await c.query<{ id: string }>(
    `select distinct p.id from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
       join person p on p.id in (a.person_id, b.person_id)
      where (a.person_id = $1 or b.person_id = $1) and p.id <> $1`, [personId]);
  await c.query('delete from relation where from_record in (select id from person_record where person_id = $1) or to_record in (select id from person_record where person_id = $1)', [personId]);
  await c.query('delete from membership where person_id = $1', [personId]);
  await c.query('update person set removed_at = now(), removed_by = $2 where id = $1', [personId, actor]);
  await refreshComponents(c, [personId, ...near.rows.map(x => x.id)]);
}

export interface MyChange {
  id: string; kind: string; label: string; at: string; added: { personId: string; name: string } | null; state: 'applied' | 'pending' | 'rejected' | 'reverted';
  person: { personId: string; name: string; removed: boolean } | null; reason: string | null;
  confirmations: { yes: number; need: number } | null; refused: string | null; diff: { field: string; before: string; after: string }[];
}

const CHANGE_LABEL: Record<string, string> = {
  'relative.add_father': 'أضفت أبًا', 'relative.add_mother': 'أضفت أمًّا', 'relative.add_son': 'أضفت ابنًا', 'relative.add_daughter': 'أضفت بنتًا',
  'relative.add_brother': 'أضفت أخًا', 'relative.add_sister': 'أضفت أختًا', 'relative.add_wife': 'أضفت زوجة', 'relative.add_husband': 'أضفت زوجًا',
  'relative.add_milk_mother': 'أضفت أمًّا من الرضاع', 'relative.link_milk_mother': 'ربطت أمًّا من الرضاع', 'relative.*': 'أضفت قريبًا', 'relative.set_mother': 'حدّدت الأم',
  'person.facts': 'عدّلت بيانات شخص', 'person.remove': 'حذفت شخصًا من الشجرة', remove_person: 'اقترحت حذف شخص',
  identity_link: 'ربطت شخصًا مكررًا بأصله', gedcom_import: 'استوردت ملف شجرة', gedcom_rollback: 'تراجعت عن استيراد',
  founding_import: 'الاستيراد التأسيسي', tree_prune: 'نظّفت شجرة مستوردة', 'profile.add_*': 'أضفت قريبًا من صفحتي', 'profile.*': 'عدّلت صفحتي',
  'join.start_tree': 'بدأت شجرة', 'claim.*': 'تحقق من الانتماء',
};

const FIELD: Record<string, string> = { life_status: 'الحالة', birth: 'الميلاد', death: 'الوفاة', names: 'الاسم' };
function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).filter(x => x !== null && x !== undefined && x !== '').map(x => (typeof x === 'object' ? show(x) : String(x))).join(' ');
  return v === 'alive' ? 'حي' : v === 'deceased' ? 'متوفى' : v === 'unknown' ? 'غير معروف' : String(v);
}
/** «الفرق بين الحقول»: only the fields that changed, in words. */
function factsDiff(before: Record<string, unknown>, after: Record<string, unknown>) {
  return Object.keys(after).filter(k => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
    .map(k => ({ field: FIELD[k] ?? k, before: show(before[k]), after: show(after[k]) }));
}


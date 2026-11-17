import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import type { Pool, PoolClient } from 'pg';
import { PG, tx } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { refreshComponents } from '../kinship/graph';

// Sensitive edits (FR-026, D-043): applied as pending, they grant nothing until confirmed by the affected person if he is
// registered, otherwise by two close verified relatives of the affected person (not the author). One «لا» rejects.
// Today the pending kinds are identity links (an imported record mapped to an existing person). Others will join.

type Db = Pool | PoolClient;
export const REQUIRED_YES = 2;

export interface PendingView {
  id: string; kind: string; author: string | null; targetName: string; detail: string; yes: number; required: number; mine: 'yes' | 'no' | null;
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
    const r = await this.pool.query<{ id: string; account_id: string }>(
      `select p.id, p.account_id from person p join account a on a.id = p.account_id and a.status = 'active'
        where p.component_id = (select component_id from person where id = $1) and p.id <> $1`, [targetPersonId],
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

  /** Pending changes this account may answer. */
  async pendingFor(accountId: string): Promise<PendingView[]> {
    const r = await this.pool.query<{ id: string; kind: string; target_person_id: string; author_account_id: string | null; reason: string | null; given: string; author_name: string | null }>(
      `select cs.id, cs.kind, cs.target_person_id, cs.author_account_id, cs.reason, tpn.given,
              (select apn.given from person ap join person_name apn on apn.person_id = ap.id where ap.account_id = cs.author_account_id) as author_name
         from change_set cs join person_name tpn on tpn.person_id = cs.target_person_id
         join person t on t.id = cs.target_person_id
        where cs.state = 'pending' and cs.sensitivity = 'sensitive'
          and t.component_id = (select component_id from person where account_id = $1)
        order by cs.created_at`, [accountId],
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
        id: x.id, kind: x.kind, author: x.author_name, targetName: x.given, detail: x.reason ?? '', yes: a.rows[0]!.yes, required, mine: a.rows[0]!.mine,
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

  private async apply(c: PoolClient, changeId: string): Promise<void> {
    const kind = (await c.query<{ kind: string; target_person_id: string; author_account_id: string | null }>('select kind, target_person_id, author_account_id from change_set where id = $1', [changeId])).rows[0]!;
    if (kind.kind === 'remove_person') { await removePerson(c, kind.target_person_id, kind.author_account_id); await c.query(`update change_set set state = 'applied' where id = $1`, [changeId]); return; }
    const links = await c.query<{ id: string; record_id: string; from_person_id: string; to_person_id: string }>(
      `select id, record_id, from_person_id, to_person_id from identity_link where change_set_id = $1 and state = 'pending'`, [changeId]);
    for (const l of links.rows) {
      await c.query('update person_record set person_id = $2 where id = $1', [l.record_id, l.to_person_id]);
      // The family membership goes with the record (owner's report: the family page missed linked people).
      await c.query(`insert into membership (person_id, group_id, basis, status) select $2, group_id, basis, status from membership where person_id = $1 on conflict do nothing`, [l.from_person_id, l.to_person_id]);
      await c.query(`update identity_link set state = 'applied', applied_at = now() where id = $1`, [l.id]);
      await refreshComponents(c, [l.from_person_id, l.to_person_id]); // the imported branch joins the family now, not before
    }
    await c.query(`update change_set set state = 'applied' where id = $1`, [changeId]);
  }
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


import { markExecuted } from '../changes/executed';
import { assertEditAllowed } from '../moderation/edit-restriction';
import type { Pool, PoolClient } from 'pg';
import { refreshComponents } from '../kinship/graph';

// D-132 (owner, 2026-11-18): an imported tree turned out to be full of wrong names and links, and members have already
// joined it, so it can no longer be rolled back as a whole. «Prune» removes the batch's people except those who must stay:
//   - registered members;
//   - people edited inside the app: a link added or changed by a member, a correction or proposal about them, a merge;
//   - people the app's own data points to: posts, memories, events, requests, gatherings, games, notes, declarations, photos;
//   - (with --keep-invited) people who were sent an invitation that is still open;
//   - and the fathers of everyone kept, up to the root of the tree.
// Everyone added inside the app (not by this batch) is never touched. The owner then imports the corrected file from the
// app, where the people kept are matched by name (D-129) instead of duplicated.
// Operator only, on the server (D-090). `plan` does everything in a transaction and rolls it back; `apply` commits it.
// The names it prints stay on the server: the real tree never goes into AI tools (D-057).

export type KeepReason = 'registered' | 'edited' | 'proposal' | 'merged' | 'referenced' | 'invited' | 'ancestor' | 'added_in_app';
export interface KeptPerson { personId: string; xref: string | null; name: string; reasons: KeepReason[]; detail: string[] }
export interface PruneReport {
  batchId: string; mode: 'plan' | 'apply';
  inBatch: number; kept: number; removed: number;
  byReason: Partial<Record<KeepReason, number>>;
  relationsRemoved: number; invitesVoided: number; marriagesRemoved: number;
  roots: { personId: string; name: string; descendantsKept: number }[];
  keptPeople: KeptPerson[];
  ms: number;
}

/** Tables of the app's own data that point at a person; a person they point to is kept. */
const REFERENCES: [string, string][] = [
  ['post', 'about_person_id'], ['post', 'author_person_id'], ['memory_entry', 'person_id'], ['family_event', 'person_id'],
  ['help_request', 'subject_person_id'], ['need_request', 'requester_person_id'], ['direct_help', 'requester_person_id'],
  ['fund_nomination', 'nominee_person_id'], ['gathering', 'organizer_person_id'], ['game_round', 'person_id'],
  ['game_setting', 'person_id'], ['game_challenge', 'from_person_id'], ['game_challenge', 'to_person_id'],
  ['game_congrats', 'from_person_id'], ['game_congrats', 'to_person_id'], ['private_note', 'person_id'],
  ['relative_declaration', 'person_id'], ['verification_case', 'target_person_id'], ['person_photo', 'person_id'],
];

const nasab = (given: string, anc: string[] | null, family: string | null) =>
  [given, ...(anc ?? []).map(a => `بن ${a}`), family ?? ''].filter(Boolean).join(' ');

/**
 * `apply` must be given the number of people the plan said it would remove (`expectRemoved`): if anything changed in
 * between (a member joined, an edit), nothing is removed and the plan has to be read again.
 */
export async function pruneBatch(pool: Pool, batchId: string, o: { apply: boolean; keepInvited?: boolean; expectRemoved?: number }): Promise<PruneReport> {
  if (!/^[0-9a-f-]{36}$/.test(batchId)) throw new Error('not_found');
  const t0 = Date.now();
  const c = await pool.connect();
  try {
    await c.query('begin');
    const report = await prune(c, batchId, o);
    report.ms = Date.now() - t0;
    if (o.apply && report.removed !== o.expectRemoved) throw Object.assign(new Error('count_changed'), { removed: report.removed });
    await c.query(o.apply ? 'commit' : 'rollback');
    return report;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

async function ids(c: PoolClient, sql: string, args: unknown[]): Promise<string[]> {
  return (await c.query<{ id: string }>(sql, args)).rows.map(r => r.id);
}

async function prune(c: PoolClient, batchId: string, o: { apply: boolean; keepInvited?: boolean }): Promise<PruneReport> {
  const b = (await c.query<{ id: string; uploaded_by: string; state: string; change_set_id: string | null }>(
    `select id, uploaded_by, state, change_set_id from import_batch where id = $1 for update`, [batchId])).rows[0];
  if (!b) throw new Error('not_found');
  if (b.state !== 'committed') throw new Error('not_committed');
  const cs = b.change_set_id;

  // The batch's people: everyone whose every record came from this batch. A person with any other record was added or
  // merged inside the app and is never removed.
  const scope = new Set(await ids(c,
    `select distinct pr.person_id as id from person_record pr where pr.import_batch_id = $1
       and not exists (select 1 from person_record o where o.person_id = pr.person_id and o.import_batch_id is distinct from $1)`, [batchId]));
  const scopeArr = [...scope];
  const why = new Map<string, Set<KeepReason>>();
  const detail = new Map<string, Set<string>>();
  const mark = (id: string, r: KeepReason, d?: string) => {
    if (!scope.has(id)) return;
    (why.get(id) ?? why.set(id, new Set()).get(id)!).add(r);
    if (d) (detail.get(id) ?? detail.set(id, new Set()).get(id)!).add(d);
  };

  for (const id of await ids(c, 'select id from person where id = any($1::uuid[]) and account_id is not null', [scopeArr])) mark(id, 'registered');
  // A link added, changed or confirmed by a member (not written by the import): both of its people.
  for (const r of (await c.query<{ a: string; b: string }>(
    `select fp.person_id as a, tp.person_id as b from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
      where r.change_set_id is distinct from $2 and (fp.person_id = any($1::uuid[]) or tp.person_id = any($1::uuid[]))`, [scopeArr, cs])).rows) {
    mark(r.a, 'edited'); mark(r.b, 'edited');
  }
  for (const id of await ids(c, 'select target_person_id as id from change_set where target_person_id = any($1::uuid[]) and id is distinct from $2', [scopeArr, cs])) mark(id, 'proposal');
  for (const r of (await c.query<{ a: string; b: string }>(
    `select from_person_id as a, to_person_id as b from identity_link where (from_person_id = any($1::uuid[]) or to_person_id = any($1::uuid[]))
        and change_set_id is distinct from $2 and state in ('pending', 'applied')`, [scopeArr, cs])).rows) { mark(r.a, 'merged'); mark(r.b, 'merged'); }
  for (const [t, col] of REFERENCES) {
    for (const id of await ids(c, `select distinct ${col} as id from ${t} where ${col} = any($1::uuid[])`, [scopeArr])) mark(id, 'referenced', t);
  }
  // Gatherings may name a grandfather in their target, and list the people invited.
  for (const r of (await c.query<{ t: string; inv: string[] }>(`select target::text as t, invited::text[] as inv from gathering`)).rows) {
    for (const id of scopeArr) if (r.t.includes(id) || r.inv.includes(id)) mark(id, 'referenced', 'gathering');
  }
  if (o.keepInvited) {
    for (const id of await ids(c,
      `select distinct pr.person_id as id from invite i join person_record pr on pr.id = i.person_record_id
        where pr.person_id = any($1::uuid[]) and i.used_at is null and i.declined_at is null and i.expires_at > now()`, [scopeArr])) mark(id, 'invited');
  }

  // Fathers up to the root, from everyone who stays: the kept people of the batch and everyone not in it.
  const fathers = new Map<string, string[]>();
  for (const r of (await c.query<{ child: string; father: string }>(
    `select tp.person_id as child, fp.person_id as father from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
       join person f on f.id = fp.person_id where r.type = 'PARENT_OF' and f.gender = 'm'`)).rows) {
    (fathers.get(r.child) ?? fathers.set(r.child, []).get(r.child)!).push(r.father); // a disputed lineage keeps both fathers
  }
  const staying = new Set<string>([...why.keys()]);
  // People outside the batch who are linked to it (added in the app): their fathers stay too.
  const linkedOutside = await ids(c,
    `select distinct case when fp.person_id = any($1::uuid[]) then tp.person_id else fp.person_id end as id
       from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
      where (fp.person_id = any($1::uuid[])) <> (tp.person_id = any($1::uuid[]))`, [scopeArr]);
  const queue = [...staying, ...linkedOutside];
  const seen = new Set(queue);
  while (queue.length) {
    const p = queue.pop()!;
    for (const f of fathers.get(p) ?? []) {
      if (scope.has(f) && !why.has(f)) mark(f, 'ancestor');
      if (!seen.has(f)) { seen.add(f); queue.push(f); }
    }
  }

  const keep = new Set(why.keys());
  const remove = scopeArr.filter(p => !keep.has(p));

  // Who is kept, by name, for the owner to check (printed on the server only).
  const keptIds = [...keep, ...linkedOutside.filter(p => !scope.has(p))];
  const names = new Map((await c.query<{ id: string; given: string; ancestor_names: string[] | null; family: string | null; xref: string | null }>(
    `select p.id, pn.given, pn.ancestor_names, pn.family,
            (select pr.legacy_id from person_record pr where pr.person_id = p.id and pr.import_batch_id = $2 limit 1) as xref
       from person p join person_name pn on pn.person_id = p.id where p.id = any($1::uuid[])`, [keptIds, batchId])).rows.map(r => [r.id, r]));
  const keptPeople: KeptPerson[] = keptIds.map(id => {
    const n = names.get(id);
    return { personId: id, xref: n?.xref ?? null, name: n ? nasab(n.given, n.ancestor_names, n.family) : '(بلا اسم)', reasons: scope.has(id) ? [...why.get(id)!] : ['added_in_app' as KeepReason], detail: [...(detail.get(id) ?? [])] };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const byReason: Partial<Record<KeepReason, number>> = {};
  for (const k of keptPeople) for (const r of k.reasons) byReason[r] = (byReason[r] ?? 0) + 1;

  // The tops of the kept lines: kept people of the batch with no father kept. Normally one: the family's root.
  const roots = [...keep].filter(p => !(fathers.get(p) ?? []).some(f => keep.has(f) || !scope.has(f)));
  const children = new Map<string, string[]>();
  for (const [ch, fs] of fathers) for (const f of fs) (children.get(f) ?? children.set(f, []).get(f)!).push(ch);
  const below = (r: string) => { const s = new Set<string>(); const q = [r]; while (q.length) for (const ch of children.get(q.pop()!) ?? []) if (keep.has(ch) && !s.has(ch)) { s.add(ch); q.push(ch); } return s.size; };
  const rootsOut = roots.map(r => ({ personId: r, name: keptPeople.find(k => k.personId === r)?.name ?? '', descendantsKept: below(r) })).sort((a, b) => b.descendantsKept - a.descendantsKept);

  // Remove: links to and from the removed people, their marriages, open invitations, records, names and the people.
  const recIds = await ids(c, 'select id from person_record where person_id = any($1::uuid[])', [remove]);
  const relIds = await ids(c, 'select id from relation where from_record = any($1::uuid[]) or to_record = any($1::uuid[])', [recIds]);
  const touched = await ids(c,
    `select distinct pr.person_id as id from relation r join person_record pr on pr.id in (r.from_record, r.to_record)
      where r.id = any($1::uuid[]) and not (pr.person_id = any($2::uuid[]))`, [relIds, remove]);
  const marriages = (await c.query('delete from marriage_event where relation_id = any($1::uuid[])', [relIds])).rowCount ?? 0;
  await c.query('delete from nursing where relation_id = any($1::uuid[])', [relIds]);
  await c.query('delete from relation where id = any($1::uuid[])', [relIds]);
  await c.query('delete from identity_link where record_id = any($1::uuid[]) or from_person_id = any($2::uuid[]) or to_person_id = any($2::uuid[])', [recIds, remove]);
  await c.query('delete from import_candidate where person_id = any($1::uuid[])', [remove]);
  const invites = (await c.query('delete from invite where person_record_id = any($1::uuid[]) and used_at is null', [recIds])).rowCount ?? 0;
  await c.query('delete from person_record where id = any($1::uuid[])', [recIds]);
  await c.query('delete from membership where person_id = any($1::uuid[])', [remove]);
  await c.query('delete from person_name where person_id = any($1::uuid[])', [remove]);
  await c.query('delete from privacy_setting where person_id = any($1::uuid[])', [remove]);
  await c.query('update change_set set target_person_id = null where target_person_id = any($1::uuid[])', [remove]);
  await c.query('update import_batch set anchor_person_id = null where anchor_person_id = any($1::uuid[])', [remove]);
  const comps = await ids(c, 'select distinct component_id as id from person where id = any($1::uuid[]) and component_id is not null', [remove]);
  await c.query('delete from person where id = any($1::uuid[])', [remove]);
  await c.query('delete from kin_graph k where k.component_id = any($1::uuid[]) and not exists (select 1 from person p where p.component_id = k.component_id)', [comps]);
  if (touched.length) await refreshComponents(c, touched);

  const counts = { inBatch: scope.size, kept: keep.size, removed: remove.length, relationsRemoved: relIds.length, invitesVoided: invites, marriagesRemoved: marriages };
  // Counts only in the record (no names), as for every change.
  const prunedId = (await c.query<{ id: string }>(`insert into change_set (author_account_id, kind, payload_json, reason) values ($1, 'tree_prune', $2, 'تنظيف شجرة مستوردة قبل إعادة استيرادها') returning id`,
    [b.uploaded_by, JSON.stringify({ batch: batchId, ...counts, byReason, keepInvited: !!o.keepInvited })])).rows[0]!.id;
  const pruneFamily = cs ? (await c.query<{ family_id: string | null }>('select family_id from change_set where id = $1', [cs])).rows[0]?.family_id ?? null : null;
  await assertEditAllowed(c, b.uploaded_by, [{ personId: (await c.query<{ id: string }>('select id from person where account_id = $1', [b.uploaded_by])).rows[0]?.id, familyIds: pruneFamily ? [pruneFamily] : [] }], { bulk: true });
  await markExecuted(c, prunedId, { family: pruneFamily }); // one summarised event, in the family of the import it cleans
  await c.query('insert into audit_log (actor_account_id, action, object_ref) values ($1, $2, $3)', [b.uploaded_by, 'import.prune', `import_batch:${batchId}`]);

  return { batchId, mode: o.apply ? 'apply' : 'plan', ...counts, byReason, roots: rootsOut, keptPeople, ms: 0 };
}

/** Every committed import batch (founding and from the app), to find the one to prune. */
export async function importBatches(pool: Pool) {
  const r = await pool.query<{ id: string; kind: string; state: string; file_name: string | null; created_at: Date; persons: number; members: number }>(
    `select b.id, b.kind, b.state, b.file_name, b.created_at,
            (select count(distinct pr.person_id)::int from person_record pr where pr.import_batch_id = b.id) as persons,
            (select count(distinct p.id)::int from person_record pr join person p on p.id = pr.person_id where pr.import_batch_id = b.id and p.account_id is not null) as members
       from import_batch b where b.state = 'committed' order by b.created_at`);
  return r.rows.map(x => ({ id: x.id, kind: x.kind, file: x.file_name, at: x.created_at.toISOString(), persons: x.persons, members: x.members }));
}

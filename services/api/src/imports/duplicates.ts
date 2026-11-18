import type { Pool, PoolClient } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { refreshComponents } from '../kinship/graph';

// D-133 (owner, 2026-11-18): the same wife had been added once for each son, so the tree held several copies of her and
// each son saw a different «mother». This finds such copies and merges the certain ones, on the server, by the operator.
// Certain: same sex, the same name (spelling variants such as ة/ه and shadda are the same), no different family name,
// they share a husband or wife, or a father or mother, and at least one was added in the app (two people of the
// imported file with one name may well be two people, such as a son named after a brother who died). Others with the same name in the same family are listed only,
// to be checked and merged in the app («هو نفسه»). A registered member is never merged away; two members are never merged.
// `plan` runs everything in a transaction and rolls it back; `--apply=<N>` commits only if N copies are merged.

export interface DupGroup { keep: { personId: string; name: string; registered: boolean }; copies: { personId: string; name: string }[]; why: string }
export interface DupReport { mode: 'plan' | 'apply'; merged: number; groups: DupGroup[]; possible: { name: string; count: number }[]; ms: number }

interface P { id: string; gender: string; key: string; fam: string; name: string; registered: boolean; imported: boolean; at: number; comp: string | null }

const SHARE_SPOUSE = 'زوجها أو زوجته واحد', SHARE_PARENT = 'أبوه أو أمه واحد';
const TABLES: [string, string][] = [
  ['post', 'about_person_id'], ['post', 'author_person_id'], ['memory_entry', 'person_id'], ['family_event', 'person_id'],
  ['help_request', 'subject_person_id'], ['need_request', 'requester_person_id'], ['direct_help', 'requester_person_id'],
  ['fund_nomination', 'nominee_person_id'], ['gathering', 'organizer_person_id'], ['private_note', 'person_id'],
  ['relative_declaration', 'person_id'], ['verification_case', 'target_person_id'], ['change_set', 'target_person_id'],
];

export async function mergeDuplicates(pool: Pool, o: { apply: boolean; expectMerged?: number }): Promise<DupReport> {
  const t0 = Date.now();
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await run(c);
    r.mode = o.apply ? 'apply' : 'plan';
    r.ms = Date.now() - t0;
    if (o.apply && r.merged !== o.expectMerged) throw Object.assign(new Error('count_changed'), { merged: r.merged });
    await c.query(o.apply ? 'commit' : 'rollback');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

async function run(c: PoolClient): Promise<DupReport> {
  const people = new Map<string, P>();
  for (const r of (await c.query<{ id: string; gender: string; given: string; family: string | null; anc: string[] | null; account_id: string | null; imported: boolean; at: Date; comp: string | null }>(
    `select p.id, p.gender, pn.given, pn.family, pn.ancestor_names as anc, p.account_id, p.created_at as at, p.component_id as comp,
            exists (select 1 from person_record pr where pr.person_id = p.id and pr.import_batch_id is not null) as imported
       from person p join person_name pn on pn.person_id = p.id
      where p.removed_at is null and exists (select 1 from person_record pr where pr.person_id = p.id)`)).rows) {
    people.set(r.id, { id: r.id, gender: r.gender, key: normalizeName(r.given), fam: normalizeName(r.family ?? ''), name: [r.given, ...(r.anc ?? []).map(a => `بن ${a}`), r.family ?? ''].filter(Boolean).join(' '), registered: !!r.account_id, imported: r.imported, at: r.at.getTime(), comp: r.comp });
  }
  // Links at the level of people (records already merged count once).
  const spouses = new Map<string, Set<string>>(), parents = new Map<string, Set<string>>(), kids = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(v);
  for (const r of (await c.query<{ type: string; a: string; b: string }>(
    `select r.type, fp.person_id as a, tp.person_id as b from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record where r.type in ('PARENT_OF', 'SPOUSE_OF')`)).rows) {
    if (r.type === 'SPOUSE_OF') { add(spouses, r.a, r.b); add(spouses, r.b, r.a); } else { add(parents, r.b, r.a); add(kids, r.a, r.b); }
  }
  const same = (a: P, b: P) => a.gender === b.gender && a.key === b.key && (!a.fam || !b.fam || a.fam === b.fam);
  // Candidates: people sharing a spouse or a parent, with the same name.
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!; parent.set(x, r); return r; };
  const why = new Map<string, string>();
  const union = (a: string, b: string, w: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); why.set(find(a), w); };
  const scan = (hub: Map<string, Set<string>>, w: string) => {
    for (const group of hub.values()) {
      const list = [...group].map(id => people.get(id)).filter((x): x is P => !!x);
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!, b = list[j]!;
        if (!same(a, b)) continue;
        if (a.imported && b.imported) continue; // two of the file's own people: the file may hold two of that name
        if (parents.get(a.id)?.has(b.id) || parents.get(b.id)?.has(a.id)) continue; // a father and son of the same name
        union(a.id, b.id, w);
      }
    }
  };
  scan(spouses, SHARE_SPOUSE); // the wives of one man, the husbands of one woman
  scan(kids, SHARE_PARENT); // the children of one parent
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) (groups.get(find(id)) ?? groups.set(find(id), []).get(find(id))!).push(id);

  const out: DupGroup[] = [];
  let merged = 0;
  const touched: string[] = [];
  for (const [root, ids] of groups) {
    const ps = ids.map(id => people.get(id)!);
    const members = ps.filter(p => p.registered);
    if (members.length > 1 || ps.length < 2) continue; // two members are two people
    const keep = members[0] ?? ps.sort((a, b) => Number(b.imported) - Number(a.imported) || a.at - b.at)[0]!;
    const copies = ps.filter(p => p.id !== keep.id);
    for (const d of copies) await mergeInto(c, d.id, keep.id);
    merged += copies.length;
    touched.push(keep.id, ...copies.map(d => d.id));
    out.push({ keep: { personId: keep.id, name: keep.name, registered: keep.registered }, copies: copies.map(d => ({ personId: d.id, name: d.name })), why: why.get(root) ?? '' });
  }
  if (touched.length) {
    // Two copies of a link (the husband to each copy of his wife) are one link now.
    await c.query(`delete from relation r using (
        select r2.id, row_number() over (partition by r2.type, fp.person_id, tp.person_id order by r2.created_at, r2.id) as n
          from relation r2 join person_record fp on fp.id = r2.from_record join person_record tp on tp.id = r2.to_record
         where fp.person_id = any($1::uuid[]) or tp.person_id = any($1::uuid[])) d
      where r.id = d.id and d.n > 1
        and not exists (select 1 from marriage_event m where m.relation_id = r.id) and not exists (select 1 from nursing n where n.relation_id = r.id)`, [touched]);
    await refreshComponents(c, touched);
    await c.query(`insert into change_set (kind, payload_json, reason) values ('merge_duplicates', $1, 'دمج أشخاص مكررين')`, [JSON.stringify({ merged, groups: out.length })]);
  }
  // Same name and sex in the same family, without a shared link: listed only (names, no merging).
  const byKey = new Map<string, P[]>();
  const mergedIds = new Set(out.flatMap(g => g.copies.map(x => x.personId)));
  for (const p of people.values()) if (!mergedIds.has(p.id) && p.comp) (byKey.get(`${p.comp}|${p.gender}|${p.key}|${p.fam}`) ?? byKey.set(`${p.comp}|${p.gender}|${p.key}|${p.fam}`, []).get(`${p.comp}|${p.gender}|${p.key}|${p.fam}`)!).push(p);
  // At least one of them added in the app (the file's own namesakes are the file's business).
  const possible = [...byKey.values()].filter(l => l.length > 1 && l.some(p => !p.imported && !p.registered)).map(l => ({ name: l[0]!.name, count: l.length }));
  return { mode: 'plan', merged, groups: out, possible, ms: 0 };
}

/** The copy's records, links and family go to the person kept; what the app holds about the copy too. */
async function mergeInto(c: PoolClient, dup: string, keep: string) {
  const recs = (await c.query<{ id: string }>('select id from person_record where person_id = $1', [dup])).rows;
  for (const r of recs) {
    await c.query(`insert into identity_link (record_id, from_person_id, to_person_id, reason, state, applied_at) values ($1, $2, $3, 'شخص مكرر', 'applied', now())`, [r.id, dup, keep]);
  }
  await c.query('update person_record set person_id = $2 where person_id = $1', [dup, keep]);
  await c.query('insert into membership (person_id, group_id, basis, status) select $2, group_id, basis, status from membership where person_id = $1 on conflict do nothing', [dup, keep]);
  await c.query('delete from membership where person_id = $1', [dup]);
  for (const [t, col] of TABLES) await c.query(`update ${t} set ${col} = $2 where ${col} = $1`, [dup, keep]);
  await c.query('update person set removed_at = now() where id = $1', [dup]);
}

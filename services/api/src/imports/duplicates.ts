import type { Pool, PoolClient } from 'pg';
import { normalizeName } from '@qurba/arabic';
import { refreshComponents } from '../kinship/graph';

// D-133 (owner, 2026-11-18): the same wife had been added once for each son, and sometimes the husband too, so the tree
// held several copies of one couple and each son saw a different «mother». This finds copies and merges the certain ones,
// on the server, by the operator; the rest are listed with what is known about each, to merge one by one (`merge`).
//
// Two people are the same only if they have the same sex and name (ة/ه, shadda and the like are the same), no different
// family name, at least one of them was added in the app, they are not both members, neither is the other's parent or
// child, their fathers (if both are recorded) are not two different people, AND one of these holds, counting people
// already found to be the same as one (repeated until nothing more is found):
//   - they share a husband or wife, a father or mother, or a child;
//   - they are each married to someone of the same name who is (by the same rules) a copy of the other's spouse.
// A copy that could be the same as two different people is never merged (listed instead): the family names sons after
// their grandfathers, so «دخيّل» may be three generations. `plan` changes nothing; `--apply=<N>` merges exactly N copies.

export interface Who { personId: string; short: string; name: string; source: string; father: string | null; spouses: string[]; children: number }
export interface DupGroup { keep: Who; copies: Who[]; why: string }
export interface DupReport { mode: 'plan' | 'apply' | 'merge'; merged: number; groups: DupGroup[]; possible: Who[][]; ms: number }

interface P { id: string; gender: string; key: string; fam: string; given: string; family: string | null; registered: boolean; imported: boolean; xref: string | null; at: number; comp: string | null }

const TABLES: [string, string][] = [
  ['post', 'about_person_id'], ['post', 'author_person_id'], ['memory_entry', 'person_id'], ['family_event', 'person_id'],
  ['help_request', 'subject_person_id'], ['need_request', 'requester_person_id'], ['direct_help', 'requester_person_id'],
  ['fund_nomination', 'nominee_person_id'], ['gathering', 'organizer_person_id'], ['private_note', 'person_id'],
  ['relative_declaration', 'person_id'], ['verification_case', 'target_person_id'], ['change_set', 'target_person_id'],
];

async function inTx<T>(pool: Pool, apply: boolean, f: (c: PoolClient) => Promise<T>, check: (r: T) => void): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await f(c);
    check(r);
    await c.query(apply ? 'commit' : 'rollback');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

export async function mergeDuplicates(pool: Pool, o: { apply: boolean; expectMerged?: number }): Promise<DupReport> {
  const t0 = Date.now();
  return inTx(pool, o.apply, async c => { const r = await run(c, true); r.mode = o.apply ? 'apply' : 'plan'; r.ms = Date.now() - t0; return r; },
    r => { if (o.apply && r.merged !== o.expectMerged) throw Object.assign(new Error('count_changed'), { merged: r.merged }); });
}

/** One copy into the person kept, chosen by the operator from the list (short ids as printed). */
export async function mergeOne(pool: Pool, copyShort: string, keepShort: string): Promise<DupReport> {
  const t0 = Date.now();
  return inTx(pool, true, async c => {
    const g = await Graph.load(c);
    const copy = g.byShort(copyShort), keep = g.byShort(keepShort);
    if (copy.id === keep.id) throw new Error('same_person');
    if (copy.registered) throw new Error('copy_is_member');
    if (copy.gender !== keep.gender) throw new Error('gender_differs');
    if (g.parents.get(copy.id)?.has(keep.id) || g.parents.get(keep.id)?.has(copy.id)) throw new Error('parent_and_child');
    // D-146: a grandfather and his grandson of one name are two people (the family names sons after grandfathers).
    if (g.ancestors(copy.id).has(keep.id) || g.ancestors(keep.id).has(copy.id)) throw new Error('ancestor_and_descendant');
    const group: DupGroup = { keep: g.who(keep), copies: [g.who(copy)], why: 'اختيارك' };
    await mergeInto(c, copy.id, keep.id);
    await finish(c, [copy.id, keep.id], 1, 1);
    return { mode: 'merge' as const, merged: 1, groups: [group], possible: [], ms: Date.now() - t0 };
  }, () => undefined);
}

class Graph {
  people = new Map<string, P>();
  spouses = new Map<string, Set<string>>(); parents = new Map<string, Set<string>>(); kids = new Map<string, Set<string>>();
  static async load(c: PoolClient): Promise<Graph> {
    const g = new Graph();
    for (const r of (await c.query<{ id: string; gender: string; given: string; family: string | null; account_id: string | null; xref: string | null; imported: boolean; at: Date; comp: string | null }>(
      `select p.id, p.gender, pn.given, pn.family, p.account_id, p.created_at as at, p.component_id as comp,
              (select pr.legacy_id from person_record pr where pr.person_id = p.id and pr.import_batch_id is not null limit 1) as xref,
              exists (select 1 from person_record pr where pr.person_id = p.id and pr.import_batch_id is not null) as imported
         from person p join person_name pn on pn.person_id = p.id
        where p.removed_at is null and exists (select 1 from person_record pr where pr.person_id = p.id)`)).rows) {
      g.people.set(r.id, { id: r.id, gender: r.gender, key: normalizeName(r.given), fam: normalizeName(r.family ?? ''), given: r.given, family: r.family, registered: !!r.account_id, imported: r.imported, xref: r.xref, at: r.at.getTime(), comp: r.comp });
    }
    const add = (m: Map<string, Set<string>>, k: string, v: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(v);
    for (const r of (await c.query<{ type: string; a: string; b: string }>(
      `select r.type, fp.person_id as a, tp.person_id as b from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record where r.type in ('PARENT_OF', 'SPOUSE_OF')`)).rows) {
      if (r.a === r.b) continue;
      if (r.type === 'SPOUSE_OF') { add(g.spouses, r.a, r.b); add(g.spouses, r.b, r.a); } else { add(g.parents, r.b, r.a); add(g.kids, r.a, r.b); }
    }
    return g;
  }
  /** Everyone above a person, through fathers and mothers, at any depth. */
  ancestors(id: string): Set<string> {
    const out = new Set<string>(); const todo = [id];
    while (todo.length) for (const p of this.parents.get(todo.pop()!) ?? []) if (!out.has(p)) { out.add(p); todo.push(p); }
    return out;
  }
  byShort(s: string): P {
    const hits = [...this.people.values()].filter(p => p.id.startsWith(s.toLowerCase()));
    if (hits.length !== 1) throw new Error(hits.length ? 'short_id_ambiguous' : 'person_not_found');
    return hits[0]!;
  }
  label(p: P) { return [p.given, p.family ?? ''].filter(Boolean).join(' '); }
  who(p: P): Who {
    const father = [...(this.parents.get(p.id) ?? [])].map(x => this.people.get(x)).find(x => x?.gender === 'm');
    return {
      personId: p.id, short: p.id.slice(0, 8), name: this.label(p),
      source: p.registered ? 'مسجّل' : p.imported ? `من الملف ${p.xref ?? ''}`.trim() : 'أُضيف في التطبيق',
      father: father ? this.label(father) : null,
      spouses: [...(this.spouses.get(p.id) ?? [])].map(x => this.people.get(x)).filter((x): x is P => !!x).map(x => this.label(x)),
      children: this.kids.get(p.id)?.size ?? 0,
    };
  }
}

async function run(c: PoolClient, apply: boolean): Promise<DupReport> {
  const g = await Graph.load(c);
  const P = g.people;
  const uf = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (uf.get(r) !== undefined && uf.get(r) !== r) r = uf.get(r)!; if (x !== r) uf.set(x, r); return r; };
  const cls = (ids: Iterable<string> | undefined) => new Set([...(ids ?? [])].map(find));
  const members = (root: string) => [...P.keys()].filter(id => find(id) === root);
  const why = new Map<string, string>();
  const fatherOf = (id: string) => [...(g.parents.get(id) ?? [])].filter(x => P.get(x)?.gender === 'm');
  const compatible = (a: P, b: P) => {
    if (a.gender !== b.gender || a.key !== b.key || (a.fam && b.fam && a.fam !== b.fam)) return false;
    if (a.imported && b.imported) return false; // two of the file's own people of one name may be two people
    const ra = find(a.id), rb = find(b.id);
    if (ra === rb) return false;
    if ([...members(ra), ...members(rb)].filter(id => P.get(id)!.registered).length > 1) return false;
    if (cls(g.parents.get(a.id)).has(rb) || cls(g.parents.get(b.id)).has(ra)) return false;
    // D-146: nor an ancestor and his descendant, at any depth (a son named after his great-grandfather).
    for (const x of members(ra)) if (cls(g.ancestors(x)).has(rb)) return false;
    for (const x of members(rb)) if (cls(g.ancestors(x)).has(ra)) return false;
    const fa = cls(fatherOf(a.id)), fb = cls(fatherOf(b.id));
    if (fa.size && fb.size && ![...fa].some(x => fb.has(x))) return false; // two different fathers: two people
    return true;
  };
  const shares = (a: string, b: string, m: Map<string, Set<string>>) => { const x = cls(m.get(a)); return [...cls(m.get(b))].some(y => x.has(y)); };
  // Candidates: same sex and name in the same family graph or linked to it.
  const byKey = new Map<string, P[]>();
  for (const p of P.values()) (byKey.get(`${p.gender}|${p.key}`) ?? byKey.set(`${p.gender}|${p.key}`, []).get(`${p.gender}|${p.key}`)!).push(p);
  for (let round = 0; round < 20; round++) {
    // For each person added in the app, the people he could be; merged only when there is exactly one.
    const found: [string, string, string][] = [];
    for (const list of byKey.values()) {
      if (list.length < 2) continue;
      for (const a of list) {
        if (a.imported || a.registered) continue; // the copy is the one added in the app
        const targets = new Map<string, string>();
        for (const b of list) {
          if (b.id === a.id || !compatible(a, b)) continue;
          let w: string | null = null;
          if (shares(a.id, b.id, g.spouses)) w = 'زوجهما أو زوجتهما واحد';
          else if (shares(a.id, b.id, g.parents)) w = 'أبوهما أو أمهما واحد';
          else if (shares(a.id, b.id, g.kids)) w = 'لهما الابن نفسه';
          else {
            // A copy of a couple: each married to someone of the same name, those two being copies of each other.
            for (const sa of g.spouses.get(a.id) ?? []) for (const sb of g.spouses.get(b.id) ?? []) {
              const x = P.get(sa), y = P.get(sb);
              if (x && y && (find(sa) === find(sb) || compatible(x, y))) w = 'نسخة من الزوجين';
            }
          }
          if (w) targets.set(find(b.id), w);
        }
        // Several targets that are themselves one person (three copies of one wife of one man) count as one.
        const ts = [...targets.keys()];
        const one = ts.every((x, i) => ts.slice(i + 1).every(y => {
          const px = P.get(x)!, py = P.get(y)!;
          return compatible(px, py) && (shares(x, y, g.spouses) || shares(x, y, g.parents) || shares(x, y, g.kids));
        }));
        if (ts.length && one) for (const t of ts) found.push([a.id, t, targets.get(t)!]);
      }
    }
    let changed = false;
    for (const [a, t, w] of found) {
      const ra = find(a), rt = find(t);
      if (ra === rt || !compatible(P.get(a)!, P.get(t)!)) continue;
      uf.set(ra, rt); why.set(rt, w); changed = true;
      // A copied couple: the spouses are copies too, when unambiguous.
      for (const sa of g.spouses.get(a) ?? []) {
        const x = P.get(sa)!;
        const ys = [...(g.spouses.get(t) ?? [])].map(s => P.get(s)!).filter(y => y && find(y.id) !== find(sa) && compatible(x, y));
        if (ys.length === 1 && !x.imported) { uf.set(find(sa), find(ys[0]!.id)); why.set(find(ys[0]!.id), 'نسخة من الزوجين'); }
      }
    }
    if (!changed) break;
  }
  const groups = new Map<string, string[]>();
  for (const id of P.keys()) { const r = find(id); if (r !== id || uf.has(id)) (groups.get(r) ?? groups.set(r, []).get(r)!).push(id); }
  const out: DupGroup[] = [];
  let merged = 0;
  const touched: string[] = [];
  for (const [root, ids0] of groups) {
    const ids = [...new Set([root, ...ids0])];
    if (ids.length < 2) continue;
    const ps = ids.map(id => P.get(id)!);
    const keep = ps.find(p => p.registered) ?? ps.slice().sort((a, b) => Number(b.imported) - Number(a.imported) || a.at - b.at)[0]!;
    const copies = ps.filter(p => p.id !== keep.id);
    out.push({ keep: g.who(keep), copies: copies.map(p => g.who(p)), why: why.get(root) ?? '' });
    if (apply) for (const d of copies) await mergeInto(c, d.id, keep.id);
    merged += copies.length;
    touched.push(keep.id, ...copies.map(d => d.id));
  }
  if (touched.length) await finish(c, touched, merged, out.length);
  // Namesakes left, with at least one added in the app: listed with what is known, to merge by hand (`merge`).
  const done = new Set(out.flatMap(x => x.copies.map(y => y.personId)));
  const possible: Who[][] = [];
  for (const list of byKey.values()) {
    const left = list.filter(p => !done.has(p.id) && p.comp);
    const fams = new Map<string, P[]>();
    for (const p of left) (fams.get(`${p.comp}|${p.fam}`) ?? fams.set(`${p.comp}|${p.fam}`, []).get(`${p.comp}|${p.fam}`)!).push(p);
    for (const l of fams.values()) if (l.length > 1 && l.some(p => !p.imported && !p.registered)) possible.push(l.map(p => g.who(p)));
  }
  return { mode: 'plan', merged, groups: out, possible, ms: 0 };
}

async function finish(c: PoolClient, touched: string[], merged: number, groups: number) {
  // Two copies of a link (the husband to each copy of his wife) are one link now.
  await c.query(`delete from relation r using (
      select r2.id, row_number() over (partition by r2.type, fp.person_id, tp.person_id order by r2.created_at, r2.id) as n
        from relation r2 join person_record fp on fp.id = r2.from_record join person_record tp on tp.id = r2.to_record
       where fp.person_id = any($1::uuid[]) or tp.person_id = any($1::uuid[])) d
    where r.id = d.id and d.n > 1
      and not exists (select 1 from marriage_event m where m.relation_id = r.id) and not exists (select 1 from nursing n where n.relation_id = r.id)`, [touched]);
  await refreshComponents(c, touched);
  await c.query(`insert into change_set (kind, payload_json, reason) values ('merge_duplicates', $1, 'دمج أشخاص مكررين')`, [JSON.stringify({ merged, groups })]);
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

// ---- D-146: seeing one person's links, undoing a merge, and removing one wrong parent link -----------------------------

export interface Inspected extends Who { removed: boolean; registered: boolean; fathers: { short: string; name: string }[]; mothers: { short: string; name: string }[]; line: string; merges: { copy: string; name: string; at: string; records: number }[]; problem: string | null }

/** Everyone of that name (or that short id): their fathers, line up to the root, children, and copies merged into them. */
export async function inspectPeople(pool: Pool, q: string): Promise<Inspected[]> {
  const c = await pool.connect();
  try {
    const g = await Graph.load(c);
    const key = normalizeName(q);
    const hits = /^[0-9a-f]{6,}$/i.test(q) ? [...g.people.values()].filter(p => p.id.startsWith(q.toLowerCase())) : [...g.people.values()].filter(p => p.key === key);
    const removed = (await c.query<{ id: string }>('select id from person where removed_at is not null and id = any($1::uuid[])', [hits.map(h => h.id)])).rows.map(r => r.id);
    const out: Inspected[] = [];
    for (const p of hits) {
      const ps = [...(g.parents.get(p.id) ?? [])].map(x => g.people.get(x)).filter((x): x is P => !!x);
      const line: string[] = []; let cur: P | undefined = p; const seen = new Set<string>();
      while (cur && !seen.has(cur.id) && line.length < 12) { seen.add(cur.id); line.push(cur.given); cur = [...(g.parents.get(cur.id) ?? [])].map(x => g.people.get(x)).find(x => x?.gender === 'm'); }
      const merges = (await c.query<{ from_person_id: string; given: string; at: Date; n: number }>(
        `select l.from_person_id, pn.given, max(l.applied_at) as at, count(*)::int as n from identity_link l join person_name pn on pn.person_id = l.from_person_id
          where l.to_person_id = $1 and l.reason = 'شخص مكرر' and l.state = 'applied' group by l.from_person_id, pn.given order by 3`, [p.id])).rows;
      const fathers = ps.filter(x => x.gender === 'm'), mothers = ps.filter(x => x.gender !== 'm');
      const problem = fathers.length > 1 ? 'له أكثر من أب' : g.ancestors(p.id).has(p.id) ? 'هو جدّ نفسه' : mothers.length > 1 ? 'له أكثر من أم' : null;
      out.push({ ...g.who(p), removed: removed.includes(p.id), registered: p.registered, fathers: fathers.map(x => ({ short: x.id.slice(0, 8), name: g.label(x) })), mothers: mothers.map(x => ({ short: x.id.slice(0, 8), name: g.label(x) })), line: line.join(' بن '), merges: merges.map(m => ({ copy: m.from_person_id.slice(0, 8), name: m.given, at: m.at.toISOString().slice(0, 16), records: m.n })), problem });
    }
    return out;
  } finally { c.release(); }
}

/** Undoes a merge: the copy's own records (and so its links) go back to it, and it is a person again. */
export async function unmerge(pool: Pool, copyShort: string): Promise<{ copy: string; keep: string; records: number }> {
  return inTx(pool, true, async c => {
    const ids = (await c.query<{ id: string }>(`select distinct from_person_id as id from identity_link where reason = 'شخص مكرر' and state = 'applied' and from_person_id::text like $1`, [copyShort.toLowerCase() + '%'])).rows;
    if (ids.length !== 1) throw new Error(ids.length ? 'short_id_ambiguous' : 'no_merge_found');
    const copy = ids[0]!.id;
    const links = (await c.query<{ id: string; record_id: string; to_person_id: string }>(`select id, record_id, to_person_id from identity_link where reason = 'شخص مكرر' and state = 'applied' and from_person_id = $1`, [copy])).rows;
    const keep = links[0]!.to_person_id;
    for (const l of links) {
      await c.query('update person_record set person_id = $2 where id = $1 and person_id = $3', [l.record_id, copy, l.to_person_id]);
      await c.query(`update identity_link set state = 'reverted', reverted_at = now() where id = $1`, [l.id]);
    }
    await c.query('update person set removed_at = null where id = $1', [copy]);
    await c.query('insert into membership (person_id, group_id, basis, status) select $2, group_id, basis, status from membership where person_id = $1 on conflict do nothing', [keep, copy]);
    await refreshComponents(c, [copy, keep]);
    await c.query(`insert into change_set (kind, payload_json, reason) values ('unmerge_duplicate', $1, 'فصل شخصين دُمجا خطأً')`, [JSON.stringify({ records: links.length })]);
    return { copy: copy.slice(0, 8), keep: keep.slice(0, 8), records: links.length };
  }, () => undefined);
}

/** Removes one wrong «father/mother of» link, chosen by the operator from `inspect`; recorded with no names. */
export async function detachParent(pool: Pool, childShort: string, parentShort: string): Promise<{ removed: number }> {
  return inTx(pool, true, async c => {
    const g = await Graph.load(c);
    const child = g.byShort(childShort), parent = g.byShort(parentShort);
    if (!g.parents.get(child.id)?.has(parent.id)) throw new Error('not_parent');
    const r = await c.query(`delete from relation r using person_record fp, person_record tp
      where r.type = 'PARENT_OF' and fp.id = r.from_record and tp.id = r.to_record and fp.person_id = $1 and tp.person_id = $2`, [parent.id, child.id]);
    await refreshComponents(c, [child.id, parent.id]);
    await c.query(`insert into change_set (kind, payload_json, reason) values ('detach_parent', $1, 'إزالة صلة نسب خاطئة بطلب المشغّل')`, [JSON.stringify({ removed: r.rowCount })]);
    return { removed: r.rowCount ?? 0 };
  }, () => undefined);
}

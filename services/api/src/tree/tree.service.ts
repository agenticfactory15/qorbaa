import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { hiddenFrom } from '../policy/presence';
import type { Kinship } from '@qurba/kinship';
import type { Pool } from 'pg';
import { normalizeName } from '@qurba/arabic';

import { PG } from '../db/db';
import { KinshipService } from '../kinship/kinship.service';
import { personOfAccount, signInSaved } from '../persons/persons';

// Tree focus view (FR-012, D-068): one person at a time — nasab line, grandfather, the father's generation, the person
// (relation, path, mother and spouse links, counts), brothers and sisters, children.
// Privacy (D-046, NFR-020): only the viewer's verified relatives (same component, confirmed edges) are returned, and only
// lineage data: name, gender, living or deceased, joined or not. No phone, city or other personal data here.

export interface TreeNode { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; registered: boolean; saved: boolean; title: string | null; veiled?: boolean }
export interface FocusView {
  me: string;
  person: TreeNode & {
    family: string | null;
    familyId: string | null;
    tribe: { id: string; name: string } | null;
    alone: boolean;
    nasab: TreeNode[];
    path: { id: string; name: string; title: string }[];
    counts: { sons: number; daughters: number; descendants: number };
    mother: (TreeNode & { family: string | null }) | null;
    spouses: (TreeNode & { family: string | null })[];
  };
  grandfather: TreeNode | null;
  fatherId: string | null;
  fatherGeneration: TreeNode[];
  siblings: TreeNode[];
  children: (TreeNode & { motherName: string | null; kids: number })[];
}
export interface SearchHit extends TreeNode { nasab: string; family: string | null; degree: number | null }

const NASAB_MAX = 30;
export const WINDOW_MAX = 600;
/** D-118 §3: at most this many people in one printed tree. */
export const PRINT_MAX = 3000;

@Injectable()
export class TreeService {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(KinshipService) private readonly kinship: KinshipService) {}

  private async viewer(accountId: string) {
    const me = await personOfAccount(this.pool, accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const kin = await this.kinship.engineFor(me.personId);
    if (!kin) throw new NotFoundException({ error: 'no_person' });
    return { me: me.personId, kin };
  }

  /**
   * D-147: of the women hidden from this viewer (D-101), those who chose to show their kunya in the tree appear by it
   * alone («أم محمد»): no name, no family name. Only in the tree views (not search).
   */
  private async hide(kin: Kinship, me: string, ids: Iterable<string>): Promise<{ hidden: Set<string>; veil: Map<string, string> }> {
    const hidden = await hiddenFrom(this.pool, kin, me, ids);
    const veil = new Map<string, string>();
    if (!hidden.size) return { hidden, veil };
    const r = await this.pool.query<{ id: string; kunya: string }>(
      `select p.id, pn.kunya from person p join person_name pn on pn.person_id = p.id join privacy_setting s on s.person_id = p.id
        where p.id = any($1::uuid[]) and s.kunya_public and coalesce(pn.kunya, '') <> ''`, [[...hidden]]);
    for (const x of r.rows) { veil.set(x.id, x.kunya); hidden.delete(x.id); }
    return { hidden, veil };
  }

  private async rows(ids: string[], veil?: Map<string, string>) {
    const r = await this.pool.query<{ id: string; given: string; gender: 'm' | 'f'; life_status: string; registered: boolean; saved: boolean; family: string | null; birth_year: number | null; created_at: Date }>(
      `select p.id, pn.given, p.gender, p.life_status, p.account_id is not null as registered, ${signInSaved('p.account_id')} as saved, p.birth_year, p.created_at,
              coalesce((select g.name from membership m join kin_group g on g.id = m.group_id
                         where m.person_id = p.id and m.basis = 'lineage' and g.kind = 'family' limit 1), pn.family) as family
         from person p join person_name pn on pn.person_id = p.id where p.id = any($1::uuid[])`,
      [[...new Set(ids)]],
    );
    for (const x of r.rows) { const k = veil?.get(x.id); if (k) Object.assign(x, { given: k, family: null, birth_year: null, veiled: true }); }
    return new Map(r.rows.map(x => [x.id, x as typeof x & { veiled?: boolean }]));
  }

  private async alone(accountId: string, me: string): Promise<boolean> {
    const r = await this.pool.query<{ others: number }>(
      `select count(*)::int as others from person o where o.component_id = (select component_id from person where id = $2) and o.id <> $2
          and (o.account_id is not null or not exists (select 1 from person_record pr where pr.person_id = o.id and pr.created_by = $1))`, [accountId, me]);
    return r.rows[0]!.others === 0;
  }

  async focus(accountId: string, target: string): Promise<FocusView> {
    const { me, kin } = await this.viewer(accountId);
    const id = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(id) || !kin.has(id) || !kin.connected(me, id)) throw new NotFoundException({ error: 'not_found' }); // never reveal who exists elsewhere
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    // D-101: women this viewer may not see are left out (their names and places), as if not recorded.
    const near = [id, ...kin.parents(id), ...kin.children(id), ...kin.marriages(id).map(s => s.spouse), ...(father(id) ? kin.children(father(id)!) : [])];
    const gfx = father(id) ? father(father(id)!) : null;
    if (gfx) near.push(...kin.children(gfx));
    for (const c of kin.children(id)) near.push(...kin.parents(c));
    const pathIds = kin.path(me, id).map(s => s.id);
    const { hidden, veil } = await this.hide(kin, me, [...near, ...pathIds]);
    if (hidden.has(id)) throw new NotFoundException({ error: 'not_found' });
    const seen = (x: string) => !hidden.has(x);
    const mother = (x: string) => { const m = kin.parents(x).find(p => !kin.male(p)) ?? null; return m && seen(m) ? m : null; };
    const nasabIds: string[] = [];
    for (let c: string | null = id; c && nasabIds.length < NASAB_MAX; c = father(c)) nasabIds.push(c);
    const f = father(id), gf = f ? father(f) : null, m = mother(id);
    const sons = (x: string) => kin.children(x).filter(c => (kin.male(x) ? father(c) === x : true));
    const fatherGeneration = (gf ? sons(gf) : f ? [f] : []).filter(seen);
    const siblings = (f ? sons(f) : [id]).filter(seen);
    const allChildren = sons(id);
    const children = allChildren.filter(seen);
    const spouses = kin.marriages(id).filter(s => !s.ended).map(s => s.spouse).filter(seen);
    let descendants = 0; const st = [...allChildren];
    while (st.length) { const k = st.pop()!; descendants++; if (kin.male(k)) st.push(...sons(k)); }
    const path = kin.path(me, id);
    const all = [...nasabIds, ...fatherGeneration, ...siblings, ...children, ...spouses, ...path.map(s => s.id), ...(gf ? [gf] : []), ...(m ? [m] : []),
      ...children.map(c => mother(c)).filter((x): x is string => !!x)];
    const rows = await this.rows(all, veil);
    const order = (ids: string[]) => [...ids].sort((a, b) => {
      const x = rows.get(a)!, y = rows.get(b)!;
      return (x.birth_year ?? 9999) - (y.birth_year ?? 9999) || x.created_at.getTime() - y.created_at.getTime();
    });
    const node = (x: string): TreeNode => {
      const r = rows.get(x)!;
      return { id: x, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, registered: r.registered, saved: r.saved, title: x === me ? 'أنت' : kin.title(me, x), ...(r.veiled ? { veiled: true } : {}) };
    };
    const withFamily = (x: string) => ({ ...node(x), family: rows.get(x)!.family });
    // Owner's review: the family page and the tribe page reachable from the tree.
    const grp = (await this.pool.query<{ id: string; tribe_id: string | null; tribe: string | null }>(
      `select g.id, t.id as tribe_id, t.name as tribe from membership m join kin_group g on g.id = m.group_id and g.kind = 'family'
         left join kin_group t on t.id = g.parent_group_id and t.kind = 'tribe'
        where m.person_id = any($1::uuid[]) and m.basis = 'lineage'
        order by array_position($1::uuid[], m.person_id), (t.id is null), g.id limit 1`, [[id, ...nasabIds.filter(x => x !== id)]])).rows[0];
    // Owner's note 24: the whole father line is searched (closest first), so the tribe shows on every relative's page,
    // not only on the member's own.
    const multiMothers = new Set(children.map(c => mother(c))).size > 1;
    return {
      me,
      person: {
        ...node(id), family: rows.get(nasabIds.at(-1)!)?.family ?? rows.get(id)!.family,
        familyId: grp?.id ?? null, tribe: grp?.tribe_id ? { id: grp.tribe_id, name: grp.tribe! } : null,
        // Owner's report: alone in a small tree he started himself (nobody else joined it, every person added by him).
        alone: id === me ? await this.alone(accountId, me) : false,
        nasab: nasabIds.map(node),
        path: path.map(s => ({ id: s.id, name: hidden.has(s.id) ? '…' : rows.get(s.id)!.given, title: s.title })),
        counts: { sons: children.filter(c => kin.male(c)).length, daughters: children.filter(c => !kin.male(c)).length, descendants },
        mother: m ? withFamily(m) : null,
        spouses: spouses.map(withFamily),
      },
      grandfather: gf ? node(gf) : null,
      fatherId: f,
      fatherGeneration: order(fatherGeneration).map(node),
      siblings: order(siblings).map(node),
      children: order(children).map(c => {
        const cm = mother(c);
        return { ...node(c), motherName: multiMothers && cm ? rows.get(cm)!.given : null, kids: kin.children(c).length };
      }),
    };
  }

  /**
   * #83 (owner, 2026-11-18): «أقاربه» on a person's page: his brothers and sisters (half ones marked), his father's
   * brothers and sisters (أعمام، عمات) and his mother's (أخوال، خالات), from Qorbaa's own links. Each person once.
   * D-101: women the viewer may not see are left out and only counted, as elsewhere in the tree.
   */
  async relativesOf(accountId: string, target: string) {
    const { me, kin } = await this.viewer(accountId);
    const id = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(id) || !kin.has(id) || !kin.connected(me, id)) throw new NotFoundException({ error: 'not_found' });
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const mother = (x: string) => kin.parents(x).find(p => !kin.male(p)) ?? null;
    const sibsOf = (x: string) => { const f = father(x), m = mother(x); return [...new Set([...(f ? kin.children(f) : []), ...(m ? kin.children(m) : [])])].filter(c => c !== x); };
    const f = father(id), m = mother(id);
    const groups = {
      brothers: sibsOf(id).filter(x => kin.male(x)), sisters: sibsOf(id).filter(x => !kin.male(x)),
      paternalUncles: f ? sibsOf(f).filter(x => kin.male(x)) : [], paternalAunts: f ? sibsOf(f).filter(x => !kin.male(x)) : [],
      maternalUncles: m ? sibsOf(m).filter(x => kin.male(x)) : [], maternalAunts: m ? sibsOf(m).filter(x => !kin.male(x)) : [],
    };
    const all = [...new Set(Object.values(groups).flat())];
    const { hidden, veil } = await this.hide(kin, me, [id, ...all]);
    if (hidden.has(id)) throw new NotFoundException({ error: 'not_found' });
    const rows = await this.rows(all.filter(x => !hidden.has(x)), veil);
    const half = (x: string, of: string) => { const sf = father(x) === father(of), sm = mother(x) === mother(of); return sf && sm ? null : sf ? 'لأب' : sm ? 'لأم' : null; };
    const out = (ids: string[], of: string) => {
      const vis = ids.filter(x => !hidden.has(x));
      vis.sort((a, b) => (rows.get(a)!.birth_year ?? 9999) - (rows.get(b)!.birth_year ?? 9999) || rows.get(a)!.created_at.getTime() - rows.get(b)!.created_at.getTime());
      return {
        count: vis.length, hidden: ids.length - vis.length,
        list: vis.map(x => { const r = rows.get(x)!; return { id: x, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, registered: r.registered, saved: r.saved, title: x === me ? 'أنت' : kin.title(me, x), half: half(x, of), ...(r.veiled ? { veiled: true } : {}) }; }),
      };
    };
    return {
      brothers: out(groups.brothers, id), sisters: out(groups.sisters, id),
      paternalUncles: f ? out(groups.paternalUncles, f) : out([], id), paternalAunts: f ? out(groups.paternalAunts, f) : out([], id),
      maternalUncles: m && !hidden.has(m) ? out(groups.maternalUncles, m) : out([], id), maternalAunts: m && !hidden.has(m) ? out(groups.maternalAunts, m) : out([], id),
    };
  }

  /** Search by name, or «فلان بن فلان» to narrow by the father; closest relatives first; only the viewer's verified relatives. */
  /**
   * D-126 «الجدد»: relatives who joined Qurba or were added to the tree in the last two weeks, newest first. Verified
   * relatives only, D-101 applied, lineage only (name, relation, nasab to the grandfather).
   */
  async recent(accountId: string): Promise<{ id: string; name: string; gender: 'm' | 'f'; title: string | null; nasab: string; joined: boolean; at: string }[]> {
    const { me, kin } = await this.viewer(accountId);
    const r = await this.pool.query<{ id: string; at: Date; joined: boolean }>(
      `select p.id, greatest(p.created_at, coalesce(a.created_at, p.created_at)) as at,
              (a.created_at is not null and a.created_at > now() - interval '14 days') as joined
         from person p left join account a on a.id = p.account_id
        where p.component_id = (select component_id from person where id = $1) and p.id <> $1
          and (p.created_at > now() - interval '14 days' or a.created_at > now() - interval '14 days')
        order by at desc limit 200`, [me]);
    let ids = r.rows.map(x => x.id).filter(x => kin.has(x) && kin.connected(me, x));
    const hidden = await hiddenFrom(this.pool, kin, me, ids);
    ids = ids.filter(x => !hidden.has(x)).slice(0, 50);
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const chain = (x: string) => { const out = [x]; for (let c = father(x); c && out.length < 3; c = father(c)) out.push(c); return out; };
    const rows = await this.rows(ids.flatMap(chain));
    const meta = new Map(r.rows.map(x => [x.id, x]));
    return ids.map(x => {
      const r0 = rows.get(x)!, ch = chain(x);
      const nasab = ch.map((c, i) => (i ? `${rows.get(ch[i - 1]!)!.gender === 'f' ? 'بنت' : 'بن'} ` : '') + rows.get(c)!.given).join(' ');
      return { id: x, name: r0.given, gender: r0.gender, title: kin.title(me, x), nasab, joined: meta.get(x)!.joined, at: meta.get(x)!.at.toISOString() };
    });
  }

  async search(accountId: string, qIn: unknown): Promise<SearchHit[]> {
    const { me, kin } = await this.viewer(accountId);
    const q = typeof qIn === 'string' ? qIn.slice(0, 80) : '';
    const parts = q.trim().split(/\s+(?:بن|بنت|ابن)\s+/).map(s => normalizeName(s)).filter(Boolean);
    if (!parts.length) return [];
    const like = (s: string) => `${s.replace(/[\\%_]/g, c => `\\${c}`)}%`;
    const r = await this.pool.query<{ id: string }>(
      `select p.id from person p join person_name pn on pn.person_id = p.id
        where p.component_id = (select component_id from person where id = $1) and pn.search_key like $2 limit 500`,
      [me, like(parts[0]!)],
    );
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    let ids = r.rows.map(x => x.id).filter(x => kin.has(x));
    const hidden = await hiddenFrom(this.pool, kin, me, ids);
    ids = ids.filter(x => !hidden.has(x)); // D-101
    if (parts[1]) {
      const fr = await this.rows(ids.map(father).filter((x): x is string => !!x));
      ids = ids.filter(x => { const f = father(x); return !!f && normalizeName(fr.get(f)?.given ?? '').startsWith(parts[1]!); });
    }
    const chain = (x: string) => { const out = [x]; for (let c = father(x); c && out.length < 4; c = father(c)) out.push(c); return out; };
    const rows = await this.rows(ids.flatMap(chain));
    const hits = ids.map(x => ({ x, d: kin.degree(me, x) }));
    hits.sort((a, b) => (a.d ?? 99) - (b.d ?? 99));
    return hits.slice(0, 60).map(({ x, d }) => {
      const r0 = rows.get(x)!, ch = chain(x);
      const nasab = ch.map((c, i) => (i ? `${rows.get(ch[i - 1]!)!.gender === 'f' ? 'بنت' : 'بن'} ` : '') + rows.get(c)!.given).join(' ');
      return {
        id: x, name: r0.given, gender: r0.gender, alive: r0.life_status === 'alive' ? true : r0.life_status === 'deceased' ? false : null,
        registered: r0.registered, saved: r0.saved, title: x === me ? 'أنت' : kin.title(me, x), nasab, family: rows.get(ch.at(-1)!)!.family ?? r0.family, degree: d,
      };
    });
  }

  /**
   * The drawn tree and the list by generation for larger screens (FR-012, Spike B window): from the person's ancestor up to
   * four fathers above, his descendants through sons (daughters are shown, their children belong to their husbands'
   * branches), at most WINDOW_MAX nodes; deeper branches are cut and counted («+N»). Verified relatives only, lineage only.
   */
  async branch(accountId: string, target: string, upIn: unknown): Promise<{ focus: string; me: string; top: string; nodes: (TreeNode & { parent: string | null; depth: number })[]; collapsed: Record<string, number>; canUp: boolean }> {
    const { me, kin } = await this.viewer(accountId);
    const id = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(id) || !kin.has(id) || !kin.connected(me, id)) throw new NotFoundException({ error: 'not_found' });
    const up = Math.min(12, Math.max(0, upIn === undefined || upIn === null || upIn === '' ? 4 : Number(upIn) || 0)); // owner's note 6: climb further
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    let top = id;
    for (let i = 0; i < up; i++) { const f = father(top); if (!f) break; top = f; }
    const sons = (x: string) => (kin.male(x) ? kin.children(x).filter(c => father(c) === x) : []);
    const order: { id: string; parent: string | null; depth: number }[] = [];
    const collapsed: Record<string, number> = {};
    const queue: { id: string; parent: string | null; depth: number }[] = [{ id: top, parent: null, depth: 0 }];
    while (queue.length) {
      const n = queue.shift()!;
      order.push(n);
      const cs = sons(n.id);
      if (order.length + queue.length + cs.length > WINDOW_MAX) {
        if (cs.length) { let d = 0; const st = [...cs]; while (st.length) { const k = st.pop()!; d++; st.push(...sons(k)); } collapsed[n.id] = d; }
        continue;
      }
      for (const c of cs) queue.push({ id: c, parent: n.id, depth: n.depth + 1 });
    }
    const { hidden, veil } = await this.hide(kin, me, order.map(o => o.id)); // D-101: daughters he may not see
    if (hidden.has(id)) throw new NotFoundException({ error: 'not_found' });
    order.splice(0, order.length, ...order.filter(o => !hidden.has(o.id)));
    const rows = await this.rows(order.map(o => o.id), veil);
    const node = (x: string): TreeNode => {
      const r = rows.get(x)!;
      return { id: x, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, registered: r.registered, saved: r.saved, title: x === me ? 'أنت' : kin.title(me, x), ...(r.veiled ? { veiled: true } : {}) };
    };
    const byBirth = (a: { id: string }, b: { id: string }) => {
      const x = rows.get(a.id)!, y = rows.get(b.id)!;
      return (x.birth_year ?? 9999) - (y.birth_year ?? 9999) || x.created_at.getTime() - y.created_at.getTime();
    };
    return { focus: id, me, top, nodes: [...order].sort((a, b) => a.depth - b.depth || byBirth(a, b)).map(o => ({ ...node(o.id), parent: o.parent, depth: o.depth })), collapsed, canUp: !!father(top) && !hidden.has(father(top)!) };
  }

  /**
   * D-118 §3: the data for printing a tree to PDF. The root and his descendants through the sons (a daughter is shown,
   * her children belong to their father's family), up to `gens` generations and PRINT_MAX people. Only the viewer's
   * verified relatives, with D-101 applied here on the server (never hidden by CSS), and names only: no phone, city,
   * photo or birth date leaves this function.
   */
  async printData(accountId: string, target: string, gensIn: unknown, womenIn: unknown) {
    const { me, kin } = await this.viewer(accountId);
    const root = target === 'me' ? me : target;
    if (!/^[0-9a-f-]{36}$/.test(root) || !kin.has(root) || !kin.connected(me, root)) throw new NotFoundException({ error: 'not_found' });
    const gens = Math.min(15, Math.max(1, Number(gensIn) || 6));
    const women = womenIn !== 'false' && womenIn !== false;
    const father = (x: string) => kin.parents(x).find(p => kin.male(p)) ?? null;
    const kidsOf = (x: string) => (kin.male(x) ? kin.children(x).filter(c => father(c) === x && (women || kin.male(c))) : []);
    const order: { id: string; parent: string | null; depth: number }[] = [];
    const queue = [{ id: root, parent: null as string | null, depth: 0 }];
    let cut = 0;
    while (queue.length) {
      const n = queue.shift()!;
      order.push(n);
      if (n.depth + 1 >= gens) { if (kidsOf(n.id).length) cut++; continue; }
      for (const c of kidsOf(n.id)) { if (order.length + queue.length >= PRINT_MAX) { cut++; break; } queue.push({ id: c, parent: n.id, depth: n.depth + 1 }); }
    }
    const { hidden, veil } = await this.hide(kin, me, order.map(o => o.id));
    if (hidden.has(root)) throw new NotFoundException({ error: 'not_found' });
    const shown = order.filter(o => !hidden.has(o.id) && (!o.parent || !hidden.has(o.parent)));
    const rows = await this.rows(shown.map(o => o.id), veil);
    const byBirth = (a: { id: string }, b: { id: string }) => {
      const x = rows.get(a.id)!, y = rows.get(b.id)!;
      return (x.birth_year ?? 9999) - (y.birth_year ?? 9999) || x.created_at.getTime() - y.created_at.getTime();
    };
    const nasab: string[] = []; for (let f = father(root), k = 0; f && k < 6; f = father(f), k++) nasab.push(rows.get(f)?.given ?? (await this.rows([f])).get(f)!.given);
    return {
      root, rootName: rows.get(root)!.given, nasab, family: rows.get(root)!.family,
      generations: Math.max(...shown.map(o => o.depth)) + 1, cut, hiddenWomen: order.length - shown.length, max: PRINT_MAX,
      nodes: [...shown].sort((a, b) => a.depth - b.depth || byBirth(a, b)).map(o => {
        const r = rows.get(o.id)!;
        return { id: o.id, name: r.given, gender: r.gender, alive: r.life_status === 'alive' ? true : r.life_status === 'deceased' ? false : null, parent: o.parent, depth: o.depth };
      }),
    };
  }
}

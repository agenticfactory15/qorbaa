// Kinship engine (DATA-MODEL §3, D-045, ADR-0013 accepted by D-083).
// Layers 1–3: lineage (degree, common ancestors), relations with Arabic titles (paternal, maternal, in-law, milk; a list,
// because two people can be related in several ways), and the approved mahram table (D-060, M4 per D-078).
// Layer 4 (privacy) lives in the API: kinship never grants access by itself.
//
// Ported from the Spike A reference engine (spikes/kinship/reference) that passed 202 hand-written pairs / 930 checks.
// Rules: only confirmed parent edges count; a confirmed milk edge makes the nursing mother and her husbands milk parents of
// the nursed child (and so of his descendants) only; unconfirmed milk counts only for "needs her confirmation";
// ended marriages keep permanent in-law mahram status but do not connect families.

export type Gender = 'm' | 'f';
export type EdgeStatus = 'confirmed' | 'unconfirmed' | 'disputed';
/** P: parent → child. M: milk (nursing) mother → nursed child. S: spouses (from = husband, to = wife). */
export interface Edge { kind: 'P' | 'M' | 'S'; from: string; to: string; status: EdgeStatus; ended?: boolean }
export type MahramResult = 'mahram' | 'not_mahram' | 'needs_confirmation' | 'spouse' | 'woman';
export interface Relation { type: 'spouse' | 'blood' | 'milk' | 'in_law' | 'in_law_2'; title: string; degree?: number; current?: boolean }
export interface PathStep { id: string; title: string }

const enum Milk { None = 0, Confirmed = 1, Any = 2 }
interface Anc { d: number; prev: string | null; milk: boolean }
interface Link { a: string; u: number; d: number; milk: boolean; up: Gender[]; down: Gender[]; upIds: string[]; downIds: string[] }
interface Marriage { spouse: string; ended: boolean }

export class Kinship {
  private readonly gender = new Map<string, Gender>();
  private readonly parentsOf = new Map<string, string[]>();
  private readonly childrenOf = new Map<string, string[]>();
  private readonly marriagesOf = new Map<string, Marriage[]>();
  private readonly milkMothersOf = new Map<string, { mother: string; confirmed: boolean }[]>();
  private readonly ancCache = new Map<string, Map<string, Anc>>();
  private readonly links = new Map<string, string[]>();
  private readonly components = new Map<string, Set<string>>();

  constructor(persons: Iterable<[string, Gender]>, edges: Iterable<Edge>) {
    for (const [id, g] of persons) this.gender.set(id, g);
    const push = <T>(m: Map<string, T[]>, k: string, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    for (const e of edges) {
      if (e.status === 'confirmed' && !(e.kind === 'S' && e.ended)) { push(this.links, e.from, e.to); push(this.links, e.to, e.from); }
      if (e.kind === 'P' && e.status === 'confirmed') { push(this.parentsOf, e.to, e.from); push(this.childrenOf, e.from, e.to); }
      else if (e.kind === 'S' && e.status === 'confirmed') { push(this.marriagesOf, e.from, { spouse: e.to, ended: !!e.ended }); push(this.marriagesOf, e.to, { spouse: e.from, ended: !!e.ended }); }
      else if (e.kind === 'M' && e.status !== 'disputed') push(this.milkMothersOf, e.to, { mother: e.from, confirmed: e.status === 'confirmed' });
    }
    // Fathers first, then by id: the same tie-breaks as the reference engine.
    for (const [k, ps] of this.parentsOf) this.parentsOf.set(k, ps.sort((a, b) => (Number(this.male(b)) - Number(this.male(a))) || cmp(a, b)));
  }

  has(id: string): boolean { return this.gender.has(id); }
  male(x: string): boolean { return this.gender.get(x) === 'm'; }
  parents(x: string): string[] { return this.parentsOf.get(x) ?? []; }
  children(x: string): string[] { return this.childrenOf.get(x) ?? []; }
  marriages(x: string): Marriage[] { return this.marriagesOf.get(x) ?? []; }
  milkMothers(x: string): string[] {
    return (this.milkMothersOf.get(x) ?? []).filter(m => m.confirmed).map(m => m.mother);
  }

  /** Milk parents: the nursing mother and her husbands (the milk father), for the nursed child only. */
  private milkParents(x: string, mode: Milk): string[] {
    if (mode === Milk.None) return [];
    const mothers = (this.milkMothersOf.get(x) ?? []).filter(m => m.confirmed || mode === Milk.Any).map(m => m.mother);
    return mothers.flatMap(m => [m, ...this.marriages(m).map(s => s.spouse)]);
  }

  private ancestors(x: string, mode: Milk = Milk.None): Map<string, Anc> {
    const key = `${mode}:${x}`;
    const hit = this.ancCache.get(key);
    if (hit) return hit;
    const out = new Map<string, Anc>([[x, { d: 0, prev: null, milk: false }]]);
    let frontier = [x];
    while (frontier.length) {
      const next: string[] = [];
      for (const y of frontier) {
        const here = out.get(y)!;
        const ups: [string, boolean][] = [...this.parents(y).map(p => [p, false] as [string, boolean]), ...this.milkParents(y, mode).map(p => [p, true] as [string, boolean])];
        for (const [p, viaMilk] of ups) if (!out.has(p)) { out.set(p, { d: here.d + 1, prev: y, milk: here.milk || viaMilk }); next.push(p); }
      }
      frontier = next;
    }
    if (this.ancCache.size > 5000) this.ancCache.clear();
    this.ancCache.set(key, out);
    return out;
  }

  /** Lowest common ancestor link between o and v, with the gender chains used for titles. */
  private link(o: string, v: string, mode: Milk = Milk.None): Link | null {
    if (!this.has(o) || !this.has(v)) return null;
    const ao = this.ancestors(o, mode), av = this.ancestors(v, mode);
    let best: { a: string; u: number; d: number; milk: boolean } | null = null;
    for (const [a, x] of ao) {
      const y = av.get(a); if (!y) continue;
      const cand = { a, u: x.d, d: y.d, milk: x.milk || y.milk };
      const better = !best || cand.u + cand.d < best.u + best.d
        || (cand.u + cand.d === best.u + best.d && ((best.milk && !cand.milk) || (best.milk === cand.milk && this.male(cand.a) && !this.male(best.a))));
      if (better) best = cand;
    }
    if (!best) return null;
    const upNodes: string[] = [];
    for (let cur = best.a; cur !== o; cur = ao.get(cur)!.prev!) upNodes.push(cur);
    upNodes.reverse();
    const down: string[] = [];
    for (let cur = best.a; cur !== v;) { cur = av.get(cur)!.prev!; down.push(cur); }
    return { ...best, up: upNodes.map(n => this.gender.get(n)!), down: down.map(n => this.gender.get(n)!), upIds: upNodes, downIds: down };
  }

  private bloodTitle(o: string, v: string, l: Link): string | null {
    const vm = this.male(v), { u, d, up, down } = l;
    const side = (s: Gender) => (s === 'm' ? 'أبيك' : 'أمك');
    let t: string | null = null;
    if (u === 0 && d === 0) return null;
    if (d === 0) t = u === 1 ? (vm ? 'أبوك' : 'أمك') : u === 2 ? `${vm ? 'جدك' : 'جدتك'} ${up[0] === 'm' ? 'لأبيك' : 'لأمك'}` : u === 3 ? `${vm ? 'جد' : 'جدة'} ${side(up[0]!)}` : null;
    else if (u === 0) t = d === 1 ? (vm ? 'ابنك' : 'ابنتك') : d === 2 ? (vm ? 'حفيدك' : 'حفيدتك') : null;
    else if (u === 1 && d === 1) {
      const base = vm ? 'أخوك' : 'أختك';
      if (l.milk) t = base;
      else {
        const po = this.parents(o), pv = this.parents(v), shared = po.filter(p => pv.includes(p));
        // «لأبيك/لأمك» only when both other parents are recorded and differ; an unrecorded mother is not a different mother.
        t = shared.length >= 2 || po.length < 2 || pv.length < 2 ? base : `${base} ${this.male(shared[0]!) ? 'لأبيك' : 'لأمك'}`;
      }
    }
    else if (u === 1 && d === 2) t = `${vm ? 'ابن' : 'بنت'} ${down[0] === 'm' ? 'أخيك' : 'أختك'}`;
    else if (u === 2 && d === 1) t = up[0] === 'm' ? (vm ? 'عمك' : 'عمتك') : (vm ? 'خالك' : 'خالتك');
    else if (u === 2 && d === 2) t = `${vm ? 'ابن' : 'بنت'} ${up[0] === 'm' ? (down[0] === 'm' ? 'عمك' : 'عمتك') : (down[0] === 'm' ? 'خالك' : 'خالتك')}`;
    else if (u === 3 && d === 1) t = `${up[1] === 'm' ? (vm ? 'عم' : 'عمة') : (vm ? 'خال' : 'خالة')} ${side(up[0]!)}`;
    // #68-25: a distant relative is named through the nearest relative everybody knows («حفيد عمك», «ابن عم أبيك»),
    // never as a bare degree; the path in the profile shows every step. Beyond that, the shared ancestors.
    if (!t && u >= 1 && u <= 3 && d >= 2) {
      const g = down[0] === 'm';
      const base = u === 1 ? (g ? 'أخيك' : 'أختك')
        : u === 2 ? (up[0] === 'm' ? (g ? 'عمك' : 'عمتك') : (g ? 'خالك' : 'خالتك'))
        : `${up[1] === 'm' ? (g ? 'عم' : 'عمة') : (g ? 'خال' : 'خالة')} ${side(up[0]!)}`;
      const below = d - 1;
      t = below === 1 ? `${vm ? 'ابن' : 'بنت'} ${base}` : below === 2 ? `${vm ? 'حفيد' : 'حفيدة'} ${base}` : `من ذرية ${base}`;
    }
    if (!t && d === 0 && u >= 4) t = `من أجدادك (${arabicDigits(u)} أجيال فوقك)`;
    if (!t && u === 0 && d >= 3) t = `من ذريتك (${arabicDigits(d)} أجيال بعدك)`;
    if (!t) t = `من ذرية أجدادك قبل ${arabicDigits(u)} أجيال`;
    return l.milk ? `${t} من الرضاعة` : t;
  }

  /** Every way v is related to o, most direct first (D-045: a list, not one answer). */
  relations(o: string, v: string): Relation[] {
    if (o === v || !this.has(o) || !this.has(v)) return [];
    const out: Relation[] = [];
    const ended = (isMale: boolean, e: boolean) => (e ? (isMale ? ' السابق' : ' السابقة') : '');
    const spouseWord = (s: string, e: boolean) => `${this.male(s) ? 'زوجك' : 'زوجتك'}${ended(this.male(s), e)}`;
    const genitive = (t: string) => t.replace(/^أخوك/, 'أخيك').replace(/^أبوك/, 'أبيك');
    const construct = (t: string) => ({ 'أبوك': 'والد', 'أمك': 'والدة', 'أخوك': 'أخو', 'أختك': 'أخت', 'ابنك': 'ابن', 'ابنتك': 'بنت' } as Record<string, string>)[t]
      ?? t.replace(/أختك$/, 'أخت').replace(/تك$/, 'ة').replace(/ك$/, '');
    const vm = this.male(v);
    for (const m of this.marriages(o)) if (m.spouse === v) out.push({ type: 'spouse', title: spouseWord(v, m.ended), current: !m.ended });
    const b = this.link(o, v, Milk.None);
    if (b) out.push({ type: 'blood', title: this.bloodTitle(o, v, b)!, degree: b.u + b.d });
    const mk = this.link(o, v, Milk.Confirmed);
    if (mk && mk.milk && !b) out.push({ type: 'milk', title: this.bloodTitle(o, v, mk)!, degree: mk.u + mk.d });
    for (const m of this.marriages(o)) {
      const s = m.spouse;
      if (this.parents(s).includes(v)) out.push({ type: 'in_law', title: `${vm ? 'والد' : 'والدة'} ${spouseWord(s, m.ended)}`, current: !m.ended });
      if (this.children(s).includes(v) && !this.children(o).includes(v)) out.push({ type: 'in_law', title: `${vm ? 'ابن' : 'بنت'} ${spouseWord(s, m.ended)}`, current: !m.ended });
    }
    for (const p of this.parents(o)) for (const m of this.marriages(p)) if (m.spouse === v && !this.parents(o).includes(v))
      out.push({ type: 'in_law', title: `${vm ? 'زوج' : 'زوجة'} ${this.male(p) ? 'أبيك' : 'أمك'}${ended(vm, m.ended)}`, current: !m.ended });
    for (const c of this.children(o)) for (const m of this.marriages(c)) if (m.spouse === v)
      out.push({ type: 'in_law', title: `${vm ? 'زوج' : 'زوجة'} ${this.male(c) ? 'ابنك' : 'ابنتك'}${ended(vm, m.ended)}`, current: !m.ended });
    // Two hops: the spouse of a blood relative, or a blood relative of my spouse.
    const viaRel: { deg: number; title: string }[] = [];
    for (const m of this.marriages(v)) {
      const r = m.spouse; if (r === o) continue;
      const l = this.link(o, r, Milk.None); if (l && l.u + l.d > 0) viaRel.push({ deg: l.u + l.d, title: `${vm ? 'زوج' : 'زوجة'} ${genitive(this.bloodTitle(o, r, l)!)}${ended(vm, m.ended)}` });
    }
    for (const m of this.marriages(o)) {
      const l = this.link(m.spouse, v, Milk.None); if (l && l.u + l.d > 1) viaRel.push({ deg: l.u + l.d, title: `${construct(this.bloodTitle(m.spouse, v, l)!)} ${spouseWord(m.spouse, m.ended)}` });
    }
    viaRel.sort((x, y) => x.deg - y.deg).forEach(x => out.push({ type: 'in_law_2', title: x.title }));
    return out;
  }

  title(o: string, v: string): string | null { return this.relations(o, v)[0]?.title ?? null; }

  /** Where a distant blood relative's branch meets the viewer's branch. */
  distantCommonAncestor(o: string, v: string): { id: string; generations: number } | null {
    const blood = this.link(o, v);
    if (!blood || blood.u < 4 || !blood.d || this.marriages(o).some(m => m.spouse === v)) return null;
    return { id: blood.a, generations: blood.u };
  }

  /** Number of parent/child steps on the blood path (E-03): brother 2, uncle 3, first cousin 4. */
  degree(o: string, v: string): number | null { const b = this.link(o, v, Milk.None); return b ? b.u + b.d : null; }

  /** Close relatives (D-047): degree ≤ 4, confirmed milk at the same degree, or a current in-law hop. */
  close(o: string, v: string): boolean {
    if (o === v) return true;
    const b = this.link(o, v, Milk.None); if (b && b.u + b.d <= 4) return true;
    const mk = this.link(o, v, Milk.Confirmed); if (mk && mk.u + mk.d <= 4) return true;
    return this.relations(o, v).some(r => (r.type === 'spouse' || r.type === 'in_law') && r.current);
  }

  /** Connected by confirmed edges at any depth (D-046), ended marriages excluded. The API answers this from component ids. */
  connected(o: string, v: string): boolean { return this.componentOf(o).has(v); }

  /** Every person reachable from x by confirmed edges (parent, milk, current marriage), as the reference "verified" rule. */
  componentOf(x: string): ReadonlySet<string> {
    // The graph never changes after construction, so each component is computed once and shared by all its members
    // (#260 REC-13: connected() was a full traversal on every call, inside per-row loops).
    const hit = this.components.get(x);
    if (hit) return hit;
    const seen = new Set<string>([x]); const q = [x];
    while (q.length) for (const n of this.links.get(q.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
    for (const n of seen) this.components.set(n, seen);
    return seen;
  }

  /** Approved mahram table (DATA-MODEL §3.4, D-060, M4 per D-078), from a woman's perspective. Used only for women's privacy. */
  mahram(w: string, v: string): MahramResult {
    if (!this.male(v)) return 'woman';
    if (this.marriages(w).some(m => m.spouse === v && !m.ended)) return 'spouse';
    const lineage = (mode: Milk) => {
      const aw = this.ancestors(w, mode), av = this.ancestors(v, mode);
      for (const [a, x] of aw) {
        const y = av.get(a); if (!y) continue;
        const u = x.d, d = y.d;
        if ((u >= 1 && d === 0) || (u === 0 && d >= 1) || (u === 1 && d >= 1) || (u >= 2 && d === 1)) return true; // N1–N5 and milk equivalents (R1)
      }
      return false;
    };
    if (lineage(Milk.Confirmed)) return 'mahram';
    for (const m of this.marriages(w)) { // M1, M2: the husband's ascendants and descendants, even after the marriage ended
      const hv = this.ancestors(m.spouse).get(v); if (hv && hv.d >= 1) return 'mahram';
      const vh = this.ancestors(v).get(m.spouse); if (vh && vh.d >= 1) return 'mahram';
    }
    const aw = this.ancestors(w);
    for (const m of this.marriages(v)) { // M3: husband of a female descendant
      const x = aw.get(m.spouse) ? null : this.ancestors(m.spouse).get(w);
      if (x && x.d >= 1) return 'mahram';
    }
    for (const m of this.marriages(v)) { // M4 with a shared child (D-078)
      const x = aw.get(m.spouse);
      if (x && x.d >= 1 && !aw.has(v) && this.children(v).some(c => this.parents(c).includes(m.spouse))) return 'mahram';
    }
    if (lineage(Milk.Any)) return 'needs_confirmation'; // R2: milk not yet confirmed by her
    for (const m of this.marriages(v)) { const x = aw.get(m.spouse); if (x && x.d >= 1 && !aw.has(v)) return 'needs_confirmation'; } // M4 without a shared child
    return 'not_mahram';
  }

  /**
   * The path in names (FR-011): shortest path from o to v over confirmed parent, child and current spouse edges,
   * each step titled from o's point of view, e.g. أبوك ← جدك لأبيك ← عمك ← ابن عمك. Empty if not connected.
   */
  path(o: string, v: string, maxSteps = 30): PathStep[] {
    if (o === v || !this.has(o) || !this.has(v)) return [];
    // The family states the path by blood (أبوك ← جدك ← عمك ← ابن عمك); marriages are used only if there is no blood path.
    return this.pathIds(o, v, maxSteps).map(id => ({ id, title: this.title(o, id) ?? 'قريبك' }));
  }

  /** The ids of path(o, v) without the titles, for callers that only need the steps (#260 REC-13: scope checks). */
  pathIds(o: string, v: string, maxSteps = 30): string[] {
    if (o === v || !this.has(o) || !this.has(v)) return [];
    const l = this.link(o, v, Milk.None);
    return (l ? [...l.upIds, ...l.downIds].filter((id, i, a) => a.indexOf(id) === i) : this.bfs(o, v, maxSteps, true)) ?? [];
  }

  private bfs(o: string, v: string, maxSteps: number, spouses: boolean): string[] | null {
    const prev = new Map<string, string>([[o, o]]);
    let frontier = [o];
    for (let depth = 0; frontier.length && depth < maxSteps && !prev.has(v); depth++) {
      const next: string[] = [];
      for (const y of frontier) {
        const ns = [...(spouses ? this.marriages(y).filter(m => !m.ended).map(m => m.spouse) : []), ...this.parents(y), ...this.children(y)];
        for (const n of ns) if (!prev.has(n)) { prev.set(n, y); next.push(n); }
      }
      frontier = next;
    }
    if (!prev.has(v)) return null;
    const ids: string[] = [];
    for (let cur = v; cur !== o; cur = prev.get(cur)!) ids.push(cur);
    return ids.reverse();
  }
}

/** UX-SPEC §5: Arabic-Indic digits in every title. */
const arabicDigits = (n: number) => String(n).replace(/[0-9]/g, d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);

const cmp = (a: string, b: string) => {
  const na = Number(a), nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a < b ? -1 : a > b ? 1 : 0;
};

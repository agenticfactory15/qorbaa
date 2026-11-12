// Strategy (b): in-process adjacency over confirmed edges, plus the shared rule definitions used by both strategies.
// Rules (DATA-MODEL §3.2, D-045, D-047):
//  - Blood ancestry follows confirmed PARENT edges; a confirmed milk edge (M) counts as a parent edge for the nursed child
//    and its descendants only (DATA-MODEL §3.1). Unconfirmed and disputed edges never count.
//  - close(O,V): a common ancestor A (O and V included) with depth(O,A) + depth(V,A) <= 4, or a one-hop in-law rule:
//    spouse, spouse's parent, spouse's child, child's spouse, parent's spouse.
//  - verified(O,V): connected through confirmed P, M or S edges (any depth). Kept as a component id, recomputed on write.

export class KinModel {
  constructor(n) {
    this.n = n;
    this.parents = Array.from({ length: n + 1 }, () => []);
    this.children = Array.from({ length: n + 1 }, () => []);
    this.spouses = Array.from({ length: n + 1 }, () => []);
    this.component = new Int32Array(n + 1);
    this.version = 0;
  }
  static fromRelations(n, relations) {
    const m = new KinModel(n);
    for (const r of relations) m.addEdge(r);
    m.recomputeComponents();
    return m;
  }
  addEdge(r) {
    if (r.status !== 'confirmed') return;
    if (r.kind === 'P' || r.kind === 'M') { this.parents[r.to].push(r.from); this.children[r.from].push(r.to); }
    else if (r.kind === 'S') { this.spouses[r.from].push(r.to); this.spouses[r.to].push(r.from); }
  }
  removeEdge(r) {
    const del = (a, x) => { const i = a.indexOf(x); if (i >= 0) a.splice(i, 1); };
    if (r.kind === 'P' || r.kind === 'M') { del(this.parents[r.to], r.from); del(this.children[r.from], r.to); }
    else if (r.kind === 'S') { del(this.spouses[r.from], r.to); del(this.spouses[r.to], r.from); }
  }
  /** Map ancestor -> min depth, O itself at 0, up to maxDepth. */
  ancestors(o, maxDepth = Infinity) {
    const d = new Map([[o, 0]]);
    let frontier = [o], depth = 0;
    while (frontier.length && depth < maxDepth) {
      depth++;
      const next = [];
      for (const x of frontier) for (const p of this.parents[x]) if (!d.has(p)) { d.set(p, depth); next.push(p); }
      frontier = next;
    }
    return d;
  }
  bloodDistance(o, v, maxSum = Infinity) {
    const lim = maxSum === Infinity ? Infinity : maxSum;
    const ao = this.ancestors(o, lim), av = this.ancestors(v, lim);
    let best = Infinity;
    const [small, big] = ao.size < av.size ? [ao, av] : [av, ao];
    for (const [a, da] of small) { const db = big.get(a); if (db !== undefined && da + db < best) best = da + db; }
    return best;
  }
  close(o, v) {
    if (o === v) return true;
    if (this.bloodDistance(o, v, 4) <= 4) return true;
    const sp = this.spouses[o];
    if (sp.includes(v)) return true;
    for (const s of sp) if (this.parents[s].includes(v) || this.children[s].includes(v)) return true;
    for (const c of this.children[o]) if (this.spouses[c].includes(v)) return true;
    for (const p of this.parents[o]) if (this.spouses[p].includes(v)) return true;
    return false;
  }
  /** All the ways O and V are related: blood (lowest common ancestors) and through one spouse on either side. */
  relations(o, v) {
    const out = [];
    const blood = (a, b) => {
      const aa = this.ancestors(a), ab = this.ancestors(b);
      let best = Infinity; const lcas = [];
      for (const [x, d1] of aa) { const d2 = ab.get(x); if (d2 === undefined) continue; const s = d1 + d2; if (s < best) { best = s; lcas.length = 0; } if (s === best) lcas.push(x); }
      return best === Infinity ? null : { degree: best, via: lcas.sort((p, q) => p - q) };
    };
    const b = blood(o, v); if (b) out.push({ kind: 'blood', ...b });
    for (const s of this.spouses[o]) { const r = blood(s, v); if (r) out.push({ kind: 'via_my_spouse', spouse: s, ...r }); }
    for (const s of this.spouses[v]) { const r = blood(o, s); if (r) out.push({ kind: 'via_their_spouse', spouse: s, ...r }); }
    return out;
  }
  recomputeComponents() {
    const parent = new Int32Array(this.n + 1).map((_, i) => i);
    const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
    for (let x = 1; x <= this.n; x++) { for (const p of this.parents[x]) join(x, p); for (const s of this.spouses[x]) join(x, s); }
    for (let x = 1; x <= this.n; x++) this.component[x] = find(x);
    this.version++;
  }
  verified(o, v) { return this.component[o] === this.component[v]; }
  audience(o) { const c = this.component[o]; const ids = []; for (let x = 1; x <= this.n; x++) if (this.component[x] === c && x !== o) ids.push(x); return ids; }
}

export function toKinRelations(relations) {
  return relations.map(r => r.type === 'PARENT_OF' ? { kind: 'P', from: r.from, to: r.to, status: r.status }
    : r.type === 'NURSED_BY' ? { kind: 'M', from: r.to, to: r.from, status: r.status }
    : { kind: 'S', from: Math.min(r.from, r.to), to: Math.max(r.from, r.to), status: r.status });
}

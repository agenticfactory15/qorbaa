// Reference kinship rules for Spike A1/A2: relations with Arabic titles, degree, close, verified, and the mahram table (D-060).
// Spike code: the real engine is written in packages/kinship after the owner approves the spike results (D-058).

const MILK_NONE = 0, MILK_CONFIRMED = 1, MILK_ANY = 2;

export class Kin {
  constructor(persons, edges) {
    this.g = Object.fromEntries(Object.entries(persons).map(([id, [, gender]]) => [Number(id), gender]));
    this.edges = edges;
  }
  male(x) { return this.g[x] === 'm'; }
  parents(x) { return this.edges.filter(e => e.kind === 'P' && e.to === x && e.status === 'confirmed').map(e => e.from).sort((a, b) => (this.male(b) - this.male(a)) || a - b); }
  children(x) { return this.edges.filter(e => e.kind === 'P' && e.from === x && e.status === 'confirmed').map(e => e.to); }
  marriages(x) { return this.edges.filter(e => e.kind === 'S' && (e.from === x || e.to === x)).map(e => ({ spouse: e.from === x ? e.to : e.from, ended: !!e.ended })); }
  /** Milk parents: the nursing mother and her husbands (the milk father), for the nursed child only. */
  milkParents(x, mode) {
    if (mode === MILK_NONE) return [];
    const mothers = this.edges.filter(e => e.kind === 'M' && e.to === x && (e.status === 'confirmed' || mode === MILK_ANY)).map(e => e.from);
    return mothers.flatMap(m => [m, ...this.marriages(m).map(s => s.spouse)]);
  }
  /** id -> { d, prev (the node below on the path), milk (path used a milk edge) } */
  ancestors(x, mode = MILK_NONE) {
    const out = new Map([[x, { d: 0, prev: null, milk: false }]]);
    let frontier = [x];
    while (frontier.length) {
      const next = [];
      for (const y of frontier) {
        const here = out.get(y);
        const ups = [...this.parents(y).map(p => [p, false]), ...this.milkParents(y, mode).map(p => [p, true])];
        for (const [p, viaMilk] of ups) if (!out.has(p)) { out.set(p, { d: here.d + 1, prev: y, milk: here.milk || viaMilk }); next.push(p); }
      }
      frontier = next;
    }
    return out;
  }
  /** Lowest common ancestor link between o and v, with the gender chains used for titles. */
  link(o, v, mode = MILK_NONE) {
    const ao = this.ancestors(o, mode), av = this.ancestors(v, mode);
    let best = null;
    for (const [a, x] of ao) {
      const y = av.get(a); if (!y) continue;
      const cand = { a, u: x.d, d: y.d, milk: x.milk || y.milk };
      const better = !best || cand.u + cand.d < best.u + best.d
        || (cand.u + cand.d === best.u + best.d && (best.milk && !cand.milk || (best.milk === cand.milk && this.male(cand.a) && !this.male(best.a))));
      if (better) best = cand;
    }
    if (!best) return null;
    const chain = (map, from) => { const nodes = []; let cur = best.a; while (cur !== from) { nodes.push(cur); cur = map.get(cur).prev; } return nodes; };
    const upNodes = chain(ao, o).reverse();          // nearest ancestor first, ending at the common ancestor
    const down = [];
    let cur = best.a; while (cur !== v) { cur = av.get(cur).prev; down.push(cur); }
    return { ...best, up: upNodes.map(n => this.g[n]), down: down.map(n => this.g[n]), downNodes: down };
  }
  bloodTitle(o, v, l) {
    const vm = this.male(v), { u, d, up, down } = l;
    const side = s => (s === 'm' ? 'أبيك' : 'أمك');
    let t = null;
    if (u === 0 && d === 0) return null;
    if (d === 0) t = u === 1 ? (vm ? 'أبوك' : 'أمك') : u === 2 ? `${vm ? 'جدك' : 'جدتك'} ${up[0] === 'm' ? 'لأبيك' : 'لأمك'}` : u === 3 ? `${vm ? 'جد' : 'جدة'} ${side(up[0])}` : null;
    else if (u === 0) t = d === 1 ? (vm ? 'ابنك' : 'ابنتك') : d === 2 ? (vm ? 'حفيدك' : 'حفيدتك') : null;
    else if (u === 1 && d === 1) {
      const base = vm ? 'أخوك' : 'أختك';
      if (l.milk) t = base;
      else {
        const po = this.parents(o), pv = this.parents(v), shared = po.filter(p => pv.includes(p));
        t = shared.length >= 2 ? base : `${base} ${this.male(shared[0]) ? 'لأبيك' : 'لأمك'}`;
      }
    }
    else if (u === 1 && d === 2) t = `${vm ? 'ابن' : 'بنت'} ${down[0] === 'm' ? 'أخيك' : 'أختك'}`;
    else if (u === 2 && d === 1) t = up[0] === 'm' ? (vm ? 'عمك' : 'عمتك') : (vm ? 'خالك' : 'خالتك');
    else if (u === 2 && d === 2) t = `${vm ? 'ابن' : 'بنت'} ${up[0] === 'm' ? (down[0] === 'm' ? 'عمك' : 'عمتك') : (down[0] === 'm' ? 'خالك' : 'خالتك')}`;
    else if (u === 3 && d === 1) t = `${up[1] === 'm' ? (vm ? 'عم' : 'عمة') : (vm ? 'خال' : 'خالة')} ${side(up[0])}`;
    if (!t) t = `قريبك من الدرجة ${u + d}`;
    return l.milk ? `${t} من الرضاعة` : t;
  }
  /** Every way v is related to o, most direct first. */
  relations(o, v) {
    const out = [];
    const ended = (isMale, e) => (e ? (isMale ? ' السابق' : ' السابقة') : '');
    const spouseWord = (s, e) => `${this.male(s) ? 'زوجك' : 'زوجتك'}${ended(this.male(s), e)}`;
    const genitive = t => t.replace(/^أخوك/, 'أخيك').replace(/^أبوك/, 'أبيك');
    const construct = t => ({ 'أبوك': 'والد', 'أمك': 'والدة', 'أخوك': 'أخو', 'أختك': 'أخت', 'ابنك': 'ابن', 'ابنتك': 'بنت' }[t] ?? t.replace(/أختك$/, 'أخت').replace(/تك$/, 'ة').replace(/ك$/, '')); // عمتك → عمة، ابن أختك → ابن أخت
    const vm = this.male(v);
    for (const m of this.marriages(o)) if (m.spouse === v) out.push({ type: 'spouse', title: spouseWord(v, m.ended), current: !m.ended });
    const b = this.link(o, v, MILK_NONE);
    if (b) out.push({ type: 'blood', title: this.bloodTitle(o, v, b), degree: b.u + b.d });
    const mk = this.link(o, v, MILK_CONFIRMED);
    if (mk && mk.milk && !b) out.push({ type: 'milk', title: this.bloodTitle(o, v, mk), degree: mk.u + mk.d });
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
    const viaRel = [];
    for (const m of this.marriages(v)) {
      const r = m.spouse; if (r === o) continue;
      const l = this.link(o, r, MILK_NONE); if (l && l.u + l.d > 0) viaRel.push({ deg: l.u + l.d, title: `${vm ? 'زوج' : 'زوجة'} ${genitive(this.bloodTitle(o, r, l))}${ended(vm, m.ended)}` });
    }
    for (const m of this.marriages(o)) {
      const l = this.link(m.spouse, v, MILK_NONE); if (l && l.u + l.d > 1) viaRel.push({ deg: l.u + l.d, title: `${construct(this.bloodTitle(m.spouse, v, l))} ${spouseWord(m.spouse, m.ended)}` });
    }
    viaRel.sort((x, y) => x.deg - y.deg).forEach(x => out.push({ type: 'in_law_2', title: x.title }));
    return out;
  }
  title(o, v) { return this.relations(o, v)[0]?.title ?? null; }
  degree(o, v) { const b = this.link(o, v, MILK_NONE); return b ? b.u + b.d : null; }
  close(o, v) {
    const b = this.link(o, v, MILK_NONE); if (b && b.u + b.d <= 4) return true;
    const mk = this.link(o, v, MILK_CONFIRMED); if (mk && mk.u + mk.d <= 4) return true;
    return this.relations(o, v).some(r => (r.type === 'spouse' || r.type === 'in_law') && r.current);
  }
  verified(o, v) {
    const ok = e => e.status === 'confirmed' && !(e.kind === 'S' && e.ended);
    const adj = new Map();
    for (const e of this.edges) if (ok(e)) { (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)).push(e.to); (adj.get(e.to) ?? adj.set(e.to, []).get(e.to)).push(e.from); }
    const seen = new Set([o]); const q = [o];
    while (q.length) { const x = q.shift(); if (x === v) return true; for (const y of adj.get(x) ?? []) if (!seen.has(y)) { seen.add(y); q.push(y); } }
    return false;
  }
  /** Approved mahram table (DATA-MODEL §3.4), from a woman's perspective. */
  mahram(w, v) {
    if (!this.male(v)) return 'woman';
    if (this.marriages(w).some(m => m.spouse === v && !m.ended)) return 'spouse';
    const lineage = mode => {
      const aw = this.ancestors(w, mode), av = this.ancestors(v, mode);
      for (const [a, x] of aw) {
        const y = av.get(a); if (!y) continue;
        const u = x.d, d = y.d;
        if ((u >= 1 && d === 0) || (u === 0 && d >= 1) || (u === 1 && d >= 1) || (u >= 2 && d === 1)) return true; // N1–N5 and milk equivalents (R1)
      }
      return false;
    };
    if (lineage(MILK_CONFIRMED)) return 'mahram';
    for (const m of this.marriages(w)) {                                              // M1, M2: the husband's ascendants and descendants, even after the marriage ended
      const ah = this.ancestors(m.spouse); const hv = ah.get(v);
      if (hv && hv.d >= 1) return 'mahram';
      const av = this.ancestors(v); const vh = av.get(m.spouse);
      if (vh && vh.d >= 1) return 'mahram';
    }
    const aw = this.ancestors(w);
    for (const m of this.marriages(v)) {
      const x = aw.get(m.spouse) ? null : this.ancestors(m.spouse).get(w);
      if (x && x.d >= 1) return 'mahram';                                            // M3: husband of a female descendant
    }
    for (const m of this.marriages(v)) {                                               // M4 with a shared child (D-078)
      const x = aw.get(m.spouse);
      if (x && x.d >= 1 && !aw.has(v) && this.children(v).some(c => this.parents(c).includes(m.spouse))) return 'mahram';
    }
    if (lineage(MILK_ANY)) return 'needs_confirmation';                              // R2: milk not yet confirmed by her
    // M4 without a shared child: consummation is never asked, so it stays needs_confirmation.
    for (const m of this.marriages(v)) { const x = aw.get(m.spouse); if (x && x.d >= 1 && !aw.has(v)) return 'needs_confirmation'; }
    return 'not_mahram';
  }
}

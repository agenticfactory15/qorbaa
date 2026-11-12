// Seeded synthetic family graph shaped like a real tribe branch (VALIDATION-PLAN "Synthetic data generator").
// Output: persons and relations in the DATA-MODEL shape (PARENT_OF, SPOUSE_OF, NURSED_BY; confirmed/unconfirmed/disputed).
// Every name is invented. Nothing here comes from real family data (D-057).

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const MALE = ['محمد', 'عبدالله', 'عبدالرحمن', 'خالد', 'سعد', 'ناصر', 'فهد', 'سليمان', 'إبراهيم', 'عبدالعزيز', 'حمد', 'تركي', 'فيصل', 'سلمان', 'ماجد', 'منصور', 'يوسف', 'أحمد', 'عثمان', 'صالح'];
const FEMALE = ['نورة', 'سارة', 'هيا', 'منيرة', 'لطيفة', 'موضي', 'الجوهرة', 'حصة', 'مها', 'ريم', 'العنود', 'دانة', 'شيخة', 'أمل', 'هند', 'فاطمة'];
const OTHER_FAMILIES = ['المثال', 'النموذج', 'التجربة', 'العيّنة', 'الافتراض'];

/**
 * @param {{ size: number, seed?: number, family?: string }} opts
 * @returns {{ persons: Array<object>, relations: Array<object>, stats: object }}
 */
export function generate({ size, seed = 1448, family = 'الاصطناعي' }) {
  const r = rng(seed);
  const pick = a => a[Math.floor(r() * a.length)];
  const persons = [], relations = [];
  let relId = 0;
  const addPerson = (gender, gen, birthYear, fam) => {
    const id = persons.length + 1;
    const alive = 2026 - birthYear < 95 && r() > 0.02;
    persons.push({ id, gender, given: pick(gender === 'm' ? MALE : FEMALE), family: fam, gen, birth_year: birthYear, life_status: alive ? 'alive' : 'deceased', registered: alive && r() < 0.35 });
    return id;
  };
  const rel = (type, from, to, status = 'confirmed') => { relations.push({ id: ++relId, type, from, to, status }); };
  const statusOf = () => { const x = r(); return x < 0.005 ? 'disputed' : x < 0.015 ? 'unconfirmed' : 'confirmed'; };

  // Generation 0: one founder couple. Each later generation: men of the family marry (inside or outside), couples have children.
  let year = 1790;
  const founder = addPerson('m', 0, year, family);
  let couples = [[founder, addPerson('f', 0, year + 3, pick(OTHER_FAMILIES))]];
  rel('SPOUSE_OF', couples[0][0], couples[0][1]);
  let gen = 0;
  const unmarriedWomen = [];
  while (persons.length < size) {
    gen++; year += 27;
    const nextMen = [];
    for (const [father, mother] of couples) {
      const kids = 2 + Math.floor(r() * 8); // 2–9
      for (let k = 0; k < kids && persons.length < size; k++) {
        const g = r() < 0.5 ? 'm' : 'f';
        const c = addPerson(g, gen, year + Math.floor(r() * 18), family);
        rel('PARENT_OF', father, c, statusOf());
        rel('PARENT_OF', mother, c, statusOf());
        if (g === 'm') nextMen.push(c); else unmarriedWomen.push(c);
      }
    }
    if (persons.length >= size) break;
    couples = [];
    // Each man: 85% marry; 25% of marriages are to a woman of the family (cousin marriage), else a new in-law. 4% take a second wife.
    for (const m of nextMen) {
      if (persons.length >= size) break;
      if (r() > 0.85) continue;
      const wives = r() < 0.04 ? 2 : 1;
      for (let w = 0; w < wives && persons.length < size; w++) {
        let wife;
        if (unmarriedWomen.length && r() < 0.25) wife = unmarriedWomen.splice(Math.floor(r() * unmarriedWomen.length), 1)[0];
        else wife = addPerson('f', gen, year + Math.floor(r() * 10), pick(OTHER_FAMILIES));
        rel('SPOUSE_OF', m, wife);
        couples.push([m, wife]);
      }
    }
    if (!couples.length) break;
  }
  // Milk kinship: 1.5% of children were nursed by a woman of the family one generation up (NURSED_BY child → milk mother).
  const women = persons.filter(p => p.gender === 'f' && p.gen > 0);
  for (const p of persons) if (p.gen > 1 && r() < 0.015 && women.length) {
    const mm = women[Math.floor(r() * women.length)];
    if (mm.id !== p.id && Math.abs(mm.gen - p.gen) === 1) rel('NURSED_BY', p.id, mm.id, r() < 0.7 ? 'confirmed' : 'unconfirmed');
  }
  const count = t => relations.filter(x => x.type === t).length;
  const stats = { persons: persons.length, generations: gen + 1, parentEdges: count('PARENT_OF'), spouseEdges: count('SPOUSE_OF'), milkEdges: count('NURSED_BY'),
    disputed: relations.filter(x => x.status === 'disputed').length, unconfirmed: relations.filter(x => x.status === 'unconfirmed').length };
  return { persons, relations, stats };
}

export function toCsv(rows, cols) {
  const esc = v => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return cols.join(',') + '\n' + rows.map(r => cols.map(c => esc(r[c])).join(',')).join('\n') + '\n';
}

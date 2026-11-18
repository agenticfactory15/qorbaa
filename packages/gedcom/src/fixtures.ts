// Synthetic GEDCOM fixtures for tests (D-057: invented names only). G-numbers follow GEDCOM-IMPORT.md §6.
export interface P { x: string; name: string; sur?: string; sex?: 'M' | 'F'; birt?: string; deat?: boolean | string; extra?: string[] }
export interface F { x: string; h?: string; w?: string; c: (string | { x: string; pedi: string })[]; div?: boolean }

export function ged(ps: P[], fs: F[], o: { vers?: string; char?: string } = {}): string {
  const L: string[] = ['0 HEAD', '1 SOUR TestApp', '1 GEDC', `2 VERS ${o.vers ?? '5.5.1'}`, '2 FORM LINEAGE-LINKED', `1 CHAR ${o.char ?? 'UTF-8'}`];
  for (const p of ps) {
    L.push(`0 ${p.x} INDI`, `1 NAME ${p.name} /${p.sur ?? 'الاصطناعي'}/`);
    if (p.sex) L.push(`1 SEX ${p.sex}`);
    if (p.birt) L.push('1 BIRT', `2 DATE ${p.birt}`);
    if (typeof p.deat === 'string') L.push('1 DEAT', `2 DATE ${p.deat}`); else if (p.deat) L.push('1 DEAT Y');
    for (const f of fs) { if (f.c.some(c => (typeof c === 'string' ? c : c.x) === p.x)) L.push(`1 FAMC ${f.x}`); if (f.h === p.x || f.w === p.x) L.push(`1 FAMS ${f.x}`); }
    L.push(...(p.extra ?? []));
  }
  for (const f of fs) {
    L.push(`0 ${f.x} FAM`);
    if (f.h) L.push(`1 HUSB ${f.h}`);
    if (f.w) L.push(`1 WIFE ${f.w}`);
    for (const c of f.c) { if (typeof c === 'string') L.push(`1 CHIL ${c}`); else L.push(`1 CHIL ${c.x}`, `2 PEDI ${c.pedi}`); }
    if (f.div) L.push('1 DIV Y');
  }
  L.push('0 TRLR');
  return L.join('\n');
}

/** G1: six generations, both parents on every family; wives from other families. */
export function g1(): { text: string; people: number } {
  const ps: P[] = []; const fs: F[] = [];
  let n = 0, fam = 0;
  const add = (name: string, sex: 'M' | 'F', sur = 'الاصطناعي', birt?: string) => { const x = `@I${++n}@`; ps.push({ x, name, sex, sur, birt }); return x; };
  let fathers = [add('إبراهيم', 'M', 'الاصطناعي', '1850')];
  const names = ['محمد', 'عبدالله', 'سعد', 'خالد', 'فهد', 'سلمان'];
  for (let g = 1; g < 6; g++) {
    const next: string[] = [];
    for (const f of fathers) {
      const w = add('هيا', 'F', 'المثالي', String(1850 + (g - 1) * 25 + 3));
      const kids = [add(names[g]!, 'M', 'الاصطناعي', String(1850 + g * 25)), add('نورة', 'F', 'الاصطناعي', String(1852 + g * 25))];
      fs.push({ x: `@F${++fam}@`, h: f, w, c: kids });
      next.push(kids[0]!);
    }
    fathers = next;
  }
  return { text: ged(ps, fs), people: n };
}

/** A large chain family for G14. */
export function big(nPeople: number): string {
  const L = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
  let fam = 0;
  for (let i = 1; i <= nPeople; i++) {
    L.push(`0 @I${i}@ INDI`, `1 NAME رجل${i % 50} /الاصطناعي/`, '1 SEX M', `1 BIRT`, `2 DATE ${1800 + Math.floor(Math.log2(i) * 25)}`);
  }
  for (let p = 1; 3 * p - 1 <= nPeople; p++) {
    L.push(`0 @F${++fam}@ FAM`, `1 HUSB @I${p}@`);
    for (const c of [3 * p - 1, 3 * p, 3 * p + 1]) if (c <= nPeople) L.push(`1 CHIL @I${c}@`);
  }
  L.push('0 TRLR');
  return L.join('\n');
}

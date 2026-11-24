// GEDCOM import, pure part (FR-093, D-077, D-079, docs/product/GEDCOM-IMPORT.md).
// decode → parse → analyse. Nothing here writes anywhere; the API stages and commits the result.
// Supported: 5.5.1, 5.5 and 7.0 core tags; UTF-8 (BOM or not), UTF-16 LE/BE with BOM, CHAR ANSI as Windows-1256 after the
// uploader confirms the Arabic sample. Refused: ANSEL and other versions. Contact details, notes and media are never read
// into the model, only counted (data minimisation, D-050).

import { normalizeName } from '@qurba/arabic';

export const MAX_BYTES = 50 * 1024 * 1024;
export const MAX_INDIVIDUALS = 100_000;
export const MAX_DUPLICATES = 500;

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1256';
export interface Decoded { text: string; encoding: Encoding; needsConfirmation: boolean }
export class GedcomRefused extends Error { constructor(readonly code: 'too_large' | 'ansel' | 'version' | 'not_gedcom' | 'too_many', message: string) { super(message); } }

/** Bytes → text. CHAR ANSI is read as Windows-1256 and must be confirmed by the uploader (G4). ANSEL is refused (G5). */
export function decode(bytes: Uint8Array): Decoded {
  if (bytes.length > MAX_BYTES) throw new GedcomRefused('too_large', 'الملف أكبر من ٥٠ ميغابايت.');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le', needsConfirmation: false };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be', needsConfirmation: false };
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
  const char = /\n\s*1\s+CHAR\s+(\S+)/i.exec(head.replace(/\r\n?/g, '\n'))?.[1]?.toUpperCase();
  if (char === 'ANSEL') throw new GedcomRefused('ansel', 'ترميز ANSEL غير مدعوم. احفظ الملف بترميز UTF-8 من برنامج الشجرة ثم أعد رفعه.');
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  if (char === 'ANSI' && !bom) return { text: new TextDecoder('windows-1256').decode(bytes), encoding: 'windows-1256', needsConfirmation: true };
  return { text: new TextDecoder('utf-8').decode(bom ? bytes.subarray(3) : bytes), encoding: 'utf-8', needsConfirmation: false };
}

export interface GNode { level: number; xref: string | null; tag: string; val: string; kids: GNode[]; line: number }

/** Lines → record tree. CONC and CONT are joined into their parent's value. */
export function parse(text: string): GNode[] {
  const roots: GNode[] = []; const stack: GNode[] = [];
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.trim();
    if (!raw) continue;
    const m = /^(\d{1,2})\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?:\s(.*))?$/.exec(raw);
    if (!m) continue;
    const level = Number(m[1]);
    const node: GNode = { level, xref: m[2] ?? null, tag: m[3]!.toUpperCase(), val: m[4] ?? '', kids: [], line: i + 1 };
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    const parent = stack[stack.length - 1];
    if (node.tag === 'CONC' && parent) { parent.val += node.val; continue; }
    if (node.tag === 'CONT' && parent) { parent.val += `\n${node.val}`; continue; }
    if (parent) parent.kids.push(node); else if (level === 0) roots.push(node);
    stack.push(node);
  }
  return roots;
}

const kid = (n: GNode, tag: string) => n.kids.find(k => k.tag === tag);
const kids = (n: GNode, tag: string) => n.kids.filter(k => k.tag === tag);

export type Precision = 'exact' | 'year' | 'approx' | 'range';
export interface GDate { calendar: 'greg' | 'hijri_umq'; year: number; precision: Precision }

/** GEDCOM date → date model (never invent exact dates, E-18). ABT/EST/CAL → approx; BEF/AFT/BET/FROM → range. */
export function parseDate(v: string | undefined): GDate | null {
  if (!v) return null;
  const s = v.replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).toUpperCase();
  const calendar = /@#DHIJRI@|HIJRI/.test(s) ? 'hijri_umq' : 'greg';
  const years = [...s.matchAll(/\b(\d{3,4})\b/g)].map(m => Number(m[1]));
  if (!years.length) return null;
  const year = years[0]!;
  const precision: Precision = /\b(BEF|AFT|BET|FROM|TO)\b/.test(s) ? 'range' : /\b(ABT|EST|CAL|INT)\b/.test(s) ? 'approx'
    : /\b\d{1,2}\s+[A-Z]{3}\s+\d{3,4}\b/.test(s) ? 'exact' : 'year';
  return { calendar, year, precision };
}

export interface Individual {
  xref: string;
  given: string;
  surname: string | null;
  nickname: string | null;
  sex: 'm' | 'f' | null;
  birth: GDate | null;
  death: GDate | null;
  deceased: boolean;
  sources: string[];
  famc: string[];
  fams: string[];
}
export interface Family { xref: string; husb: string | null; wife: string | null; children: { xref: string; pedi: string | null }[]; married: GDate | null; divorced: boolean }
export interface Issue { code: string; xref: string | null; detail?: string }
export interface Duplicate { a: string; b: string }
export interface Analysis {
  version: string | null;
  source: string | null;
  charset: string | null;
  individuals: Individual[];
  families: Family[];
  /** Parent links to write: confirmed nasab only (adoption and fostering never create a parent link). */
  parentLinks: { parent: string; child: string }[];
  spouseLinks: { husb: string; wife: string; divorced: boolean }[];
  issues: Issue[];
  notImported: Record<string, number>;
  duplicates: Duplicate[];
  counts: { individuals: number; families: number; men: number; women: number; unknownSex: number; alive: number; deceased: number; parentLinks: number; maternalLinks: number; spouseLinks: number; generations: number };
  blocking: boolean;
}

const NOT_IMPORTED = ['ADDR', 'PHON', 'EMAIL', 'WWW', 'NOTE', 'OBJE', 'RESI', 'OCCU', 'RELI', 'FAX', 'SUBM'];
const NON_NASAB = ['ADOPTED', 'FOSTER', 'SEALING'];

/** The whole check of GEDCOM-IMPORT.md §2–3 on parsed records. */
export function analyse(roots: GNode[], now = new Date()): Analysis {
  const head = roots.find(r => r.tag === 'HEAD');
  if (!head) throw new GedcomRefused('not_gedcom', 'هذا الملف ليس ملف GEDCOM.');
  const version = (head && kid(head, 'GEDC') && kid(kid(head, 'GEDC')!, 'VERS')?.val.trim()) || null;
  if (!version || !/^(5\.5(\.1)?|7\.0(\.\d+)?)$/.test(version)) throw new GedcomRefused('version', `إصدار GEDCOM ${version ?? 'غير معروف'} غير مدعوم. المدعوم: 5.5 و5.5.1 و7.0.`);
  const issues: Issue[] = [];
  const notImported: Record<string, number> = {};
  const count = (tag: string) => { notImported[tag] = (notImported[tag] ?? 0) + 1; };
  const seen = new Set<string>();
  const individuals = new Map<string, Individual>();
  const families = new Map<string, Family>();
  const indNode = new Map<string, GNode>();

  for (const r of roots) {
    if (r.tag === 'HEAD' || r.tag === 'TRLR') continue;
    if (r.xref && seen.has(r.xref)) { issues.push({ code: 'duplicate_xref', xref: r.xref }); continue; }
    if (r.xref) seen.add(r.xref);
    if (r.tag === 'INDI' && r.xref) {
      const nm = kid(r, 'NAME');
      const raw = nm?.val ?? '';
      const surname = ((kid(nm ?? r, 'SURN')?.val) ?? /\/([^/]*)\//.exec(raw)?.[1] ?? '').trim() || null;
      const givenFull = (nm && kid(nm, 'GIVN')?.val) ?? raw.replace(/\/[^/]*\//, '');
      const given = givenFull.trim().split(/\s+/)[0] ?? '';
      const sexV = kid(r, 'SEX')?.val.trim().toUpperCase();
      const sex = sexV === 'M' ? 'm' : sexV === 'F' ? 'f' : null;
      const birt = kid(r, 'BIRT'), deat = kid(r, 'DEAT'), buri = kid(r, 'BURI');
      const sources = [...kids(r, 'SOUR'), ...r.kids.flatMap(k => kids(k, 'SOUR'))].map(s => [s.val, kid(s, 'PAGE')?.val].filter(Boolean).join(' ')).filter(Boolean);
      const ind: Individual = {
        xref: r.xref, given, surname, nickname: (nm && kid(nm, 'NICK')?.val.trim()) || null, sex,
        birth: parseDate(birt && kid(birt, 'DATE')?.val), death: parseDate(deat && kid(deat, 'DATE')?.val),
        deceased: !!deat || !!buri, sources,
        famc: kids(r, 'FAMC').map(f => f.val.trim()), fams: kids(r, 'FAMS').map(f => f.val.trim()),
      };
      if (!given) issues.push({ code: 'no_name', xref: r.xref });
      if (ind.birth && ind.death && ind.birth.calendar === ind.death.calendar && ind.death.year < ind.birth.year) issues.push({ code: 'death_before_birth', xref: r.xref });
      if (ind.birth && ind.birth.calendar === 'greg' && ind.birth.year > now.getUTCFullYear()) issues.push({ code: 'future_date', xref: r.xref });
      if (ind.birth && ind.birth.calendar === 'greg' && ind.birth.year < 1700 && ind.birth.year > 1250) issues.push({ code: 'maybe_hijri', xref: r.xref, detail: String(ind.birth.year) });
      for (const k of r.kids) { if (NOT_IMPORTED.includes(k.tag)) count(k.tag); else if (k.tag.startsWith('_')) count('_custom'); }
      individuals.set(r.xref, ind);
      indNode.set(r.xref, r);
    } else if (r.tag === 'FAM' && r.xref) {
      const pedi = (c: GNode) => kid(c, 'PEDI')?.val.trim().toUpperCase() ?? kid(c, '_FREL')?.val.trim().toUpperCase() ?? null;
      families.set(r.xref, {
        xref: r.xref, husb: kid(r, 'HUSB')?.val.trim() ?? null, wife: kid(r, 'WIFE')?.val.trim() ?? null,
        children: kids(r, 'CHIL').map(c => ({ xref: c.val.trim(), pedi: pedi(c) })),
        married: parseDate(kid(r, 'MARR') && kid(kid(r, 'MARR')!, 'DATE')?.val), divorced: !!kid(r, 'DIV'),
      });
      for (const k of r.kids) { if (NOT_IMPORTED.includes(k.tag)) count(k.tag); else if (k.tag.startsWith('_')) count('_custom'); }
    } else if (['NOTE', 'OBJE', 'SUBM', 'REPO', 'SOUR', 'SNOTE'].includes(r.tag)) {
      if (r.tag !== 'SOUR' && r.tag !== 'REPO') count(r.tag === 'SNOTE' ? 'NOTE' : r.tag);
    } else issues.push({ code: 'unsupported_record', xref: r.xref, detail: r.tag });
  }
  if (individuals.size > MAX_INDIVIDUALS) throw new GedcomRefused('too_many', 'الملف فيه أكثر من ١٠٠٬٠٠٠ شخص. قسّمه حسب الفروع.');

  // D-106: a person without SEX who is the husband or the wife of a family takes that sex from the file itself (the
  // family record says it; nothing is guessed from the name). Only the rest are reported and skipped.
  for (const f of families.values()) {
    for (const [x, s] of [[f.husb, 'm'], [f.wife, 'f']] as const) {
      const ind = x ? individuals.get(x) : undefined;
      if (ind && !ind.sex) { ind.sex = s; issues.push({ code: 'sex_from_family', xref: ind.xref }); }
    }
  }
  for (const ind of individuals.values()) if (!ind.sex) issues.push({ code: 'no_sex', xref: ind.xref });

  // Pedigree on the individual's FAMC (5.5.1 puts PEDI there) also counts.
  const famcPedi = new Map<string, string>();
  for (const ind of individuals.values()) {
    const r = indNode.get(ind.xref)!;
    for (const f of kids(r, 'FAMC')) { const p = kid(f, 'PEDI')?.val.trim().toUpperCase(); if (p) famcPedi.set(`${f.val.trim()}|${ind.xref}`, p); }
  }

  const parentLinks: { parent: string; child: string }[] = [];
  const spouseLinks: { husb: string; wife: string; divorced: boolean }[] = [];
  const parentsOf = new Map<string, string[]>();
  for (const f of families.values()) {
    for (const p of [f.husb, f.wife]) if (p && !individuals.has(p)) issues.push({ code: 'broken_reference', xref: f.xref, detail: p });
    const h = f.husb && individuals.has(f.husb) ? f.husb : null, w = f.wife && individuals.has(f.wife) ? f.wife : null;
    if (h && w) spouseLinks.push({ husb: h, wife: w, divorced: f.divorced });
    if (h && individuals.get(h)!.sex === 'f') issues.push({ code: 'husband_is_female', xref: f.xref, detail: h });
    for (const c of f.children) {
      if (!individuals.has(c.xref)) { issues.push({ code: 'broken_reference', xref: f.xref, detail: c.xref }); continue; }
      const pedi = c.pedi ?? famcPedi.get(`${f.xref}|${c.xref}`) ?? null;
      if (pedi && NON_NASAB.includes(pedi)) { issues.push({ code: 'not_nasab', xref: c.xref, detail: pedi.toLowerCase() }); continue; }
      for (const p of [h, w]) if (p) {
        const list = parentsOf.get(c.xref) ?? []; list.push(p); parentsOf.set(c.xref, list);
        parentLinks.push({ parent: p, child: c.xref });
      }
    }
  }
  for (const ind of individuals.values()) for (const fx of ind.famc) if (!families.has(fx)) issues.push({ code: 'broken_reference', xref: ind.xref, detail: fx });
  // More than two parents, or two fathers / two mothers.
  for (const [child, ps] of parentsOf) {
    const uniq = [...new Set(ps)];
    const men = uniq.filter(p => individuals.get(p)!.sex === 'm').length, women = uniq.filter(p => individuals.get(p)!.sex === 'f').length;
    if (uniq.length > 2 || men > 1 || women > 1) issues.push({ code: 'too_many_parents', xref: child });
  }
  // Parent younger than 12 at the child's birth.
  for (const l of parentLinks) {
    const pb = individuals.get(l.parent)!.birth, cb = individuals.get(l.child)!.birth;
    if (pb && cb && pb.calendar === cb.calendar && cb.year - pb.year < 12) issues.push({ code: 'parent_too_young', xref: l.child, detail: l.parent });
  }
  // Cycles: a person who is his own ancestor. They block the commit.
  const color = new Map<string, number>(); const cyc = new Set<string>();
  const visit = (x: string, path: string[]) => {
    color.set(x, 1);
    for (const p of [...new Set(parentsOf.get(x) ?? [])]) {
      if (color.get(p) === 1) { path.slice(path.indexOf(p)).forEach(y => cyc.add(y)); cyc.add(x); }
      else if (!color.get(p)) visit(p, [...path, p]);
    }
    color.set(x, 2);
  };
  for (const x of individuals.keys()) if (!color.get(x)) visit(x, [x]);
  for (const x of cyc) issues.push({ code: 'cycle', xref: x });

  // Generations: longest chain of parents.
  const depth = new Map<string, number>();
  const gen = (x: string, guard = 0): number => {
    if (depth.has(x)) return depth.get(x)!;
    if (cyc.has(x) || guard > 200) return 1;
    const ps = parentsOf.get(x) ?? [];
    const d = 1 + (ps.length ? Math.max(...ps.map(p => gen(p, guard + 1))) : 0);
    depth.set(x, d); return d;
  };
  let generations = 0; for (const x of individuals.keys()) generations = Math.max(generations, gen(x));

  // Possible duplicates inside the file (§3.3, owner's rule D-097): the SAME FULL LINEAGE as recorded — the same name,
  // father's name, grandfather's name and so on up to the top of each line, lines of the same length — and the same
  // sex, with birth years within 5 years when both are known. Two people whose lines differ anywhere, or where one
  // line goes further up than the other, are different people. Capped so common names cannot flood the preview.
  const father = (x: string) => (parentsOf.get(x) ?? []).find(p => individuals.get(p)!.sex === 'm');
  const nm = (x: string | undefined) => (x ? normalizeName(individuals.get(x)!.given) : '');
  const lineKey = (x: string) => { const o: string[] = []; for (let cur: string | undefined = x, n = 0; cur && n < 200; cur = father(cur), n++) o.push(nm(cur)); return o.join('|'); };
  const groups = new Map<string, string[]>();
  for (const x of individuals.keys()) {
    const f = father(x); if (!f || !individuals.get(x)!.given) continue;
    const k = `${individuals.get(x)!.sex ?? ''}|${lineKey(x)}`;
    const g = groups.get(k); if (g) g.push(x); else groups.set(k, [x]);
  }
  const duplicates: Duplicate[] = [];
  let truncated = false;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (let i = 0; i < g.length && !truncated; i++) for (let j = i + 1; j < g.length; j++) {
      const a = individuals.get(g[i]!)!, b = individuals.get(g[j]!)!;
      if (a.birth && b.birth && Math.abs(a.birth.year - b.birth.year) > 5) continue;
      if (duplicates.length >= MAX_DUPLICATES) { truncated = true; break; }
      duplicates.push({ a: g[i]!, b: g[j]! });
    }
  }
  if (truncated) issues.push({ code: 'many_duplicates', xref: null, detail: String(MAX_DUPLICATES) });

  const inds = [...individuals.values()];
  const maternal = parentLinks.filter(l => individuals.get(l.parent)!.sex === 'f').length;
  return {
    version, source: kid(head, 'SOUR')?.val.trim() ?? null, charset: kid(head, 'CHAR')?.val.trim() ?? null,
    individuals: inds, families: [...families.values()], parentLinks, spouseLinks, issues, notImported, duplicates,
    counts: {
      individuals: inds.length, families: families.size, men: inds.filter(i => i.sex === 'm').length, women: inds.filter(i => i.sex === 'f').length,
      unknownSex: inds.filter(i => !i.sex).length, alive: inds.filter(i => !i.deceased).length, deceased: inds.filter(i => i.deceased).length,
      parentLinks: parentLinks.length, maternalLinks: maternal, spouseLinks: spouseLinks.length, generations,
    },
    blocking: cyc.size > 0,
  };
}

/** Everything in one call: bytes → analysis plus the decoding facts. */
export function readGedcom(bytes: Uint8Array, now = new Date()): Analysis & { encoding: Encoding; needsConfirmation: boolean; sample: string[] } {
  const d = decode(bytes);
  const a = analyse(parse(d.text), now);
  return { ...a, encoding: d.encoding, needsConfirmation: d.needsConfirmation, sample: a.individuals.slice(0, 5).map(i => [i.given, i.surname].filter(Boolean).join(' ')) };
}

/** Arabic wording for the problem codes (UX-SPEC §5). */
export const ISSUE_TEXT: Record<string, string> = {
  duplicate_xref: 'معرّف مكرر في الملف',
  no_name: 'شخص بلا اسم',
  no_sex: 'لم يُحدَّد هل هو ذكر أم أنثى: لن يُستورد',
  sex_from_family: 'لم يُحدَّد جنسه، فأُخذ من دوره في الأسرة (زوج أو زوجة)',
  death_before_birth: 'تاريخ الوفاة قبل الميلاد',
  future_date: 'تاريخ ميلاد في المستقبل',
  maybe_hijri: 'سنة قديمة جدًا بالميلادي: قد تكون هجرية',
  broken_reference: 'إشارة إلى سجل غير موجود',
  husband_is_female: 'الزوج في الأسرة مسجّل أنثى',
  not_nasab: 'تبنٍّ أو كفالة: لا يُنشئ نسبًا، ولم يُستورد كرابط أبوة',
  too_many_parents: 'أكثر من أب أو أكثر من أم',
  parent_too_young: 'أحد الوالدين أصغر من ١٢ سنة عند ميلاد الابن',
  cycle: 'حلقة في النسب: شخص يظهر جدًّا لنفسه (يمنع الاستيراد حتى يُصحَّح)',
  unsupported_record: 'سجل غير مدعوم',
  many_duplicates: 'تشابهات كثيرة في الأسماء: يظهر أول ٥٠٠ منها فقط',
};

/** A person to write (export). Years only, Hijri or Gregorian, as the app keeps them. */
export interface OutPerson { id: string; given: string; surname: string | null; sex: 'm' | 'f'; birth: { calendar: 'greg' | 'hijri_umq'; year: number } | null; death: { calendar: 'greg' | 'hijri_umq'; year: number } | null; deceased: boolean }
export interface OutModel { people: OutPerson[]; parentLinks: { parent: string; child: string }[]; spouseLinks: { husb: string; wife: string; divorced: boolean }[]; note: string[]; source?: string; now?: Date }

/**
 * Export (D-077 deferred it; the owner asked for it in 2026-11): GEDCOM 5.5.1, UTF-8, LINEAGE-LINKED. One FAM for each father
 * and mother together and one for each couple without children, as the Excel import makes them, so a file written here
 * reads back through {@link readGedcom} to the same people and links. Hijri years use the same «@#DHIJRI@» escape the
 * import reads. Only what is given is written: the caller decides what the viewer may see.
 */
export function writeGedcom(m: OutModel): string {
  const clean = (s: string) => s.replace(/[\r\n@/]/g, ' ').replace(/\s+/g, ' ').trim();
  const x = new Map(m.people.map((p, i) => [p.id, `@I${i + 1}@`]));
  const sex = new Map(m.people.map(p => [p.id, p.sex]));
  const fams = new Map<string, { h: string | null; w: string | null; c: string[]; div: boolean }>();
  const famOf = (h: string | null, w: string | null) => { const k = `${h ?? ''}|${w ?? ''}`; let f = fams.get(k); if (!f) fams.set(k, f = { h, w, c: [], div: false }); return f; };
  const parents = new Map<string, { f: string | null; m: string | null }>();
  for (const l of m.parentLinks) {
    if (!x.has(l.parent) || !x.has(l.child)) continue;
    const e = parents.get(l.child) ?? { f: null, m: null };
    if (sex.get(l.parent) === 'm') e.f ??= l.parent; else e.m ??= l.parent;
    parents.set(l.child, e);
  }
  for (const [child, e] of parents) famOf(e.f, e.m).c.push(child);
  for (const s of m.spouseLinks) if (x.has(s.husb) && x.has(s.wife)) { const f = famOf(s.husb, s.wife); f.div = f.div || s.divorced; }
  const famX = new Map([...fams.keys()].map((k, i) => [k, `@F${i + 1}@`]));
  const date = (d: { calendar: string; year: number }) => (d.calendar === 'hijri_umq' ? `@#DHIJRI@ ${d.year}` : String(d.year));
  const now = m.now ?? new Date();
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const L: string[] = ['0 HEAD', `1 SOUR ${m.source ?? 'QURBA'}`, '2 NAME Qurba', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8',
    `1 DATE ${now.getUTCDate()} ${MON[now.getUTCMonth()]} ${now.getUTCFullYear()}`];
  m.note.forEach((n, i) => L.push(`${i ? '2 CONT' : '1 NOTE'} ${clean(n)}`));
  const famc = new Map<string, string[]>(), famsOf = new Map<string, string[]>();
  const push = (mp: Map<string, string[]>, k: string, v: string) => { const a = mp.get(k); if (a) a.push(v); else mp.set(k, [v]); };
  for (const [k, f] of fams) {
    for (const c of f.c) push(famc, c, famX.get(k)!);
    for (const s of [f.h, f.w]) if (s) push(famsOf, s, famX.get(k)!);
  }
  for (const p of m.people) {
    L.push(`0 ${x.get(p.id)} INDI`, `1 NAME ${clean(p.given) || '؟'} /${clean(p.surname ?? '')}/`, `1 SEX ${p.sex === 'm' ? 'M' : 'F'}`);
    if (p.birth) L.push('1 BIRT', `2 DATE ${date(p.birth)}`);
    if (p.deceased || p.death) L.push(p.death ? '1 DEAT' : '1 DEAT Y', ...(p.death ? [`2 DATE ${date(p.death)}`] : []));
    for (const f of famc.get(p.id) ?? []) L.push(`1 FAMC ${f}`);
    for (const f of famsOf.get(p.id) ?? []) L.push(`1 FAMS ${f}`);
  }
  for (const [k, f] of fams) {
    L.push(`0 ${famX.get(k)} FAM`);
    if (f.h) L.push(`1 HUSB ${x.get(f.h)}`);
    if (f.w) L.push(`1 WIFE ${x.get(f.w)}`);
    for (const c of f.c) L.push(`1 CHIL ${x.get(c)}`);
    if (f.div) L.push('1 DIV Y');
  }
  L.push('0 TRLR');
  return L.join('\n');
}

/** Synthetic test fixtures (invented names, D-057). */
export { ged, g1, big } from './fixtures';

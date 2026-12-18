import { familyKey, normalizeName, splitLineageName } from '@qurba/arabic';
import type { Analysis } from '@qurba/gedcom';

// The parts of an import's preview shared by a member's import and the platform admin's import of a new family
// (owner's notes of 2026-11-24): searching the file, the people who married into the family, the family each new
// person joins, and «هو نفسه» between two people of the same file. Pure: nothing here touches the database.

/** A person in the file, for choosing the anchor or checking where someone went. */
export interface FilePerson {
  xref: string; nasab: string; sex: 'm' | 'f' | null; birthYear: number | null; deceased: boolean; sameName: number; line: string[]; mother: string | null;
  /** After the commit (D-106): added to the tree, linked to someone already there, waiting for the link's confirmation,
   *  added apart (not connected to the anchor in the file), or left out (no sex). */
  status?: 'added' | 'linked' | 'pending' | 'apart' | 'skipped' | 'excluded';
}

const fathers = (s: Analysis) => {
  const byX = new Map(s.individuals.map(i => [i.xref, i]));
  const fatherOf = new Map<string, string>();
  for (const l of s.parentLinks) if (byX.get(l.parent)?.sex === 'm') fatherOf.set(l.child, l.parent);
  return { byX, fatherOf };
};

/** A person's lineage in the file, up to eight names, with the family name: «عبدالعزيز بن صالح بن دخيل الدخيل». */
export function nasabOf(s: Analysis): (x: string) => string {
  const { byX, fatherOf } = fathers(s);
  return (x: string) => {
    const c: string[] = [];
    for (let cur: string | undefined = x; cur && byX.get(cur) && c.length < 8; cur = fatherOf.get(cur)) c.push(byX.get(cur)!.given || '؟');
    const i = byX.get(x);
    return (c[0] ?? x) + (c.length > 1 ? (i?.sex === 'f' ? ' بنت ' : ' بن ') + c.slice(1).join(' بن ') : '') + (i?.surname ? ` ${i.surname}` : '');
  };
}

/** D07/F1-05: what tells a row of the file apart, by names first (the xref is a separate, secondary field). */
export interface RowFields { name: string; father: string | null; grandfather: string | null; family: string | null; birthYear: number | null; deathYear: number | null }
/** The names and years of each person of the file, as the review rows and the plan's lists show them. */
export function rowFieldsOf(s: Analysis): (x: string) => RowFields | null {
  const { byX, fatherOf } = fathers(s);
  const given = (x: string | undefined) => (x && byX.get(x) ? byX.get(x)!.given || null : null);
  return (x: string) => {
    const i = byX.get(x);
    if (!i) return null;
    const f = fatherOf.get(x);
    return { name: i.given, father: given(f), grandfather: given(f ? fatherOf.get(f) : undefined), family: i.surname, birthYear: i.birth?.year ?? null, deathYear: i.death?.year ?? null };
  };
}

/**
 * «من أنت في هذا الملف؟» and «ابحث عن شخص في الملف»: the WHOLE file searched by names in order (D-094). Each person comes
 * with his lineage up to the fifth father and how many others in the file share his three-part name.
 */
/**
 * D-094 and D07: the names typed, matched in order against a person's line (his name, his father's, his grandfather's…),
 * the last word as a prefix. Shared by the file search and the paged review rows. No words: everyone matches.
 */
export function fileMatcher(s: Analysis, q: unknown): (x: string) => boolean {
  const { byX, fatherOf } = fathers(s);
  // Owner, 2026-12-17: «بن»، «بنت»، «ابن» are optional; the whole text is normalised first so «عبد الله» stays one word.
  const words = splitLineageName(typeof q === 'string' ? q : '');
  if (!words.length) return () => true;
  return (x: string) => {
    const names: string[] = [];
    for (let cur: string | undefined = x, n = 0; cur && byX.get(cur) && names.length < words.length && n < 6; cur = fatherOf.get(cur), n++) {
      const given = splitLineageName(byX.get(cur)!.given ?? '');
      names.push(...(given.length ? given : ['؟']));
    }
    return words.length <= names.length && words.every((w, j) => j === words.length - 1 ? names[j]!.startsWith(w) : names[j] === w);
  };
}

/** `max` keeps the anchor picker a short type-ahead list; the full, paged search is the review rows (D07). */
export function searchFile(s: Analysis, q: unknown, max = 40): FilePerson[] {
  const { byX, fatherOf } = fathers(s);
  const motherOf = new Map<string, string>();
  for (const l of s.parentLinks) if (byX.get(l.parent)?.sex === 'f') motherOf.set(l.child, l.parent);
  const line = (x: string) => { const o: string[] = []; for (let cur = fatherOf.get(x); cur && o.length < 30; cur = fatherOf.get(cur)) o.push(cur); return o; };
  const chain = (x: string) => {
    const out: string[] = [];
    for (let cur: string | undefined = x, n = 0; cur && byX.get(cur) && n < 6; cur = fatherOf.get(cur), n++) out.push(byX.get(cur)!.given ?? '؟');
    return out;
  };
  const key3 = (x: string) => chain(x).slice(0, 3).map(n => normalizeName(n)).join('|');
  const count3 = new Map<string, number>();
  for (const i of s.individuals) if (i.given) { const k = key3(i.xref); count3.set(k, (count3.get(k) ?? 0) + 1); }
  const match = fileMatcher(s, q);
  const out: FilePerson[] = [];
  for (const i of s.individuals) {
    if (!i.given) continue;
    // D-094: names by position (his name, his father's, his grandfather's, then the 4th, 5th…), as typed in order.
    if (!match(i.xref)) continue;
    const c = chain(i.xref);
    const bin = i.sex === 'f' ? ' بنت ' : ' بن ';
    out.push({ xref: i.xref, nasab: c[0] + (c.length > 1 ? bin + c.slice(1).join(' بن ') : '') + (i.surname ? ` ${i.surname}` : ''),
      sex: i.sex, birthYear: i.birth?.year ?? null, deceased: !!i.deceased, sameName: (count3.get(key3(i.xref)) ?? 1) - 1, line: line(i.xref), mother: motherOf.get(i.xref) ?? null });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Owner's note of 2026-11-24: wives and husbands who married into the family were saved in it. A person married in when
 * the file records no father for him or her, he or she is someone's husband or wife, and (for a man) his wife was born
 * in the file's family (has a father there). The family's own founder, married to a woman without a father in the file,
 * is not «married in».
 */
export function marriedIn(s: Analysis): Set<string> {
  const { byX, fatherOf } = fathers(s);
  const spouses = new Map<string, string[]>();
  for (const l of s.spouseLinks) { spouses.set(l.husb, [...(spouses.get(l.husb) ?? []), l.wife]); spouses.set(l.wife, [...(spouses.get(l.wife) ?? []), l.husb]); }
  const out = new Set<string>();
  for (const [x, sp] of spouses) {
    if (fatherOf.has(x) || !byX.has(x)) continue;
    if (byX.get(x)!.sex === 'f' || sp.some(w => fatherOf.has(w))) out.add(x);
  }
  return out;
}

/** The family (kin_group) a written person joins: an existing group by id, a group by name, or none. */
export type FamilyOf = { id: string } | { name: string } | null;
/** The member's choice for one person: in the family of the import, or in no family for now (he links it later, D-171). */
export type FamilyChoice = 'family' | 'none';

/**
 * The family each person of the file joins.
 *  - A member's import (`mode` member; `group` is his own family): his own surname, or else the nearest father's up his
 *    line (as before).
 *  - The platform admin's import into a new family (`mode` family, D-159): the whole file joins that family, as before, except
 *    those who married in and their children by them, and (when the file names the family) other surnames' lines.
 *  - Either way, by default (`spousesOwn`), someone who married in joins no family by marriage: a wife keeps her own
 *    surname as her family name and joins a family group only when it is the import's family; otherwise she is linked
 *    to her own family later from her editor (D-171). With `spousesOwn` false, he or she joins the
 *    spouse's family. `choices` (the member's per-person answers) win over both.
 */
export function familiesOf(s: Analysis, o: { mode?: 'member' | 'family'; group?: { id: string; name: string } | null; spousesOwn?: boolean; choices?: Map<string, FamilyChoice>; anchor?: string | null } = {}): Map<string, FamilyOf> {
  const { byX, fatherOf } = fathers(s);
  const married = marriedIn(s);
  const spousesOwn = o.spousesOwn ?? true;
  const lineSur = (x: string) => { for (let cur: string | undefined = x, n = 0; cur && n < 60; cur = fatherOf.get(cur), n++) { const sur = byX.get(cur)?.surname; if (sur) return sur; } return null; };
  const top = (x: string) => { let cur = x; for (let n = 0; n < 200 && fatherOf.has(cur); n++) cur = fatherOf.get(cur)!; return cur; };
  const g = o.group ?? null;
  const isGroup = (name: string | null) => !!g && !!name && familyKey(name) === familyKey(g.name);
  const fileNamesGroup = !!g && s.individuals.some(i => isGroup(i.surname));
  const lineHasGroup = (x: string) => { for (let cur: string | undefined = x, n = 0; cur && n < 200; cur = fatherOf.get(cur), n++) if (isGroup(byX.get(cur)?.surname ?? null)) return true; return false; };
  const byName = (name: string | null): FamilyOf => (!name ? null : isGroup(name) ? { id: g!.id } : { name });
  const out = new Map<string, FamilyOf>();
  // D-193: an import puts in the importer's family the people of his lineage. The anchor is the importer himself, so
  // everyone on his father line (his ancestors, uncles, cousins, brothers, children by sons and daughters) is of his
  // family whatever surname the file gives them, or none (owner's report: the family page counted two names after he
  // imported his whole line, because the file's names carried no surname).
  const lineOf = o.anchor && byX.has(o.anchor) && !married.has(o.anchor) ? top(o.anchor) : null;
  const base = (x: string): FamilyOf => {
    if (o.mode !== 'family' && g && lineOf && top(x) === lineOf) return { id: g.id };
    if (o.mode !== 'family' || !g) return byName(lineSur(x));
    // The admin's new family: a line that starts with someone who married in belongs to his own family.
    if (married.has(top(x))) return byName(lineSur(x));
    if (fileNamesGroup && !lineHasGroup(x) && lineSur(x)) return byName(lineSur(x));
    return { id: g.id };
  };
  for (const i of s.individuals) if (!married.has(i.xref)) out.set(i.xref, base(i.xref));
  // Someone who married in: only her own surname counts, never her husband's line. She is of the family when it is the
  // family's name or the surname its own people carry in the file (a cousin); otherwise she joins no family group and
  // her family is linked later from her editor (D-171).
  const ownSurnames = new Set(s.individuals.filter(i => !married.has(i.xref) && i.surname && g && (out.get(i.xref) as { id?: string } | null)?.id === g.id).map(i => familyKey(i.surname!)));
  for (const x of married) if (byX.has(x)) {
    const sur = byX.get(x)!.surname;
    out.set(x, g && sur && (isGroup(sur) || ownSurnames.has(familyKey(sur))) ? { id: g.id } : null);
  }
  if (!spousesOwn) {
    for (const l of s.spouseLinks) {
      if (l.divorced) continue;
      for (const [x, other] of [[l.husb, l.wife], [l.wife, l.husb]] as const) if (married.has(x) && !married.has(other) && byX.has(other)) out.set(x, out.get(other) ?? null);
    }
  }
  for (const [x, c] of o.choices ?? []) {
    if (!out.has(x)) continue;
    if (c === 'none') out.set(x, null);
    else if (c === 'family' && g) out.set(x, { id: g.id });
  }
  return out;
}

/** The member's per-person family answers, checked: known people only, two values only. */
export function familyChoices(v: unknown, known: Set<string>): Map<string, FamilyChoice> {
  const out = new Map<string, FamilyChoice>();
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [x, c] of Object.entries(v as Record<string, unknown>)) if (known.has(x) && (c === 'family' || c === 'none')) out.set(x, c);
  return out;
}

/** A family as shown in the preview: the import's family, another family by name, or none. */
export function familyLabel(f: FamilyOf | undefined, group: { id: string; name: string } | null): string | null {
  if (!f) return null;
  if ('id' in f) return group && f.id === group.id ? group.name : null;
  return f.name;
}

/**
 * «هو نفسه» inside one file (owner's note of 2026-11-24 for the admin's import): two people the file lists twice, with
 * the same full lineage (D-097), become one before anything is written. Only pairs the file check suggested are
 * accepted; the second person's links move to the first, and the same link is kept once. Never automatic (D-042).
 */
export function mergeSame<T extends Analysis>(s: T, pairs: unknown): { s: T; merged: [string, string][] } {
  const allowed = new Set(s.duplicates.map(d => `${d.a}|${d.b}`));
  const into = new Map<string, string>();
  const root = (x: string): string => { let cur = x; for (let n = 0; n < 1000 && into.has(cur); n++) cur = into.get(cur)!; return cur; };
  const merged: [string, string][] = [];
  for (const p of Array.isArray(pairs) ? pairs : []) { // only pairs the file check suggested act (at most MAX_DUPLICATES)
    const a = (p as { a?: unknown })?.a, b = (p as { b?: unknown })?.b;
    if (typeof a !== 'string' || typeof b !== 'string' || !(allowed.has(`${a}|${b}`) || allowed.has(`${b}|${a}`))) continue;
    const ra = root(a), rb = root(b);
    if (ra === rb) continue;
    into.set(rb, ra); merged.push([ra, rb]);
  }
  if (!merged.length) return { s, merged };
  const m = (x: string) => root(x);
  const seenP = new Set<string>(), seenS = new Set<string>();
  const parentLinks = s.parentLinks.map(l => ({ parent: m(l.parent), child: m(l.child) })).filter(l => { const k = `${l.parent}>${l.child}`; if (seenP.has(k) || l.parent === l.child) return false; seenP.add(k); return true; });
  const spouseLinks = s.spouseLinks.map(l => ({ ...l, husb: m(l.husb), wife: m(l.wife) })).filter(l => { const k = `${l.husb}=${l.wife}|${l.divorced}`; if (seenS.has(k)) return false; seenS.add(k); return true; });
  const gone = new Set(into.keys());
  return { s: { ...s, individuals: s.individuals.filter(i => !gone.has(i.xref)), parentLinks, spouseLinks, duplicates: s.duplicates.filter(d => !gone.has(d.a) && !gone.has(d.b)) }, merged };
}

/**
 * D-152: everyone in the file connected (parents, children, lasting marriages) to one of `seeds`. For the admin's new
 * family, the seeds are the file's largest tree, and the rest are its smaller trees («غير متصلين»).
 */
export function connectedTo(s: Analysis, seeds: Iterable<string>): Set<string> {
  const written = new Set(s.individuals.filter(i => i.sex && i.given).map(i => i.xref));
  const adj = new Map<string, string[]>();
  const join = (a: string, z: string) => { adj.set(a, [...(adj.get(a) ?? []), z]); adj.set(z, [...(adj.get(z) ?? []), a]); };
  for (const l of s.parentLinks) if (written.has(l.parent) && written.has(l.child)) join(l.parent, l.child);
  for (const l of s.spouseLinks) if (!l.divorced && written.has(l.husb) && written.has(l.wife)) join(l.husb, l.wife);
  const near = new Set([...seeds].filter(x => written.has(x)));
  const q = [...near];
  while (q.length) for (const n of adj.get(q.pop()!) ?? []) if (!near.has(n)) { near.add(n); q.push(n); }
  return near;
}

/** The file's largest tree (by people), as the admin's import's main tree. */
export function mainTree(s: Analysis): Set<string> {
  const seen = new Set<string>();
  let best = new Set<string>();
  for (const i of s.individuals) {
    if (seen.has(i.xref) || !i.sex || !i.given) continue;
    const t = connectedTo(s, [i.xref]);
    for (const x of t) seen.add(x);
    if (t.size > best.size) best = t;
  }
  return best;
}

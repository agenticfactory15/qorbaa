import { readGedcom } from '@qurba/gedcom';
import { crc32, inflateRawSync } from 'node:zlib';

/**
 * #82 (D-144): a family tree kept in Excel (.xlsx) or a CSV saved from it. Each row is a person with a stable id; the
 * father, mother and spouses are given by their ids. The table is checked here and, when it is sound, written as a
 * GEDCOM text so that it goes through the same import as a .ged file: the same preview, the same choice of «who you are
 * in the file», the same batch, the same undo. Nothing here touches the database.
 */

export const COLUMNS = ['المعرف', 'الاسم', 'اسم العائلة', 'الجنس', 'معرف الأب', 'معرف الأم', 'معرفات الأزواج', 'سنة الميلاد', 'متوفى', 'سنة الوفاة'] as const;
type Col = 'id' | 'given' | 'surname' | 'sex' | 'father' | 'mother' | 'spouses' | 'birth' | 'dead' | 'death';
const KEYS: Col[] = ['id', 'given', 'surname', 'sex', 'father', 'mother', 'spouses', 'birth', 'dead', 'death'];
/** Other headings people write for the same column. */
const ALIASES: Record<string, Col> = {
  'المعرف': 'id', 'المعرّف': 'id', 'رقم': 'id', 'الرقم': 'id', 'id': 'id',
  'الاسم': 'given', 'الاسم الأول': 'given', 'name': 'given', 'given': 'given',
  'اسم العائلة': 'surname', 'العائلة': 'surname', 'اللقب': 'surname', 'surname': 'surname',
  'الجنس': 'sex', 'sex': 'sex', 'gender': 'sex',
  'معرف الأب': 'father', 'معرّف الأب': 'father', 'الأب': 'father', 'father': 'father', 'father_id': 'father',
  'معرف الأم': 'mother', 'معرّف الأم': 'mother', 'الأم': 'mother', 'mother': 'mother', 'mother_id': 'mother',
  'معرفات الأزواج': 'spouses', 'معرّفات الأزواج': 'spouses', 'الأزواج': 'spouses', 'الزوج': 'spouses', 'الزوجة': 'spouses', 'الزوجات': 'spouses', 'معرف الزوج': 'spouses', 'spouses': 'spouses', 'spouse_ids': 'spouses',
  'سنة الميلاد': 'birth', 'الميلاد': 'birth', 'birth': 'birth', 'birth_year': 'birth',
  'متوفى': 'dead', 'متوفي': 'dead', 'الحالة': 'dead', 'deceased': 'dead',
  'سنة الوفاة': 'death', 'الوفاة': 'death', 'death': 'death', 'death_year': 'death',
};

export interface TableProblem { row: number; column: string | null; message: string }
export class TableRefused extends Error {
  constructor(readonly code: 'table_unreadable' | 'table_columns' | 'table_empty' | 'table_invalid' | 'table_too_big', message: string, readonly problems: TableProblem[] = []) { super(message); }
}
export const MAX_ROWS = 50_000;

/** Is this upload a table (xlsx, or CSV with our headings) rather than a .ged file? */
export function isTable(bytes: Uint8Array, fileName: string | null): boolean {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return true; // a zip: .xlsx
  if (/\.(csv|tsv|txt)$/i.test(fileName ?? '')) return !/^\s*0\s+HEAD/.test(text(bytes.subarray(0, 200)));
  const head = text(bytes.subarray(0, 400));
  return !/^\s*0\s+HEAD/.test(head) && head.split(/\r?\n/)[0]!.includes('المعرف');
}

const text = (b: Uint8Array) => new TextDecoder('utf-8').decode(b).replace(/^﻿/, '');

// ---- Reading -------------------------------------------------------------------------------------------------------

/** The first sheet's rows, as strings. */
export function readRows(bytes: Uint8Array): string[][] {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  return readCsv(text(bytes));
}

export function readCsv(s: string): string[][] {
  const first = s.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t', '،'].map(c => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === '') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** A zip's files (stored or deflated), from its central directory. */
function unzip(b: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 66_000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new TableRefused('table_unreadable', 'تعذّرت قراءة ملف Excel. احفظه من جديد بصيغة ‎.xlsx‎ أو ‎.csv‎ ثم ارفعه.');
  const n = v.getUint16(eocd + 10, true); let p = v.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), el = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true);
    const data = b.subarray(start, start + size);
    if (/^(xl\/(sharedStrings|workbook)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/worksheets\/[^/]+\.xml)$/.test(name)) {
      out.set(name, method === 0 ? data : method === 8 ? new Uint8Array(inflateRawSync(data, { maxOutputLength: 200 * 1024 * 1024 })) : new Uint8Array());
    }
    p += 46 + nl + el + cl;
  }
  return out;
}

const unxml = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
  e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const tText = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1]!)).join('');

function readXlsx(bytes: Uint8Array): string[][] {
  let files: Map<string, Uint8Array>;
  try { files = unzip(bytes); } catch (e) { if (e instanceof TableRefused) throw e; throw new TableRefused('table_unreadable', 'تعذّرت قراءة ملف Excel. احفظه من جديد بصيغة ‎.xlsx‎ أو ‎.csv‎ ثم ارفعه.'); }
  const dec = (n: string) => { const f = files.get(n); return f ? new TextDecoder().decode(f) : null; };
  // The first sheet in the workbook's order.
  let sheet = 'xl/worksheets/sheet1.xml';
  const wb = dec('xl/workbook.xml'), rels = dec('xl/_rels/workbook.xml.rels');
  const rid = wb && /<sheet\b[^>]*\br:id="([^"]+)"/.exec(wb)?.[1];
  if (rid && rels) { const t = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1]; if (t) sheet = t.startsWith('/') ? t.slice(1) : `xl/${t}`; }
  const xml = dec(sheet);
  if (!xml) throw new TableRefused('table_unreadable', 'لم نجد ورقة في ملف Excel.');
  const shared = [...(dec('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => tText(m[1]!));
  const rows: string[][] = [];
  for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rn = Number(/\br="(\d+)"/.exec(r[0])?.[1] ?? rows.length + 1);
    const row: string[] = [];
    for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!, body = c[2] ?? '';
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
      const t = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      row[col] = t === 's' ? (shared[Number(v)] ?? '') : t === 'inlineStr' ? tText(body) : unxml(v ?? '');
    }
    while (rows.length < rn - 1) rows.push([]);
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows;
}

// ---- Checking and converting ---------------------------------------------------------------------------------------

interface Row { n: number; id: string; given: string; surname: string; sex: 'M' | 'F' | null; father: string; mother: string; spouses: string[]; birth: string | null; dead: boolean; death: string | null }

const norm = (s: string) => s.replace(/[‎‏‪-‮]/g, '').trim();
const digits = (s: string) => s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
const idOf = (s: string) => digits(norm(s)).replace(/\.0+$/, ''); // Excel writes a number id as «12.0» sometimes

function sexOf(s: string): 'M' | 'F' | null | 'bad' {
  const v = norm(s).toLowerCase();
  if (!v) return null;
  if (['ذكر', 'رجل', 'م', 'm', 'male', 'ذ'].includes(v)) return 'M';
  if (['أنثى', 'انثى', 'امرأة', 'إمرأة', 'ث', 'f', 'female', 'أ'].includes(v)) return 'F';
  return 'bad';
}
function yearOf(s: string): string | null | 'bad' {
  const v = digits(norm(s)).replace(/\s+/g, '');
  if (!v) return null;
  const m = /^(\d{3,4})(هـ|ه|h|H)?$/.exec(v);
  if (!m) return 'bad';
  return m[2] ? `@#DHIJRI@ ${m[1]}` : m[1]!;
}
const yes = (s: string) => ['نعم', 'متوفى', 'متوفي', 'متوفاة', 'y', 'yes', '1', 'true', 'صح', '✓'].includes(norm(s).toLowerCase());

/** Checks the rows and writes the GEDCOM text. Every problem is listed with its row; none is guessed away. */
export function tableToGedcom(rows: string[][]): { text: string; people: number } {
  const headAt = rows.findIndex(r => r.some(c => norm(c)));
  if (headAt < 0) throw new TableRefused('table_empty', 'الملف فارغ.');
  const head = rows[headAt]!.map(c => ALIASES[norm(c).toLowerCase()] ?? ALIASES[norm(c)] ?? null);
  const at = (k: Col) => head.indexOf(k);
  const missing = (['id', 'given', 'father'] as Col[]).filter(k => at(k) < 0);
  if (missing.length) throw new TableRefused('table_columns', `لم نجد عمود ${missing.map(k => `«${COLUMNS[KEYS.indexOf(k)]}»`).join(' و')} في السطر الأول. استعمل القالب ولا تغيّر عناوين أعمدته.`);
  const body = rows.slice(headAt + 1).map((r, i) => ({ r, n: headAt + i + 2 })).filter(x => x.r.some(c => norm(c)));
  if (!body.length) throw new TableRefused('table_empty', 'لا أسماء في الملف بعد سطر العناوين.');
  if (body.length > MAX_ROWS) throw new TableRefused('table_too_big', `الملف فيه أكثر من ${MAX_ROWS} اسم. قسّمه حسب الفروع.`);

  const problems: TableProblem[] = [];
  const bad = (row: number, k: Col | null, message: string) => problems.push({ row, column: k ? COLUMNS[KEYS.indexOf(k)]! : null, message });
  const cell = (r: string[], k: Col) => (at(k) >= 0 ? r[at(k)] ?? '' : '');
  const people = new Map<string, Row>();
  for (const { r, n } of body) {
    const id = idOf(cell(r, 'id'));
    const given = norm(cell(r, 'given'));
    const sex = sexOf(cell(r, 'sex')), birth = yearOf(cell(r, 'birth')), death = yearOf(cell(r, 'death'));
    if (!id) { bad(n, 'id', 'لا معرّف لهذا الشخص.'); continue; }
    if (!/^[\p{L}\p{N}_-]{1,40}$/u.test(id)) { bad(n, 'id', `المعرّف «${id}» فيه مسافة أو رمز. استعمل أرقامًا أو حروفًا فقط.`); continue; }
    if (people.has(id)) { bad(n, 'id', `المعرّف «${id}» مكرر (أول مرة في السطر ${people.get(id)!.n}).`); continue; }
    if (!given) bad(n, 'given', 'لا اسم لهذا الشخص.');
    if (sex === 'bad') bad(n, 'sex', `الجنس «${norm(cell(r, 'sex'))}» غير مفهوم. اكتب «ذكر» أو «أنثى».`);
    if (birth === 'bad') bad(n, 'birth', `سنة الميلاد «${norm(cell(r, 'birth'))}» غير مفهومة. اكتب السنة بأربعة أرقام، وأضف «هـ» للهجري.`);
    if (death === 'bad') bad(n, 'death', `سنة الوفاة «${norm(cell(r, 'death'))}» غير مفهومة.`);
    const spouses = norm(cell(r, 'spouses')).split(/[,،;؛|/\s]+/).map(idOf).filter(Boolean);
    people.set(id, {
      n, id, given, surname: norm(cell(r, 'surname')), sex: sex === 'bad' ? null : sex,
      father: idOf(cell(r, 'father')), mother: idOf(cell(r, 'mother')), spouses,
      birth: birth === 'bad' ? null : birth, death: death === 'bad' ? null : death, dead: yes(cell(r, 'dead')) || (death !== null && death !== 'bad'),
    });
  }
  for (const p of people.values()) {
    for (const [k, ref, want] of [['father', p.father, 'M'], ['mother', p.mother, 'F']] as const) {
      if (!ref) continue;
      if (ref === p.id) { bad(p.n, k, 'الشخص لا يكون أبًا أو أمًّا لنفسه.'); continue; }
      const q = people.get(ref);
      if (!q) { bad(p.n, k, `لا يوجد شخص بالمعرّف «${ref}» في الملف.`); continue; }
      if (q.sex && q.sex !== want) bad(p.n, k, `«${q.given}» (السطر ${q.n}) ${want === 'M' ? 'أنثى ولا تكون أبًا' : 'ذكر ولا يكون أمًّا'}.`);
    }
    for (const s of p.spouses) {
      const q = people.get(s);
      if (s === p.id) bad(p.n, 'spouses', 'الشخص لا يكون زوجًا لنفسه.');
      else if (!q) bad(p.n, 'spouses', `لا يوجد شخص بالمعرّف «${s}» في الملف.`);
      else if (p.sex && q.sex && p.sex === q.sex) bad(p.n, 'spouses', `«${q.given}» (السطر ${q.n}) من الجنس نفسه.`);
    }
  }
  // A person who is his own ancestor.
  const state = new Map<string, 1 | 2>();
  const visit = (id: string, path: string[]): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { const i = path.indexOf(id); const loop = path.slice(i); bad(people.get(id)!.n, 'father', `حلقة في النسب: ${loop.map(x => people.get(x)!.given || x).join(' ← ')} ← ${people.get(id)!.given || id}.`); return; }
    state.set(id, 1);
    const p = people.get(id)!;
    for (const up of [p.father, p.mother]) if (up && up !== id && people.has(up)) visit(up, [...path, id]);
    state.set(id, 2);
  };
  for (const id of people.keys()) visit(id, []);
  if (problems.length) {
    problems.sort((a, b) => a.row - b.row);
    throw new TableRefused('table_invalid', `في الملف ${problems.length} ملاحظة تمنع الاستيراد. صحّحها في الملف ثم ارفعه من جديد.`, problems.slice(0, 500));
  }

  // Sex the table left empty, from being a father or a mother.
  for (const p of people.values()) { if (p.father) people.get(p.father)!.sex ??= 'M'; if (p.mother) people.get(p.mother)!.sex ??= 'F'; }
  // Families: one for each father and mother together (several wives → several families), and one for each couple
  // with no children in the file.
  const xref = new Map([...people.keys()].map(id => [id, `@T${id}@`])); // the table's own id, so the same person keeps his reference
  const fams = new Map<string, { h: string | null; w: string | null; c: string[] }>();
  const famOf = (h: string | null, w: string | null) => { const k = `${h ?? ''}|${w ?? ''}`; let f = fams.get(k); if (!f) fams.set(k, f = { h, w, c: [] }); return f; };
  for (const p of people.values()) if (p.father || p.mother) famOf(p.father || null, p.mother || null).c.push(p.id);
  for (const p of people.values()) for (const s of p.spouses) {
    const q = people.get(s)!;
    const [h, w] = p.sex === 'F' || q.sex === 'M' ? [q.id, p.id] : [p.id, q.id];
    famOf(h, w);
  }
  const famX = new Map([...fams.keys()].map((k, i) => [k, `@F${i + 1}@`]));
  const clean = (s: string) => s.replace(/[\r\n@/]/g, ' ').trim();
  const L: string[] = ['0 HEAD', '1 SOUR Qurba-Table', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8'];
  for (const p of people.values()) {
    L.push(`0 ${xref.get(p.id)} INDI`, `1 NAME ${clean(p.given)} /${clean(p.surname)}/`);
    if (p.sex) L.push(`1 SEX ${p.sex}`);
    if (p.birth) L.push('1 BIRT', `2 DATE ${p.birth}`);
    if (p.dead) L.push(p.death ? '1 DEAT' : '1 DEAT Y', ...(p.death ? [`2 DATE ${p.death}`] : []));
    for (const [k, f] of fams) {
      if (f.c.includes(p.id)) L.push(`1 FAMC ${famX.get(k)}`);
      if (f.h === p.id || f.w === p.id) L.push(`1 FAMS ${famX.get(k)}`);
    }
  }
  for (const [k, f] of fams) {
    L.push(`0 ${famX.get(k)} FAM`);
    if (f.h) L.push(`1 HUSB ${xref.get(f.h)}`);
    if (f.w) L.push(`1 WIFE ${xref.get(f.w)}`);
    for (const c of f.c) L.push(`1 CHIL ${xref.get(c)}`);
  }
  L.push('0 TRLR');
  return { text: L.join('\n'), people: people.size };
}

// ---- The template --------------------------------------------------------------------------------------------------

/** A small .xlsx (stored, not compressed): the people sheet with synthetic examples, and a sheet of instructions. */
export function templateXlsx(): Uint8Array {
  const people: string[][] = [
    [...COLUMNS],
    ['1', 'عبدالله', 'المثال', 'ذكر', '', '', '2', '1300هـ', 'نعم', ''],
    ['2', 'نورة', 'التجربة', 'أنثى', '', '', '1', '', 'نعم', ''],
    ['3', 'محمد', 'المثال', 'ذكر', '1', '2', '4،5', '1950', 'نعم', '2010'],
    ['4', 'هيا', 'المثال', 'أنثى', '', '', '3', '1955', '', ''],
    ['5', 'سارة', 'النموذج', 'أنثى', '', '', '3', '1960', '', ''],
    ['6', 'خالد', 'المثال', 'ذكر', '3', '4', '', '1980', '', ''],
    ['7', 'لمى', 'المثال', 'أنثى', '3', '5', '', '1985', '', ''],
  ];
  const help: string[][] = [
    ['كيف تملأ القالب'],
    ['سطر لكل شخص، ولكل شخص معرّف لا يتكرر (رقم أو حروف بلا مسافات). لا تغيّر المعرّف بعد ذلك.'],
    ['«معرف الأب» و«معرف الأم»: معرّف الأب والأم من السطور نفسها. اتركه فارغًا إن لم يكن في الملف.'],
    ['«معرفات الأزواج»: معرّف الزوج أو الزوجات، وبين المعرّفات فاصلة. يكفي أن يُكتب الزواج عند أحد الزوجين.'],
    ['الأبناء يُعرفون من «معرف الأب» و«معرف الأم» عندهم، فلا عمود للأبناء.'],
    ['«الجنس»: ذكر أو أنثى. «متوفى»: نعم، أو اتركه فارغًا.'],
    ['السنوات بأربعة أرقام، وأضف «هـ» للهجري، مثل 1380هـ.'],
    ['لا تكتب هواتف ولا عناوين ولا ملاحظات؛ لا تُستورد.'],
    ['السطور 2–8 أمثلة مصطنعة: احذفها واكتب عائلتك.'],
  ];
  return buildXlsx([{ name: 'الأشخاص', rows: people, widths: [10, 16, 16, 9, 12, 12, 16, 13, 9, 12] }, { name: 'طريقة التعبئة', rows: help, widths: [110] }]);
}

/** A workbook of plain text sheets (stored, not compressed), right to left, the first row bold and frozen. */
export function buildXlsx(sheets: { name: string; rows: string[][]; widths: number[] }[]): Uint8Array {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // Characters XML 1.0 does not allow are dropped.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const colName = (i: number) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : '') + String.fromCharCode(65 + (i % 26));
  const sheet = (rows: string[][], widths: number[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((c, j) => (c ? `<c r="${colName(j)}${i + 1}" t="inlineStr"${i === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(c)}</t></is></c>` : '')).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const n = sheets.length;
  const files: [string, string][] = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((x, i) => `<sheet name="${esc(x.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(x.rows, x.widths)] as [string, string]),
  ];
  return zipStore(files.map(([name, text]) => [name, new TextEncoder().encode(text)]));
}

function zipStore(files: [string, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = []; const central: Uint8Array[] = []; let off = 0;
  for (const [name, data] of files) {
    const nb = new TextEncoder().encode(name), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + data.length;
  }
  const cs = central.reduce((n, x) => n + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Uint8Array(Buffer.concat([...parts, ...central, new Uint8Array(e.buffer)]));
}

/** Both kinds of tree imports validate spreadsheet rows and then use the GEDCOM model. */
export function readTreeFile(bytes: Uint8Array, fileName: string | null, now?: Date) {
  return readGedcom(isTable(bytes, fileName) ? new TextEncoder().encode(tableToGedcom(readRows(bytes)).text) : bytes, now);
}

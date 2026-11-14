import { describe, expect, it } from 'vitest';
import { analyse, decode, GedcomRefused, parse, readGedcom } from '../src/index';
import { big, g1, ged } from '../src/fixtures';

const enc = (s: string) => new TextEncoder().encode(s);
const read = (s: string) => readGedcom(enc(s));

describe('GEDCOM import (GEDCOM-IMPORT.md §6)', () => {
  it('G1: six generations, paternal and maternal links both present', () => {
    const { text, people } = g1();
    const a = read(text);
    expect(a.counts.individuals).toBe(people);
    expect(a.counts.generations).toBe(6);
    expect(a.counts.parentLinks).toBe(a.counts.maternalLinks * 2);
    expect(a.counts.maternalLinks).toBe(10);
    expect(a.issues).toEqual([]);
    expect(a.blocking).toBe(false);
  });

  it('G2: 5.5 and 7.0 give the same result as 5.5.1', () => {
    const { text } = g1();
    const base = read(text);
    for (const v of ['5.5', '7.0']) {
      const a = read(text.replace('2 VERS 5.5.1', `2 VERS ${v}`));
      expect(a.counts).toEqual(base.counts);
      expect(a.parentLinks).toEqual(base.parentLinks);
    }
  });

  it('G3: Arabic names stored exactly from UTF-8 with BOM and UTF-16', () => {
    const t = ged([{ x: '@I1@', name: 'عبد اللّٰه', sex: 'M' }, { x: '@I2@', name: 'إبـــراهيم', sex: 'M' }], []);
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc(t)]);
    expect(readGedcom(withBom).individuals.map(i => i.given)).toEqual(['عبد', 'إبـــراهيم']); // the given name is the first word of the NAME
    const u16 = new Uint8Array(2 + t.length * 2); u16[0] = 0xff; u16[1] = 0xfe;
    for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); u16[2 + 2 * i] = c & 0xff; u16[3 + 2 * i] = c >> 8; }
    const a = readGedcom(u16);
    expect(a.encoding).toBe('utf-16le');
    expect(a.individuals[1]!.given).toBe('إبـــراهيم');
    const givn = ged([{ x: '@I1@', name: 'عبد الله', sex: 'M', extra: [] }], []).replace('1 NAME عبد الله /الاصطناعي/', '1 NAME عبد الله /الاصطناعي/\n2 GIVN عبدالله');
    expect(read(givn).individuals[0]!.given).toBe('عبدالله');
  });

  it('G4: CHAR ANSI is read as Windows-1256 and needs the uploader to confirm', () => {
    const head = '0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR ANSI\n0 @I1@ INDI\n1 NAME ';
    const bytes = new Uint8Array([...enc(head), 0xe3, 0xcd, 0xe3, 0xcf, ...enc(' /X/\n1 SEX M\n0 TRLR')]);
    const a = readGedcom(bytes);
    expect(a.encoding).toBe('windows-1256');
    expect(a.needsConfirmation).toBe(true);
    expect(a.sample[0]).toBe('محمد X');
  });

  it('G5: ANSEL and version 4.0 are refused with a clear message', () => {
    expect(() => decode(enc('0 HEAD\n1 CHAR ANSEL\n'))).toThrow(GedcomRefused);
    expect(() => read(ged([], [], { vers: '4.0' }))).toThrow(/غير مدعوم/);
    expect(() => read('hello world')).toThrow(/ليس ملف GEDCOM/);
  });

  it('G6: broken references, missing sex, duplicate xref, a cycle and death before birth are reported; a cycle blocks', () => {
    const t = ged([
      { x: '@I1@', name: 'أ', sex: 'M', birt: '1900' }, { x: '@I2@', name: 'ب', birt: '1950' }, { x: '@I3@', name: 'ج', sex: 'M', birt: '1960' },
      { x: '@I1@', name: 'مكرر', sex: 'M' }, { x: '@I4@', name: 'د' },
    ], [{ x: '@F1@', h: '@I1@', c: ['@I2@', '@I9@', '@I4@'] }, { x: '@F2@', h: '@I3@', c: ['@I1@'] }, { x: '@F3@', h: '@I2@', c: ['@I3@'] }]);
    const withDeath = t.replace('0 @I3@ INDI', '0 @I3@ INDI\n1 DEAT\n2 DATE 1940');
    const a = read(withDeath);
    const codes = a.issues.map(i => `${i.code}:${i.xref}`);
    expect(codes).not.toContain('no_sex:@I2@');
    // D-106: ب has no SEX but is the husband of F3, so the family gives his sex; د is only a child and stays unknown.
    expect(codes).toEqual(expect.arrayContaining(['sex_from_family:@I2@', 'no_sex:@I4@', 'duplicate_xref:@I1@', 'broken_reference:@F1@', 'death_before_birth:@I3@', 'cycle:@I1@']));
    expect(a.blocking).toBe(true);
  });

  it('G7: contact details, notes and media are not imported, only counted', () => {
    const t = ged([{ x: '@I1@', name: 'فهد', sex: 'M', extra: ['1 PHON +966500000000', '1 EMAIL a@b.test', '1 ADDR الرياض', '1 NOTE سر', '1 OBJE', '2 FILE x.jpg', '1 _CUSTOM y'] }], []);
    const a = read(t);
    expect(a.notImported).toEqual({ PHON: 1, EMAIL: 1, ADDR: 1, NOTE: 1, OBJE: 1, _custom: 1 });
    expect(JSON.stringify(a.individuals)).not.toMatch(/966500000000|a@b\.test|الرياض|سر|x\.jpg/);
  });

  it('G8: adoption and fostering do not create a parent link', () => {
    const t = ged([{ x: '@I1@', name: 'أ', sex: 'M' }, { x: '@I2@', name: 'ب', sex: 'M' }, { x: '@I3@', name: 'ج', sex: 'M' }],
      [{ x: '@F1@', h: '@I1@', c: ['@I2@', { x: '@I3@', pedi: 'adopted' }] }]);
    const a = read(t);
    expect(a.parentLinks).toEqual([{ parent: '@I1@', child: '@I2@' }]);
    expect(a.issues).toEqual([{ code: 'not_nasab', xref: '@I3@', detail: 'adopted' }]);
    // 5.5.1 puts PEDI on the individual's FAMC
    const t2 = t.replace('1 CHIL @I3@\n2 PEDI adopted', '1 CHIL @I3@').replace('0 @I3@ INDI\n1 NAME ج /الاصطناعي/\n1 SEX M\n1 FAMC @F1@', '0 @I3@ INDI\n1 NAME ج /الاصطناعي/\n1 SEX M\n1 FAMC @F1@\n2 PEDI foster');
    expect(read(t2).parentLinks).toHaveLength(1);
  });

  it('G9: two people with the same name and father are possible duplicates; nothing is merged', () => {
    const t = ged([{ x: '@I1@', name: 'سعد', sex: 'M' }, { x: '@I2@', name: 'فهد', sex: 'M' }, { x: '@I3@', name: 'فهد', sex: 'M' }],
      [{ x: '@F1@', h: '@I1@', c: ['@I2@', '@I3@'] }]);
    const a = read(t);
    expect(a.duplicates).toEqual([{ a: '@I2@', b: '@I3@' }]);
    expect(a.counts.individuals).toBe(3);
  });

  it('D-097: only the same FULL lineage is a possible duplicate (owner’s report: «عبدالعزيز الدخيّل» flagged with many others)', () => {
    // عبدالعزيز بن محمد (line ends) vs عبدالعزيز بن محمد بن سعد and عبدالعزيز بن محمد بن ناصر: different people.
    // Two copies of عبدالعزيز بن محمد بن سعد under different سعد records with the same line: a possible duplicate.
    const t = ged([
      { x: '@M1@', name: 'محمد', sex: 'M' }, { x: '@A1@', name: 'عبدالعزيز', sex: 'M' },
      { x: '@S1@', name: 'سعد', sex: 'M' }, { x: '@M2@', name: 'محمد', sex: 'M' }, { x: '@A2@', name: 'عبدالعزيز', sex: 'M' },
      { x: '@N1@', name: 'ناصر', sex: 'M' }, { x: '@M3@', name: 'محمد', sex: 'M' }, { x: '@A3@', name: 'عبدالعزيز', sex: 'M' },
      { x: '@S2@', name: 'سعد', sex: 'M' }, { x: '@M4@', name: 'محمد', sex: 'M' }, { x: '@A4@', name: 'عبدالعزيز', sex: 'M' },
    ], [
      { x: '@F1@', h: '@M1@', c: ['@A1@'] },
      { x: '@F2@', h: '@S1@', c: ['@M2@'] }, { x: '@F3@', h: '@M2@', c: ['@A2@'] },
      { x: '@F4@', h: '@N1@', c: ['@M3@'] }, { x: '@F5@', h: '@M3@', c: ['@A3@'] },
      { x: '@F6@', h: '@S2@', c: ['@M4@'] }, { x: '@F7@', h: '@M4@', c: ['@A4@'] },
    ]);
    const d = read(t).duplicates.map(x => [x.a, x.b].sort().join('='));
    expect(d).toContain('@A2@=@A4@');
    expect(d).toContain('@M2@=@M4@'); // their fathers too: محمد بن سعد twice
    expect(d.filter(x => x.includes('@A1@') || x.includes('@A3@'))).toEqual([]);
  });

  it('dates: precision from the qualifier; Hijri-looking years are flagged, not changed', () => {
    const t = ged([{ x: '@I1@', name: 'أ', sex: 'M', birt: 'ABT 1950' }, { x: '@I2@', name: 'ب', sex: 'M', birt: '12 MAR 1960' }, { x: '@I3@', name: 'ج', sex: 'M', birt: 'BET 1900 AND 1910' }, { x: '@I4@', name: 'د', sex: 'M', birt: '1380' }], []);
    const a = read(t);
    expect(a.individuals.map(i => i.birth)).toEqual([
      { calendar: 'greg', year: 1950, precision: 'approx' }, { calendar: 'greg', year: 1960, precision: 'exact' },
      { calendar: 'greg', year: 1900, precision: 'range' }, { calendar: 'greg', year: 1380, precision: 'year' },
    ]);
    expect(a.issues).toEqual([{ code: 'maybe_hijri', xref: '@I4@', detail: '1380' }]);
  });

  it('CONC and CONT lines are joined', () => {
    expect(parse('0 @N1@ NOTE ab\n1 CONC cd\n1 CONT ef')[0]!.val).toBe('abcd\nef');
  });

  it('G14: 100,000 individuals are analysed well within 60 s', () => {
    const t0 = Date.now();
    const a = analyse(parse(big(100_000)));
    expect(a.counts.individuals).toBe(100_000);
    expect(Date.now() - t0).toBeLessThan(60_000);
    console.log(`G14 analyse 100k: ${Date.now() - t0} ms`);
  }, 120_000);
});

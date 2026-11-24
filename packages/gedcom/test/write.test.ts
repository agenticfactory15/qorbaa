import { describe, expect, it } from 'vitest';
import { readGedcom, writeGedcom } from '../src/index';

// Export (owner's note of 2026-11-24): what is written reads back as the same people and links. Synthetic names (D-057).
describe('writeGedcom', () => {
  it('round-trips names, sex, Hijri and Gregorian years, parents (two wives), a divorce and the header note', () => {
    const text = writeGedcom({
      people: [
        { id: 'a', given: 'سعد', surname: 'المثال', sex: 'm', birth: { calendar: 'hijri_umq', year: 1320 }, death: null, deceased: true },
        { id: 'b', given: 'حصة', surname: 'الأخرى', sex: 'f', birth: null, death: null, deceased: false },
        { id: 'c', given: 'نورة', surname: null, sex: 'f', birth: null, death: null, deceased: false },
        { id: 'd', given: 'محمد', surname: 'المثال', sex: 'm', birth: { calendar: 'greg', year: 1950 }, death: { calendar: 'greg', year: 2010 }, deceased: true },
        { id: 'e', given: 'علي/x@', surname: 'المثال', sex: 'm', birth: null, death: null, deceased: false },
      ],
      parentLinks: [{ parent: 'a', child: 'd' }, { parent: 'b', child: 'd' }, { parent: 'a', child: 'e' }, { parent: 'c', child: 'e' }, { parent: 'zz', child: 'e' }],
      spouseLinks: [{ husb: 'a', wife: 'b', divorced: false }, { husb: 'a', wife: 'c', divorced: true }],
      note: ['سطر أول', 'سطر ثان'], now: new Date(Date.UTC(2026, 10, 24)),
    });
    expect(text).toContain('1 DATE 24 NOV 2026');
    expect(text).toContain('1 NOTE سطر أول\n2 CONT سطر ثان');
    const a = readGedcom(new TextEncoder().encode(text));
    expect(a.version).toBe('5.5.1');
    expect(a.issues).toEqual([]);
    expect(a.individuals.map(i => [i.given, i.surname, i.sex, i.birth?.calendar ?? null, i.birth?.year ?? null, i.deceased])).toEqual([
      ['سعد', 'المثال', 'm', 'hijri_umq', 1320, true], ['حصة', 'الأخرى', 'f', null, null, false], ['نورة', null, 'f', null, null, false],
      ['محمد', 'المثال', 'm', 'greg', 1950, true], ['علي', 'المثال', 'm', null, null, false],
    ]);
    const x = new Map(a.individuals.map(i => [i.xref, i.given]));
    expect(a.parentLinks.map(l => `${x.get(l.parent)}>${x.get(l.child)}`).sort()).toEqual(['حصة>محمد', 'سعد>علي', 'سعد>محمد', 'نورة>علي']);
    expect(a.spouseLinks.map(s => `${x.get(s.husb)}=${x.get(s.wife)}:${s.divorced}`).sort()).toEqual(['سعد=حصة:false', 'سعد=نورة:true']);
  });
});

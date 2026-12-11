import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readGedcom } from '@qurba/gedcom';
import { readCsv, readRows, TableRefused, tableToGedcom, templateXlsx, isTable } from '../src/imports/table';
import { rollbackPreview, planned, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #82 (D-144): a family kept in Excel goes through the same import as a .ged file. Synthetic people only (D-057).
const H = 'المعرف,الاسم,اسم العائلة,الجنس,معرف الأب,معرف الأم,معرفات الأزواج,سنة الميلاد,متوفى,سنة الوفاة';
const csv = (...rows: string[]) => [H, ...rows].join('\n');
const problems = (s: string) => { try { tableToGedcom(readCsv(s)); return []; } catch (e) { if (e instanceof TableRefused) return e.problems.length ? e.problems.map(p => `${p.row}:${p.column}`) : [e.code]; throw e; } };

describe('the Excel table', () => {
  it('a man with two wives: one family for each, the children with their own mother', () => {
    const t = tableToGedcom(readCsv(csv('1,محمد,المثال,ذكر,,,"2،3",1950,نعم,2010', '2,هيا,المثال,أنثى,,,,1955,,', '3,سارة,النموذج,أنثى,,,,,,', '4,خالد,المثال,ذكر,1,2,,1980,,', '5,لمى,المثال,أنثى,1,3,,1985,,', '6,فهد,المثال,,1,,,,,')));
    const a = readGedcom(new TextEncoder().encode(t.text));
    expect(a.counts).toMatchObject({ individuals: 6, men: 2, women: 3, unknownSex: 1, deceased: 1, spouseLinks: 2, parentLinks: 5 });
    const fam = (child: string) => a.families.find(f => f.children.some(c => c.xref === child))!;
    expect([fam('@T4@').husb, fam('@T4@').wife]).toEqual(['@T1@', '@T2@']);
    expect([fam('@T5@').husb, fam('@T5@').wife]).toEqual(['@T1@', '@T3@']);
    expect([fam('@T6@').husb, fam('@T6@').wife]).toEqual(['@T1@', null]); // no mother given: none guessed
    expect(a.individuals.find(i => i.xref === '@T1@')!.death?.year).toBe(2010);
    expect(a.issues.filter(i => i.code !== 'no_sex')).toEqual([]);
  });

  it('Hijri years, Arabic digits, Excel\'s «12.0» ids and blank lines are read', () => {
    const a = readGedcom(new TextEncoder().encode(tableToGedcom(readCsv(csv('١٢,عبدالله,المثال,ذكر,,,,1300هـ,نعم,', '', '13.0,محمد,المثال,ذكر,12,,,١٣٥٠,,'))).text));
    expect(a.individuals.find(i => i.xref === '@T12@')!.birth).toMatchObject({ calendar: 'hijri_umq', year: 1300 });
    expect(a.families[0]).toMatchObject({ husb: '@T12@', children: [{ xref: '@T13@' }] });
  });

  it('every problem is listed with its row and column, and nothing is imported', () => {
    expect(problems(csv('1,محمد,,ذكر,,,,,,', '1,علي,,ذكر,,,,,,'))).toEqual(['3:المعرف']);           // duplicate id
    expect(problems(csv(',محمد,,ذكر,,,,,,'))).toEqual(['2:المعرف']);                                 // no id
    expect(problems(csv('1,,,ذكر,,,,,,'))).toEqual(['2:الاسم']);                                     // no name
    expect(problems(csv('1,محمد,,ذكر,9,,,,,'))).toEqual(['2:معرف الأب']);                            // unknown father
    expect(problems(csv('1,هيا,,أنثى,,,,,,', '2,علي,,ذكر,1,,,,,'))).toEqual(['3:معرف الأب']);        // a woman as father
    expect(problems(csv('1,محمد,,ولد,,,,19x0,,'))).toEqual(['2:الجنس', '2:سنة الميلاد']);
    expect(problems(csv('1,محمد,,ذكر,2,,,,,', '2,علي,,ذكر,1,,,,,'))).toEqual(['2:معرف الأب']);        // a loop
    expect(problems(csv('1,محمد,,ذكر,,,1,,,'))).toEqual(['2:معرفات الأزواج']);
    expect(problems('الاسم,الجنس\nمحمد,ذكر')).toEqual(['table_columns']);
    expect(problems(H)).toEqual(['table_empty']);
  });

  it('the template downloads as a real .xlsx and imports as it is', () => {
    const x = templateXlsx();
    expect(isTable(x, 'x.xlsx')).toBe(true);
    const rows = readRows(x);
    expect(rows[0]).toEqual(['المعرف', 'الاسم', 'اسم العائلة', 'الجنس', 'معرف الأب', 'معرف الأم', 'معرفات الأزواج', 'سنة الميلاد', 'متوفى', 'سنة الوفاة']);
    const a = readGedcom(new TextEncoder().encode(tableToGedcom(rows).text));
    expect(a.counts).toMatchObject({ individuals: 7, spouseLinks: 3 });
    expect(isTable(new TextEncoder().encode('0 HEAD\n1 CHAR UTF-8'), 'f.ged')).toBe(false);
    expect(isTable(new TextEncoder().encode('﻿' + csv('1,محمد,,ذكر,,,,,,')), 'f.csv')).toBe(true);
  });
});

describe.skipIf(!testUrl)('Excel import through the app', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const upload = (c: string, b: Uint8Array, name: string) => ctx.http().post(`/api/imports?name=${encodeURIComponent(name)}`).set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(b));

  it('template, upload, preview, commit and undo: the same pipeline as GEDCOM', async () => {
    const c = await verified(ctx, 'fahd');
    const t = await ctx.http().get('/api/imports/template.xlsx').set('cookie', c).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(t.status).toBe(200);
    expect(t.headers['content-type']).toContain('spreadsheetml');
    const persons = (await ctx.pool.query('select count(*)::int as n from person')).rows[0].n;
    const r = await upload(c, new Uint8Array(t.body as Buffer), 'عائلتي.xlsx');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'preview', fileName: 'عائلتي.xlsx', counts: { individuals: 7 } });
    expect((await ctx.pool.query('select count(*)::int as n from person')).rows[0].n).toBe(persons);
    const body = { anchorXref: '@T6@', anchorPersonId: ctx.demo.persons.fahd };
    expect((await ctx.http().post(`/api/imports/${r.body.id}/commit`).set('cookie', c).send(await planned(ctx, c, r.body.id, body))).status).toBe(200);
    expect((await ctx.pool.query('select count(*)::int as n from person_record where import_batch_id = $1', [r.body.id])).rows[0].n).toBeGreaterThan(0);
    const u = await ctx.http().post(`/api/imports/${r.body.id}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(ctx.http, c, r.body.id)).fingerprint });
    expect(u.body.state).toBe('rolled_back');
  });

  it('a table with problems is refused with the list, and does not use up the day\'s imports', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await upload(c, new TextEncoder().encode(csv('1,محمد,,ذكر,7,,,,,', '1,علي,,ذكر,,,,,,')), 'family.csv');
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: 'table_invalid' });
    expect(r.body.problems).toHaveLength(2);
    expect((await ctx.pool.query('select count(*)::int as n from import_batch')).rows[0].n).toBe(0);
  });
});

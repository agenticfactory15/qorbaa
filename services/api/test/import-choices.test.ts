import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { foundingImport, foundingInvite } from '../src/imports/founding';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// D-149 (owner, 2026-11-18): the file's root joins the tree's root; everyone found is counted and listed; the member
// keeps the tree as it is or completes it from the file; new people are added all, none, or one by one (corrected first).
// Synthetic people only (D-057).
describe.skipIf(!testUrl)('import: root, found and new people', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const enc = (s: string) => new TextEncoder().encode(s);
  const pid = async (batch: string, xref: string) => (await ctx.pool.query('select person_id from person_record where import_batch_id = $1 and legacy_id = $2', [batch, xref])).rows[0]?.person_id as string;

  async function setUp() {
    // The tree: عبدالله → محمد → خالد (joins); عبدالله → سعد → ناصر. سعد's birth year is not known.
    const tree = enc(ged([
      { x: '@I1@', name: 'عبدالله', sur: 'التجربة', sex: 'M', deat: true }, { x: '@I2@', name: 'محمد', sur: 'التجربة', sex: 'M', deat: true },
      { x: '@I3@', name: 'سعد', sur: 'التجربة', sex: 'M' }, { x: '@I4@', name: 'خالد', sur: 'التجربة', sex: 'M', birt: '1960' },
      { x: '@I5@', name: 'ناصر', sur: 'التجربة', sex: 'M', birt: '1955' },
    ], [{ x: '@F1@', h: '@I1@', c: ['@I2@', '@I3@'] }, { x: '@F2@', h: '@I2@', c: ['@I4@'] }, { x: '@F3@', h: '@I3@', c: ['@I5@'] }]));
    const id = (await foundingImport(ctx.pool, tree, { fileName: 'tree.ged', mode: 'commit', encodingConfirmed: false })).batchId!;
    await ctx.pool.query(`update person set life_status = 'unknown' where id = $1`, [await pid(id, '@I3@')]);
    const inv = await foundingInvite(ctx.pool, id, '@I4@');
    const ok = await ctx.http().post(`/api/invites/${inv.link.split('/i/')[1]}/verify`).send({ fatherName: 'محمد' });
    // His file: his line stops at his father (no grandfather), and the root عبدالله is apart with سعد (born 1925,
    // deceased 1990), ناصر, and a new son of سعد, تركي.
    const file = enc(ged([
      { x: '@A1@', name: 'عبدالله', sur: 'التجربة', sex: 'M', deat: true }, { x: '@A2@', name: 'محمد', sur: 'التجربة', sex: 'M' },
      { x: '@A3@', name: 'سعد', sur: 'التجربة', sex: 'M', birt: '1925', deat: '1990' }, { x: '@A4@', name: 'خالد', sur: 'التجربة', sex: 'M' },
      { x: '@A5@', name: 'ناصر', sur: 'التجربة', sex: 'M' }, { x: '@A6@', name: 'تركي', sur: 'التجربة', sex: 'M', birt: '1980' },
    ], [{ x: '@G1@', h: '@A1@', c: ['@A3@'] }, { x: '@G2@', h: '@A2@', c: ['@A4@'] }, { x: '@G3@', h: '@A3@', c: ['@A5@', '@A6@'] }]));
    const cookie = ok.headers['set-cookie']! as unknown as string;
    const up = await ctx.http().post('/api/imports?name=mine.ged').set('cookie', cookie).set('content-type', 'application/octet-stream').send(Buffer.from(file));
    return { id, cookie, up: up.body.id as string, khalid: inv.personId, saad: await pid(id, '@I3@') };
  }

  it('the file\'s root is offered as the tree\'s root; with it, everyone below is found, not added again', async () => {
    const { cookie, up, khalid } = await setUp();
    const plan = (b: object) => ctx.http().post(`/api/imports/${up}/plan`).set('cookie', cookie).send({ anchorXref: '@A4@', anchorPersonId: khalid, ...b }).then(r => r.body);
    const on = await plan({});
    expect(on.root).toMatchObject({ xref: '@A1@', name: 'عبدالله', agree: true, on: true });
    expect(on.matchedPeople.map((m: { xref: string }) => m.xref).sort()).toEqual(['@A1@', '@A2@', '@A3@', '@A4@', '@A5@']);
    expect(on.newPeople.map((x: { xref: string }) => x.xref)).toEqual(['@A6@']);
    expect(on.matchedPeople.find((m: { xref: string }) => m.xref === '@A3@')).toMatchObject({ name: 'سعد', fills: ['سنة الميلاد', 'الوفاة', 'سنة الوفاة'], fill: false });
    expect(on.matchedPeople.find((m: { xref: string }) => m.xref === '@A4@').fills).toEqual([]); // a member keeps his own
    const off = await plan({ root: false });
    expect(off.root.on).toBe(false);
    expect(off.matchedPeople.map((m: { xref: string }) => m.xref).sort()).toEqual(['@A2@', '@A4@']);
    expect((await plan({ fill: 'all' })).matchedPeople.find((m: { xref: string }) => m.xref === '@A3@').fill).toBe(true);
    // «لا تضف أحدًا»: the new people are skipped.
    expect((await plan({ skip: ['@A6@'] })).newPeople).toEqual([]);
  });

  it('completing from the file fills only what the tree lacks, after the link is confirmed; a new person is corrected first', async () => {
    const { cookie, up, khalid, saad } = await setUp();
    const body = { anchorXref: '@A4@', anchorPersonId: khalid, fill: ['@A3@'], edits: { '@A6@': { given: 'طلال', birthYear: 1982 } } };
    expect((await ctx.http().post(`/api/imports/${up}/commit`).set('cookie', cookie).send({ ...body, edits: { '@A6@': { given: 'x1' } } })).body).toEqual({ error: 'name_invalid' });
    expect((await ctx.http().post(`/api/imports/${up}/commit`).set('cookie', cookie).send(body)).status).toBe(200);
    const before = (await ctx.pool.query('select birth_year, life_status from person where id = $1', [saad])).rows[0];
    expect(before).toEqual({ birth_year: null, life_status: 'unknown' }); // nothing before the confirmation
    const pending = (await ctx.http().get('/api/changes/pending').set('cookie', cookie)).body;
    expect((await ctx.http().post(`/api/changes/${pending[0].id}/answer`).set('cookie', cookie).send({ answer: 'yes' })).body).toMatchObject({ state: 'applied' });
    expect((await ctx.pool.query('select birth_year, life_status, death_year from person where id = $1', [saad])).rows[0]).toEqual({ birth_year: 1925, life_status: 'deceased', death_year: 1990 });
    // The new son, as he corrected him; nobody twice.
    const t = await ctx.http().get(`/api/tree/focus/${saad}`).set('cookie', cookie);
    expect(t.body.children.map((k: { name: string }) => k.name).sort()).toEqual(['طلال', 'ناصر']);
    expect((await ctx.pool.query(`select birth_year from person p join person_name n on n.person_id = p.id where n.given = 'طلال'`)).rows[0].birth_year).toBe(1982);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { foundingImport, foundingInvite } from '../src/imports/founding';
import { importBatches, pruneBatch } from '../src/imports/prune';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

// D-132: pruning an imported tree that members have joined, before importing a corrected file. Synthetic file (D-057).
describe.skipIf(!testUrl)('prune an imported tree', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const enc = (s: string) => new TextEncoder().encode(s);
  // The root عبدالله; two sons; خالد (who joins) with his wife and two children; a cousin بدر (a post is written about him);
  // علي (sent an invitation); تركي and his son سلمان (nothing about them: removed).
  const file = enc(ged([
    { x: '@I1@', name: 'عبدالله', sur: 'التجربة', sex: 'M', birt: '1880', deat: true },
    { x: '@I2@', name: 'محمد', sur: 'التجربة', sex: 'M', birt: '1920', deat: true },
    { x: '@I3@', name: 'سعد', sur: 'التجربة', sex: 'M', birt: '1925', deat: true },
    { x: '@I4@', name: 'خالد', sur: 'التجربة', sex: 'M', birt: '1960' },
    { x: '@I5@', name: 'هيا', sur: 'المثال', sex: 'F', birt: '1965' },
    { x: '@I6@', name: 'فيصل', sur: 'التجربة', sex: 'M', birt: '1990' },
    { x: '@I7@', name: 'لمى', sur: 'التجربة', sex: 'F', birt: '1992' },
    { x: '@I8@', name: 'ناصر', sur: 'التجربة', sex: 'M', birt: '1955' },
    { x: '@I9@', name: 'بدر', sur: 'التجربة', sex: 'M', birt: '1985' },
    { x: '@I10@', name: 'علي', sur: 'التجربة', sex: 'M', birt: '1958' },
    { x: '@I11@', name: 'تركي', sur: 'التجربة', sex: 'M', birt: '1962' },
    { x: '@I12@', name: 'سلمان', sur: 'التجربة', sex: 'M', birt: '1995' },
  ], [
    { x: '@F1@', h: '@I1@', c: ['@I2@', '@I3@'] },
    { x: '@F2@', h: '@I2@', c: ['@I4@', '@I11@'] },
    { x: '@F3@', h: '@I4@', w: '@I5@', c: ['@I6@', '@I7@'] },
    { x: '@F4@', h: '@I3@', c: ['@I8@', '@I10@'] },
    { x: '@F5@', h: '@I8@', c: ['@I9@'] },
    { x: '@F6@', h: '@I11@', c: ['@I12@'] },
  ]));
  const count = async (t: string) => (await ctx.pool.query(`select count(*)::int as n from ${t}`)).rows[0].n as number;
  const snapshot = () => Promise.all(['person', 'person_record', 'relation', 'invite', 'marriage_event', 'kin_graph'].map(count));
  const pid = async (batch: string, xref: string) => (await ctx.pool.query('select person_id from person_record where import_batch_id = $1 and legacy_id = $2', [batch, xref])).rows[0]?.person_id as string | undefined;

  async function setUp() {
    const id = (await foundingImport(ctx.pool, file, { fileName: 'family.ged', mode: 'commit', encodingConfirmed: false })).batchId!;
    // خالد joins.
    const inv = await foundingInvite(ctx.pool, id, '@I4@');
    const ok = await ctx.http().post(`/api/invites/${inv.link.split('/i/')[1]}/verify`).send({ fatherName: 'محمد' });
    const cookie = ok.headers['set-cookie']! as unknown as string;
    // He adds a grandson under فيصل inside the app (an edit).
    const add = await ctx.http().post(`/api/persons/${await pid(id, '@I6@')}/relatives`).set('cookie', cookie).send({ relation: 'son', name: { given: 'عمر' }, alive: true });
    expect(add.status).toBe(200);
    // A memory written about بدر (app data pointing to him).
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [inv.personId])).rows[0].account_id;
    await ctx.pool.query(`insert into memory_entry (person_id, author_account_id, body) values ($1, $2, 'ذكرى')`, [await pid(id, '@I9@'), acc]);
    // علي was sent an invitation he has not opened.
    await foundingInvite(ctx.pool, id, '@I10@');
    return { id, khalid: inv.personId, cookie, grandson: add.body.personId as string };
  }

  it('plan changes nothing and lists who stays, with the reason, up to the root', async () => {
    const { id } = await setUp();
    const before = await snapshot();
    const r = await pruneBatch(ctx.pool, id, { apply: false });
    expect(await snapshot()).toEqual(before);
    expect(r).toMatchObject({ mode: 'plan', inBatch: 12, removed: 5 });
    const kept = Object.fromEntries(r.keptPeople.map(k => [k.xref ?? k.name, k.reasons]));
    expect(kept['@I4@']).toContain('registered');
    expect(kept['@I6@']).toEqual(['edited']); // a son was added under him
    expect(kept['@I9@']).toEqual(['referenced']);
    expect(kept['@I8@']).toEqual(['ancestor']);
    expect(kept['@I3@']).toEqual(['ancestor']);
    expect(kept['@I2@']).toEqual(['ancestor']);
    expect(kept['@I1@']).toEqual(['ancestor']);
    expect(Object.values(kept)).toContainEqual(['added_in_app']); // عمر
    for (const x of ['@I5@', '@I7@', '@I10@', '@I11@', '@I12@']) expect(kept[x]).toBeUndefined();
    expect(r.roots).toEqual([expect.objectContaining({ name: expect.stringContaining('عبدالله') })]);
    expect(r.invitesVoided).toBe(1);
  });

  it('apply removes the rest; the member keeps his tree, his addition and his news', async () => {
    const { id, khalid, cookie, grandson } = await setUp();
    const r = await pruneBatch(ctx.pool, id, { apply: true, expectRemoved: 5 });
    expect(r.removed).toBe(5);
    for (const x of ['@I5@', '@I7@', '@I10@', '@I11@', '@I12@']) expect(await pid(id, x)).toBeUndefined();
    for (const x of ['@I1@', '@I2@', '@I3@', '@I4@', '@I6@', '@I8@', '@I9@']) expect(await pid(id, x)).toBeDefined();
    expect((await ctx.pool.query('select 1 from person where id = $1', [grandson])).rowCount).toBe(1);
    const tree = await ctx.http().get(`/api/tree/focus/${khalid}`).set('cookie', cookie);
    expect(tree.status).toBe(200);
    const s = JSON.stringify(tree.body);
    expect(s).toContain('محمد'); expect(s).toContain('فيصل'); expect(s).not.toContain('تركي'); expect(s).not.toContain('لمى');
    expect((await ctx.pool.query('select count(*)::int as n from memory_entry')).rows[0].n).toBe(1);
    // Recorded with counts only.
    const cs = (await ctx.pool.query(`select payload_json from change_set where kind = 'tree_prune'`)).rows[0].payload_json;
    expect(cs).toMatchObject({ batch: id, removed: 5 });
    expect(JSON.stringify(cs)).not.toMatch(/[؀-ۿ]/);
    // Everyone left is still one family graph.
    expect((await ctx.pool.query('select count(distinct component_id)::int as n from person p join person_record pr on pr.person_id = p.id where pr.import_batch_id = $1', [id])).rows[0].n).toBe(1);
  });

  it('--keep-invited keeps people with an open invitation, and their fathers', async () => {
    const { id } = await setUp();
    const r = await pruneBatch(ctx.pool, id, { apply: false, keepInvited: true });
    expect(r.keptPeople.find(k => k.xref === '@I10@')?.reasons).toEqual(['invited']);
    expect(r.invitesVoided).toBe(0);
  });

  it('apply removes nothing unless it removes exactly what the plan said', async () => {
    const { id } = await setUp();
    const before = await snapshot();
    await expect(pruneBatch(ctx.pool, id, { apply: true, expectRemoved: 4 })).rejects.toThrow('count_changed');
    await expect(pruneBatch(ctx.pool, id, { apply: true })).rejects.toThrow('count_changed');
    expect(await snapshot()).toEqual(before);
  });

  it('lists every committed batch, and refuses an unknown or rolled-back one', async () => {
    const { id } = await setUp();
    expect(await importBatches(ctx.pool)).toContainEqual(expect.objectContaining({ id, kind: 'founding', persons: 12, members: 1 }));
    await expect(pruneBatch(ctx.pool, '00000000-0000-0000-0000-000000000000', { apply: false })).rejects.toThrow('not_found');
    await expect(pruneBatch(ctx.pool, 'x', { apply: false })).rejects.toThrow('not_found');
  });

  it('then the corrected file, imported from the app, finds the people kept instead of adding them twice', async () => {
    const { id, khalid, cookie } = await setUp();
    await pruneBatch(ctx.pool, id, { apply: true, expectRemoved: 5 });
    // People in his family graph (records the import linked to existing people leave an empty shell outside it).
    const family = async () => (await ctx.pool.query('select count(*)::int as n from person where component_id = (select component_id from person where id = $1)', [khalid])).rows[0].n as number;
    const people = await family();
    // The corrected file: تركي was really «تركي» son of سعد, not of محمد; خالد's wife and daughter are back; a new cousin.
    const fixed = enc(ged([
      { x: '@A1@', name: 'عبدالله', sur: 'التجربة', sex: 'M', deat: true }, { x: '@A2@', name: 'محمد', sur: 'التجربة', sex: 'M', deat: true },
      { x: '@A3@', name: 'سعد', sur: 'التجربة', sex: 'M', deat: true }, { x: '@A4@', name: 'خالد', sur: 'التجربة', sex: 'M' },
      { x: '@A5@', name: 'هيا', sur: 'المثال', sex: 'F' }, { x: '@A6@', name: 'فيصل', sur: 'التجربة', sex: 'M' }, { x: '@A7@', name: 'لمى', sur: 'التجربة', sex: 'F' },
      { x: '@A8@', name: 'ناصر', sur: 'التجربة', sex: 'M' }, { x: '@A9@', name: 'بدر', sur: 'التجربة', sex: 'M' }, { x: '@A11@', name: 'تركي', sur: 'التجربة', sex: 'M' },
    ], [
      { x: '@G1@', h: '@A1@', c: ['@A2@', '@A3@'] }, { x: '@G2@', h: '@A2@', c: ['@A4@'] }, { x: '@G3@', h: '@A4@', w: '@A5@', c: ['@A6@', '@A7@'] },
      { x: '@G4@', h: '@A3@', c: ['@A8@', '@A11@'] }, { x: '@G5@', h: '@A8@', c: ['@A9@'] },
    ]));
    const up = await ctx.http().post('/api/imports?name=fixed.ged').set('cookie', cookie).set('content-type', 'application/octet-stream').send(Buffer.from(fixed));
    const body = { anchorXref: '@A4@', anchorPersonId: khalid };
    const plan = (await ctx.http().post(`/api/imports/${up.body.id}/plan`).set('cookie', cookie).send(body)).body;
    expect(plan.newPeople.map((x: { xref: string }) => x.xref).sort()).toEqual(['@A11@', '@A5@', '@A7@']);
    await ctx.http().post(`/api/imports/${up.body.id}/commit`).set('cookie', cookie).send(body);
    const pending = (await ctx.http().get('/api/changes/pending').set('cookie', cookie)).body;
    const ans = await ctx.http().post(`/api/changes/${pending[0].id}/answer`).set('cookie', cookie).send({ answer: 'yes' });
    expect(ans.body).toMatchObject({ state: 'applied' });
    expect(await family()).toBe(people + 3); // هيا، لمى، تركي; nobody twice
  });
});

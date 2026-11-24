import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPerson, addRelation } from '../src/persons/persons';
import { tx } from '../src/db/db';
import { KinshipService } from '../src/kinship/kinship.service';
import { ged, g1 } from '@qurba/gedcom';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// GEDCOM branch import (FR-093, GEDCOM-IMPORT.md §6, FR-026). Synthetic files only (D-057).
describe.skipIf(!testUrl)('GEDCOM import', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const upload = (c: string, text: string | Uint8Array, name = 'family.ged') =>
    http().post(`/api/imports?name=${name}`).set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(typeof text === 'string' ? new TextEncoder().encode(text) : text));
  // Fahd's own branch: himself, his wife and their two children, and a second wife's son of his father (a duplicate candidate).
  const fahdFile = ged([
    { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'ريم', sur: 'النموذجي', sex: 'F', birt: '1992' },
    { x: '@I3@', name: 'سعود', sex: 'M', birt: '2015' }, { x: '@I4@', name: 'لمى', sex: 'F', birt: '2018' },
    { x: '@I5@', name: 'عبدالله', sex: 'M', birt: '1960' }, { x: '@I6@', name: 'نورة', sex: 'F', birt: '1993' },
    { x: '@I7@', name: 'مجهول' },
  ], [{ x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I3@', '@I4@'] }, { x: '@F2@', h: '@I5@', c: ['@I1@', '@I6@'] }]);

  it('needs a verified session', async () => {
    expect((await http().post('/api/imports').set('content-type', 'application/octet-stream').send(Buffer.from('x'))).status).toBe(401);
  });

  it('preview writes nothing to the tree and reports counts, problems and possible duplicates', async () => {
    const c = await verified(ctx, 'fahd');
    const persons = (await ctx.pool.query('select count(*)::int as n from person')).rows[0].n;
    const r = await upload(c, fahdFile);
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('preview');
    expect(r.body.counts).toMatchObject({ individuals: 7, men: 3, women: 3, unknownSex: 1, parentLinks: 6, maternalLinks: 2, spouseLinks: 1 });
    expect(r.body.issues.map((i: { code: string; xref: string }) => `${i.code}:${i.xref}`)).toEqual(['no_sex:@I7@']);
    // نورة بنت عبدالله and فهد بن عبدالله exist in the family: offered as «هو نفسه», never merged
    expect(r.body.candidates.map((x: { xref: string; name: string; title: string }) => [x.xref, x.name, x.title]).sort()).toEqual([['@I1@', 'فهد', 'أنت'], ['@I6@', 'نورة', 'أختك']]);
    expect((await ctx.pool.query('select count(*)::int as n from person')).rows[0].n).toBe(persons);
  });

  it('commit: one transaction, one change set; skipped people never guessed; the branch waits for the anchor confirmation', async () => {
    const c = await verified(ctx, 'fahd');
    const id = (await upload(c, fahdFile)).body.id;
    expect((await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({})).body).toEqual({ error: 'anchor_required' });
    const stranger = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null });
    expect((await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: stranger.personId })).body).toEqual({ error: 'anchor_invalid' });
    const r = await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd, same: [{ xref: '@I6@', personId: P().noura }] });
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('committed');
    expect(r.body.result).toEqual({ persons: 6, relations: 7, pendingLinks: 1, skipped: 1, matched: 2, excluded: 0 }); // his father عبدالله and sister نورة are matched with him
    expect((await ctx.pool.query(`select count(*)::int as n from person_name where given = 'مجهول'`)).rows[0].n).toBe(0);
    const recs = await ctx.pool.query(`select legacy_id, source from person_record where import_batch_id = $1 order by legacy_id`, [id]);
    expect(recs.rows.map(x => x.legacy_id)).toEqual(['@I1@', '@I2@', '@I3@', '@I4@', '@I5@', '@I6@']);
    const kin = ctx.app.get(KinshipService);
    const saud = (await ctx.pool.query(`select person_id from person_record where import_batch_id = $1 and legacy_id = '@I3@'`, [id])).rows[0].person_id;
    expect(await kin.connected(P().fahd!, saud)).toBe(false); // pending: grants nothing (FR-026)
    // Fahd is the affected (registered) person: he confirms the anchor; the branch joins his family.
    const pending = (await http().get('/api/changes/pending').set('cookie', c)).body;
    expect(pending.map((p: { targetName: string }) => p.targetName)).toEqual(['فهد']);
    expect((await http().post(`/api/changes/${pending[0].id}/answer`).set('cookie', c).send({ answer: 'yes' })).body).toEqual({ state: 'applied' });
    expect(await kin.connected(P().fahd!, saud)).toBe(true);
    const tree = (await http().get('/api/tree/focus/me').set('cookie', c)).body;
    expect(tree.children.map((k: { name: string; title: string }) => [k.name, k.title])).toEqual([['سعود', 'ابنك'], ['لمى', 'ابنتك']]);
    expect(tree.person.spouses.map((s: { name: string; family: string }) => [s.name, s.family])).toEqual([['ريم', 'النموذجي']]);
  });

  it('owner’s rule: matching him matches his father and grandfather too; one confirmation, no extra questions', async () => {
    const c = await verified(ctx, 'fahd');
    // File: فهد ← عبدالله ← إبراهيم ← زيد. Tree: فهد ← عبدالله ← إبراهيم (no father recorded).
    const file = ged([
      { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'عبدالله', sex: 'M' }, { x: '@I3@', name: 'إبراهيم', sex: 'M', deat: true },
      { x: '@I4@', name: 'زيد', sex: 'M', deat: true }, { x: '@I5@', name: 'سعود', sex: 'M', birt: '2015' },
    ], [{ x: '@F1@', h: '@I2@', c: ['@I1@'] }, { x: '@F2@', h: '@I3@', c: ['@I2@'] }, { x: '@F3@', h: '@I4@', c: ['@I3@'] }, { x: '@F4@', h: '@I1@', c: ['@I5@'] }]);
    const id = (await upload(c, file)).body.id;
    const r = await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd, same: [{ xref: '@I2@', personId: P().abdullah }] });
    expect(r.body.state).toBe('committed');
    const links = (await ctx.pool.query(`select pr.legacy_id, l.to_person_id, l.change_set_id from identity_link l join person_record pr on pr.id = l.record_id where pr.import_batch_id = $1 order by pr.legacy_id`, [id])).rows;
    expect(links.map(l => [l.legacy_id, l.to_person_id])).toEqual([['@I1@', P().fahd], ['@I2@', P().abdullah], ['@I3@', P().founder]]); // stops at زيد
    expect(new Set(links.map(l => l.change_set_id)).size).toBe(1); // one change, one confirmation
    const pending = (await http().get('/api/changes/pending').set('cookie', c)).body;
    expect(pending).toHaveLength(1);
    // Owner's review: the confirmation says who asked, from which file, and every pair with its lineage.
    expect(pending[0]).toMatchObject({ authorNasab: 'فهد بن عبدالله بن إبراهيم الاصطناعي', source: { file: 'family.ged' } });
    expect(pending[0].links.map((l: { file: string; tree: string }) => [l.file, l.tree])).toEqual([
      ['فهد بن عبدالله بن إبراهيم بن زيد الاصطناعي', 'فهد بن عبدالله بن إبراهيم الاصطناعي'],
      ['عبدالله بن إبراهيم بن زيد الاصطناعي', 'عبدالله بن إبراهيم الاصطناعي'],
      ['إبراهيم بن زيد الاصطناعي', 'إبراهيم الاصطناعي'],
    ]);
    expect((await http().post(`/api/changes/${pending[0].id}/answer`).set('cookie', c).send({ answer: 'yes' })).body).toEqual({ state: 'applied' });
    const kin = ctx.app.get(KinshipService);
    const eng = (await kin.engineFor(P().fahd!))!;
    expect(eng.parents(P().fahd!).filter(x => eng.male(x))).toEqual([P().abdullah]); // still one father, not two
    expect(eng.parents(P().abdullah!).filter(x => eng.male(x))).toEqual([P().founder]);
    const zaid = (await ctx.pool.query(`select person_id from person_record where import_batch_id = $1 and legacy_id = '@I4@'`, [id])).rows[0].person_id;
    expect(eng.parents(P().founder!)).toEqual([zaid]); // the file adds إبراهيم's father زيد
    // Owner's report: the family page shows the furthest ancestor, زيد, and counts the linked people once.
    const fam = (await ctx.pool.query(`select id from kin_group where kind = 'family' and name = 'الاصطناعي'`)).rows[0].id;
    expect((await http().get(`/api/groups/${fam}`).set('cookie', c)).body).toMatchObject({ founder: { name: 'زيد' }, generations: 5 });
    // Undo restores the tree exactly.
    const rb = (await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true })).body;
    expect(rb.state).toBe('rolled_back');
    const e2 = (await kin.engineFor(P().fahd!))!;
    expect(e2.parents(P().founder!)).toEqual([]);
    expect(e2.children(P().fahd!)).toEqual([]);
  });

  it('owner’s review: importing an updated file links who already exists and adds only what is new', async () => {
    const c = await verified(ctx, 'fahd');
    // First file: فهد with his father, his wife and a son.
    const v1 = ged([{ x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'عبدالله', sex: 'M' }, { x: '@I3@', name: 'ريم', sex: 'F' }, { x: '@I4@', name: 'سعود', sex: 'M', birt: '2015' }],
      [{ x: '@F1@', h: '@I2@', c: ['@I1@'] }, { x: '@F2@', h: '@I1@', w: '@I3@', c: ['@I4@'] }]);
    const id1 = (await upload(c, v1, 'v1.ged')).body.id;
    await http().post(`/api/imports/${id1}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd });
    const p1 = (await http().get('/api/changes/pending').set('cookie', c)).body[0];
    await http().post(`/api/changes/${p1.id}/answer`).set('cookie', c).send({ answer: 'yes' });
    const count = async () => (await ctx.pool.query(`select count(*)::int as n from person p where p.component_id = (select component_id from person where id = $1)`, [P().fahd])).rows[0].n as number;
    const before = await count();
    // Updated export: the same people plus a new daughter لمى and a grandson under سعود.
    const v2 = ged([{ x: '@X1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@X2@', name: 'عبدالله', sex: 'M' }, { x: '@X3@', name: 'ريم', sex: 'F' }, { x: '@X4@', name: 'سعود', sex: 'M', birt: '2015' },
      { x: '@X5@', name: 'لمى', sex: 'F', birt: '2018' }, { x: '@X6@', name: 'خالد', sex: 'M', birt: '2040' }],
      [{ x: '@G1@', h: '@X2@', c: ['@X1@'] }, { x: '@G2@', h: '@X1@', w: '@X3@', c: ['@X4@', '@X5@'] }, { x: '@G3@', h: '@X4@', c: ['@X6@'] }]);
    const id2 = (await upload(c, v2, 'v2.ged')).body.id;
    const r = await http().post(`/api/imports/${id2}/commit`).set('cookie', c).send({ anchorXref: '@X1@', anchorPersonId: P().fahd });
    expect(r.body.result).toMatchObject({ persons: 6, matched: 3 }); // عبدالله، ريم، سعود (and فهد himself)
    const p2 = (await http().get('/api/changes/pending').set('cookie', c)).body;
    expect(p2).toHaveLength(1);
    expect(p2[0].links).toHaveLength(4);
    await http().post(`/api/changes/${p2[0].id}/answer`).set('cookie', c).send({ answer: 'yes' });
    expect(await count()).toBe(before + 2); // only لمى and خالد are new in the family
    const kin = ctx.app.get(KinshipService);
    const e = (await kin.engineFor(P().fahd!))!;
    expect(e.children(P().fahd!)).toHaveLength(2); // سعود once, لمى
    expect(e.marriages(P().fahd!)).toHaveLength(1); // ريم once
  });

  it('owner, 2026-11-17: four agreeing names are linked without asking; fewer are asked; «لا تضفه» leaves one out', async () => {
    const c = await verified(ctx, 'fahd');
    // The file holds فهد (the anchor) and, apart from him, سلمان بن خالد بن سعد بن إبراهيم (four names agree with the tree)
    // and نورة بنت عبدالله (two names agree: asked).
    const file = ged([
      { x: '@I1@', name: 'فهد', sex: 'M' }, { x: '@I2@', name: 'عبدالله', sex: 'M' },
      { x: '@S1@', name: 'سلمان', sex: 'M' }, { x: '@S2@', name: 'خالد', sex: 'M' }, { x: '@S3@', name: 'سعد', sex: 'M' }, { x: '@S4@', name: 'إبراهيم', sex: 'M' },
      { x: '@S5@', name: 'ريان', sex: 'M' }, { x: '@N1@', name: 'نورة', sex: 'F' }, { x: '@N2@', name: 'عبدالله', sex: 'M' }, { x: '@Z1@', name: 'زائد', sex: 'M' },
    ], [{ x: '@F1@', h: '@I2@', c: ['@I1@'] }, { x: '@F2@', h: '@S2@', c: ['@S1@'] }, { x: '@F3@', h: '@S3@', c: ['@S2@'] }, { x: '@F4@', h: '@S4@', c: ['@S3@'] },
      { x: '@F5@', h: '@S1@', c: ['@S5@'] }, { x: '@F6@', h: '@N2@', c: ['@N1@'] }, { x: '@F7@', h: '@I1@', c: ['@Z1@'] }]);
    const id = (await upload(c, file)).body.id;
    const plan = (await http().post(`/api/imports/${id}/plan`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd, skip: ['@Z1@'] })).body;
    expect(plan.ask.map((x: { xref: string }) => x.xref)).toEqual(['@N1@']);
    expect(plan.auto).toBeGreaterThanOrEqual(1);
    expect(plan.left.map((x: { nasab: string }) => x.nasab.replace(' الاصطناعي', ''))).toEqual(['زائد بن فهد بن عبدالله']);
    expect(plan.newPeople.map((x: { nasab: string }) => x.nasab.replace(' الاصطناعي', ''))).toContain('ريان بن سلمان بن خالد بن سعد بن إبراهيم');
    await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd, skip: ['@Z1@'] });
    // سلمان and his fathers ride on the one confirmation of the anchor; زائد was not added.
    const pending = (await http().get('/api/changes/pending').set('cookie', c)).body;
    expect(pending).toHaveLength(1);
    expect(pending[0].links.map((l: { tree: string }) => l.tree.replace(' الاصطناعي', ''))).toEqual(expect.arrayContaining(['سلمان بن خالد بن سعد بن إبراهيم']));
    expect((await ctx.pool.query(`select count(*)::int as n from person_record where import_batch_id = $1 and legacy_id = '@Z1@'`, [id])).rows[0].n).toBe(0);
  });

  it('D-106: the plan before the commit says who is already there, who is new, who stays apart and who is left out; the file search says where each one went', async () => {
    const c = await verified(ctx, 'fahd');
    const v1 = ged([{ x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'عبدالله', sex: 'M' }, { x: '@I3@', name: 'ريم', sex: 'F' }, { x: '@I4@', name: 'سعود', sex: 'M', birt: '2015' }],
      [{ x: '@F1@', h: '@I2@', c: ['@I1@'] }, { x: '@F2@', h: '@I1@', w: '@I3@', c: ['@I4@'] }]);
    const id1 = (await upload(c, v1, 'v1.ged')).body.id;
    await http().post(`/api/imports/${id1}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd });
    // Before the first import is confirmed, a new import is told its people are not in the tree yet.
    const v2 = ged([{ x: '@X1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@X2@', name: 'عبدالله', sex: 'M' }, { x: '@X3@', name: 'ريم', sex: 'F' }, { x: '@X4@', name: 'سعود', sex: 'M', birt: '2015' },
      { x: '@X5@', name: 'لمى', sex: 'F', birt: '2018' }, { x: '@X6@', name: 'خالد', sex: 'M' },
      { x: '@X7@', name: 'صالح' }, { x: '@X8@', name: 'عبدالعزيز', sex: 'M' }, { x: '@X9@', name: 'منيرة' }, { x: '@X10@', name: 'مجهول' }],
      [{ x: '@G1@', h: '@X2@', c: ['@X1@'] }, { x: '@G2@', h: '@X1@', w: '@X3@', c: ['@X4@', '@X5@'] }, { x: '@G3@', h: '@X4@', c: ['@X6@'] },
        // صالح and منيرة have no SEX: the family says husband and wife. Their son is not connected to فهد in the file.
        { x: '@G4@', h: '@X7@', w: '@X9@', c: ['@X8@'] }]);
    const id2 = (await upload(c, v2, 'v2.ged')).body.id;
    const preview = (await http().get(`/api/imports/${id2}`).set('cookie', c)).body;
    expect(preview.issues.map((i: { code: string; xref: string }) => `${i.code}:${i.xref}`).sort()).toEqual(['no_sex:@X10@', 'sex_from_family:@X7@', 'sex_from_family:@X9@']);
    const early = (await http().post(`/api/imports/${id2}/plan`).set('cookie', c).send({ anchorXref: '@X1@', anchorPersonId: P().fahd })).body;
    expect(early.earlierPending).toBe(true);
    const p1 = (await http().get('/api/changes/pending').set('cookie', c)).body[0];
    await http().post(`/api/changes/${p1.id}/answer`).set('cookie', c).send({ answer: 'yes' });
    const plan = (await http().post(`/api/imports/${id2}/plan`).set('cookie', c).send({ anchorXref: '@X1@', anchorPersonId: P().fahd })).body;
    expect(plan.earlierPending).toBe(false);
    expect(plan.matched).toBe(4); // فهد، عبدالله، ريم، سعود: not added again
    expect(plan.newPeople.map((x: { nasab: string }) => x.nasab.replace(' الاصطناعي', ''))).toEqual(['لمى بنت فهد بن عبدالله', 'خالد بن سعود بن فهد بن عبدالله']);
    expect(plan.unconnected.map((x: { nasab: string }) => x.nasab.replace(' الاصطناعي', '')).sort()).toEqual(['صالح', 'عبدالعزيز بن صالح', 'منيرة'].sort());
    expect(plan.skipped.map((x: { nasab: string }) => x.nasab.replace(' الاصطناعي', ''))).toEqual(['مجهول']);
    // Nobody the walk settled is asked about.
    expect(plan.ask.filter((x: { xref: string }) => ['@X1@', '@X2@', '@X3@', '@X4@'].includes(x.xref))).toEqual([]);
    expect((await http().post(`/api/imports/${id2}/plan`).set('cookie', c).send({ anchorXref: '@X1@' })).body).toEqual({ error: 'anchor_invalid' });
    await http().post(`/api/imports/${id2}/commit`).set('cookie', c).send({ anchorXref: '@X1@', anchorPersonId: P().fahd });
    const where = async (q: string) => (await http().get(`/api/imports/${id2}/people?q=${encodeURIComponent(q)}`).set('cookie', c)).body.map((x: { nasab: string; status: string }) => [x.nasab.replace(' الاصطناعي', ''), x.status]);
    expect(await where('لمى')).toEqual([['لمى بنت فهد بن عبدالله', 'pending']]);
    expect(await where('عبدالعزيز صالح')).toEqual([['عبدالعزيز بن صالح', 'excluded']]); // D-152: no tie to the family, not imported
    expect(await where('مجهول')).toEqual([['مجهول', 'skipped']]);
    const p2 = (await http().get('/api/changes/pending').set('cookie', c)).body[0];
    await http().post(`/api/changes/${p2.id}/answer`).set('cookie', c).send({ answer: 'yes' });
    expect(await where('لمى')).toEqual([['لمى بنت فهد بن عبدالله', 'added']]);
    expect(await where('سعود')).toEqual([['سعود بن فهد بن عبدالله', 'linked']]);
  });

  it('owner’s review: people without a family name take their father’s; names compare normalised; the family page counts them', async () => {
    const c = await verified(ctx, 'fahd');
    const group = async () => (await http().get('/api/groups/mine').set('cookie', c)).body.find((x: { kind: string }) => x.kind === 'family').id as string;
    const g = await group();
    const total = async () => (await http().get(`/api/groups/${g}`).set('cookie', c)).body.stats.total as number;
    const before = await total();
    // «الاصطناعيّ» with a shadda; the son has no family name in the file.
    const file = ged([{ x: '@I1@', name: 'فهد', sur: 'الاصطناعيّ', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'مازن', sur: '', sex: 'M', birt: '2016' }],
      [{ x: '@F1@', h: '@I1@', c: ['@I2@'] }]);
    const id = (await upload(c, file, 's.ged')).body.id;
    await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd });
    const pend = (await http().get('/api/changes/pending').set('cookie', c)).body;
    await http().post(`/api/changes/${pend[0].id}/answer`).set('cookie', c).send({ answer: 'yes' });
    expect(await total()).toBe(before + 1); // مازن counts in آل الاصطناعي
    expect((await ctx.pool.query(`select count(*)::int as n from kin_group where kind = 'family' and name = 'الاصطناعيّ'`)).rows[0].n).toBe(0); // no second group
  });

  it('G9: «هو نفسه» for an unregistered relative needs two close verified relatives; one «لا» rejects', async () => {
    const c = await verified(ctx, 'fahd');
    // In this file عبدالله (I5) is نورة's father only, so he is not implied by the anchor فهد and needs his own «هو نفسه».
    const g9File = fahdFile.replace('1 HUSB @I5@\n1 CHIL @I1@\n1 CHIL @I6@', '1 HUSB @I5@\n1 CHIL @I6@');
    expect(g9File).not.toBe(fahdFile);
    const id = (await upload(c, g9File)).body.id;
    // map the file's عبدالله (I5) to the tree's عبدالله (unregistered): confirmers are his close registered relatives except the author
    await ctx.pool.query(`insert into import_candidate (batch_id, xref, person_id) values ($1, '@I5@', $2)`, [id, P().abdullah]);
    await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd, same: [{ xref: '@I5@', personId: P().abdullah }] });
    const cn = await verified(ctx, 'noura');   // joins after the commit: still asked (pending changes are computed, not only from old inbox notes)
    const ck = await verified(ctx, 'salman', 'خالد'); // degree 4 from عبدالله: a close relative too
    const mine = (await http().get('/api/changes/pending').set('cookie', c)).body;
    expect(mine.map((p: { targetName: string }) => p.targetName)).toEqual(['فهد']); // the author never confirms the change about his father
    const ch = (await ctx.pool.query(`select change_set_id from identity_link where to_person_id = $1`, [P().abdullah])).rows[0].change_set_id;
    expect((await http().post(`/api/changes/${ch}/answer`).set('cookie', c).send({ answer: 'yes' })).status).toBe(403);
    expect((await http().get('/api/changes/pending').set('cookie', cn)).body.map((p: { targetName: string; required: number }) => [p.targetName, p.required])).toEqual([['عبدالله', 2]]);
    expect((await http().post(`/api/changes/${ch}/answer`).set('cookie', cn).send({ answer: 'yes' })).body).toEqual({ state: 'pending' });
    expect((await http().post(`/api/changes/${ch}/answer`).set('cookie', ck).send({ answer: 'yes' })).body).toEqual({ state: 'applied' });
    const rec = (await ctx.pool.query(`select person_id from person_record where import_batch_id = $1 and legacy_id = '@I5@'`, [id])).rows[0].person_id;
    expect(rec).toBe(P().abdullah); // the imported record now points at the existing person; nothing was merged or deleted
  });

  it('one «لا» rejects a pending link', async () => {
    const c = await verified(ctx, 'fahd');
    const id = (await upload(c, fahdFile)).body.id;
    await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I5@', anchorPersonId: P().abdullah });
    const cn = await verified(ctx, 'noura');
    const ch = (await http().get('/api/changes/pending').set('cookie', cn)).body[0].id;
    expect((await http().post(`/api/changes/${ch}/answer`).set('cookie', cn).send({ answer: 'no' })).body).toEqual({ state: 'rejected' });
    expect((await ctx.pool.query(`select state from identity_link where change_set_id = $1`, [ch])).rows[0].state).toBe('rejected');
  });

  it('G10: a failure in the middle of the commit leaves no rows from the batch', async () => {
    const c = await verified(ctx, 'fahd');
    const id = (await upload(c, fahdFile)).body.id;
    await ctx.pool.query(`create function boom() returns trigger language plpgsql as $$ begin if new.legacy_id = '@I4@' then raise exception 'injected'; end if; return new; end $$;
                          create trigger boom before insert on person_record for each row execute function boom();`);
    try {
      const before = (await ctx.pool.query('select count(*)::int as n from person')).rows[0].n;
      const r = await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd });
      expect(r.status).toBe(500);
      expect((await ctx.pool.query('select count(*)::int as n from person')).rows[0].n).toBe(before);
      expect((await ctx.pool.query(`select state from import_batch where id = $1`, [id])).rows[0].state).toBe('preview');
      expect((await ctx.pool.query(`select count(*)::int as n from change_set where kind = 'gedcom_import'`)).rows[0].n).toBe(0);
    } finally { await ctx.pool.query('drop trigger boom on person_record; drop function boom();'); }
  });

  it('G11 / D-152: rollback restores the tree exactly; after later edits it asks first, then removes them too', async () => {
    const c = await verified(ctx, 'fahd');
    const snapshot = async () => (await ctx.pool.query(`select (select count(*) from person) p, (select count(*) from relation) r, (select count(*) from person_record) pr, (select string_agg(id::text || coalesce(component_id::text,''), ',' order by id) from person where id = any($1::uuid[])) comp`, [Object.values(P())])).rows[0];
    const before = await snapshot();
    const id = (await upload(c, fahdFile)).body.id;
    await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd });
    const ch = (await http().get('/api/changes/pending').set('cookie', c)).body[0].id;
    await http().post(`/api/changes/${ch}/answer`).set('cookie', c).send({ answer: 'yes' });
    // someone adds a child under an imported person (a dependent edit)
    const saudRec = (await ctx.pool.query(`select id from person_record where import_batch_id = $1 and legacy_id = '@I3@'`, [id])).rows[0].id;
    const kid = await createPerson(ctx.pool, { name: { given: 'حفيد' }, gender: 'm', life: 'alive', createdBy: null });
    await tx(ctx.pool, async t => { await addRelation(t, 'PARENT_OF', saudRec, kid.recordId, 'confirmed', ctx.demo.inviterAccountId, null); });
    // A later edit of a fact, or a biography, counts too.
    const saud = (await ctx.pool.query('select person_id from person_record where id = $1', [saudRec])).rows[0].person_id;
    await http().put(`/api/persons/${saud}/bio`).set('cookie', c).send({ body: 'سيرة', reason: 'أول سيرة' });
    // D-152: always possible; it asks first, with what will go.
    const ask = await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({});
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({ error: 'confirm_needed', count: 2, detail: { links: 1, data: 1, kept: 0 } });
    expect((await ctx.pool.query('select count(*)::int as n from relation where to_record = $1', [kid.recordId])).rows[0].n).toBe(1);
    // Confirmed: everything the file brought goes, with the edits on its people; the tree is as before.
    const done = await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true });
    expect(done.body.state).toBe('rolled_back');
    expect((await ctx.pool.query('select count(*)::int as n from relation where to_record = $1', [kid.recordId])).rows[0].n).toBe(0);
    expect((await ctx.pool.query('select count(*)::int as n from knowledge_page where person_id = $1', [saud])).rows[0].n).toBe(0);
    for (const t of ['person_name', 'membership', 'person_record']) await ctx.pool.query(`delete from ${t} where person_id = $1`, [kid.personId]);
    await ctx.pool.query('delete from person where id = $1', [kid.personId]);
    const after = await snapshot();
    expect({ p: after.p, r: after.r, pr: after.pr }).toEqual({ p: before.p, r: before.r, pr: before.pr });
    const kin = ctx.app.get(KinshipService);
    expect(await kin.connected(P().fahd!, P().salman!)).toBe(true);
    expect((await http().get('/api/tree/focus/me').set('cookie', c)).body.children).toEqual([]);
  });

  it('G12: the same file cannot be committed twice into the same family', async () => {
    const c = await verified(ctx, 'fahd');
    const a = (await upload(c, fahdFile)).body.id;
    await http().post(`/api/imports/${a}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd });
    const b = (await upload(c, fahdFile)).body.id;
    expect((await http().post(`/api/imports/${b}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd })).body).toEqual({ error: 'already_imported' });
  });

  it('G13: duplicate search never reveals people outside his verified family', async () => {
    const c = await verified(ctx, 'fahd');
    // a hidden family with the same names (عبدالله → نورة) in another component
    const f = await createPerson(ctx.pool, { name: { given: 'عبدالله' }, gender: 'm', life: 'alive', createdBy: null });
    const n = await createPerson(ctx.pool, { name: { given: 'نورة' }, gender: 'f', life: 'alive', createdBy: null });
    await tx(ctx.pool, async t => { await addRelation(t, 'PARENT_OF', f.recordId, n.recordId, 'confirmed', null, null); });
    const r = await upload(c, fahdFile);
    expect(r.body.candidates.map((x: { personId: string }) => x.personId)).not.toContain(n.personId);
    const forged = await http().post(`/api/imports/${r.body.id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd, same: [{ xref: '@I6@', personId: n.personId }] });
    expect(forged.body.result.pendingLinks).toBe(1); // a forged «هو نفسه» to a hidden person is ignored
  });

  it('one import at a time, ten a day (owner’s review); refused files explain themselves; other members never see the batch', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await upload(c, ged([], [], { vers: '4.0' }))).body).toMatchObject({ error: 'gedcom_version' });
    expect((await upload(c, '0 HEAD\n1 CHAR ANSEL\n')).body).toMatchObject({ error: 'gedcom_ansel' });
    const a = (await upload(c, g1().text)).body.id;
    expect((await upload(c, g1().text)).body).toMatchObject({ error: 'import_running', id: a });
    const cn = await verified(ctx, 'noura');
    expect((await http().get(`/api/imports/${a}`).set('cookie', cn)).status).toBe(404);
    await http().delete(`/api/imports/${a}`).set('cookie', c);
    for (let i = 0; i < 9; i++) { const b = (await upload(c, g1().text)).body.id; await http().delete(`/api/imports/${b}`).set('cookie', c); }
    expect((await upload(c, g1().text)).status).toBe(429); // the two refused files did not count; ten accepted uploads did
  });

  it('G4: an ANSI file must have its Arabic sample confirmed before commit', async () => {
    const c = await verified(ctx, 'fahd');
    const head = '0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR ANSI\n0 @I1@ INDI\n1 NAME ';
    const bytes = new Uint8Array([...new TextEncoder().encode(head), 0xdd, 0xe5, 0xcf, ...new TextEncoder().encode(' /X/\n1 SEX M\n0 TRLR')]);
    const r = await upload(c, bytes);
    expect(r.body).toMatchObject({ encoding: 'windows-1256', needsConfirmation: true, encodingConfirmed: false, sample: ['فهد X'] });
    expect((await http().post(`/api/imports/${r.body.id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd })).body).toEqual({ error: 'encoding_unconfirmed' });
    expect((await http().post(`/api/imports/${r.body.id}/encoding`).set('cookie', c).send({ ok: true })).body.encodingConfirmed).toBe(true);
    expect((await http().post(`/api/imports/${r.body.id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: P().fahd })).body.state).toBe('committed');
  });
});

describe.skipIf(!testUrl)('import groups stay inside one family (security review #3)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('a family created elsewhere with the same name never receives another family’s imported people', async () => {
    const outsider = await ctx.http().post('/api/join/start').send({ family: 'النموذجي', noTribe: true, gender: 'm', name: { given: 'دخيل', father: 'مجهول' } });
    expect(outsider.status).toBe(200);
    const c = await verified(ctx, 'fahd');
    const file = ged([{ x: '@I1@', name: 'فهد', sex: 'M' }, { x: '@I2@', name: 'ريم', sur: 'النموذجي', sex: 'F' }], [{ x: '@F1@', h: '@I1@', w: '@I2@', c: [] }]);
    const id = (await ctx.http().post('/api/imports?name=f.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(file))).body.id;
    await ctx.http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ anchorXref: '@I1@', anchorPersonId: ctx.demo.persons.fahd });
    const groups = await ctx.pool.query(`select g.id, count(m.person_id)::int as n from kin_group g join membership m on m.group_id = g.id where g.name = 'النموذجي' group by g.id`);
    // Only the outsider's group (he and his father). Owner's note of 2026-11-24: the imported wife married in, so she joins
    // no family group by the import; her family is linked later from her editor (D-171). Never the outsider's group.
    expect(groups.rows.map(r => r.n).sort()).toEqual([2]);
    const wife = await ctx.pool.query(`select n.family, (select count(*)::int from membership m where m.person_id = p.id) as groups from person p join person_name n on n.person_id = p.id join person_record pr on pr.person_id = p.id where pr.import_batch_id = $1 and pr.legacy_id = '@I2@'`, [id]);
    expect(wife.rows[0]).toEqual({ family: 'النموذجي', groups: 0 });
  });
});

// «من أنت في هذا الملف؟»: two people with the same three-part name are told apart by the lineage, and the whole file is
// searched, not only its first people (owner's report 2026-11-13).
describe.skipIf(!testUrl)('choosing the anchor in a large file', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('shows the lineage up to the fifth father and flags people who share a three-part name', async () => {
    const c = await verified(ctx, 'fahd');
    // 2,500 filler people first, then two lines: بدر بن محمد بن عبدالله بن سعد / … بن ناصر.
    const ps = Array.from({ length: 2500 }, (_, i) => ({ x: `@P${i}@`, name: `شخص${'ا'.repeat(i % 7)}`, sex: 'M' as const }));
    const line = (k: string, top: string) => [
      { x: `@${k}4@`, name: top, sex: 'M' as const }, { x: `@${k}3@`, name: 'عبدالله', sex: 'M' as const },
      { x: `@${k}2@`, name: 'محمد', sex: 'M' as const }, { x: `@${k}1@`, name: 'بدر', sur: 'الاختبار', sex: 'M' as const, birt: k === 'A' ? '1980' : '1995' },
    ];
    const fams = (k: string) => [{ x: `@F${k}3@`, h: `@${k}4@`, c: [`@${k}3@`] }, { x: `@F${k}2@`, h: `@${k}3@`, c: [`@${k}2@`] }, { x: `@F${k}1@`, h: `@${k}2@`, c: [`@${k}1@`] }];
    const file = ged([...ps, ...line('A', 'سعد'), ...line('B', 'ناصر')], [...fams('A'), ...fams('B')]);
    const id = (await ctx.http().post('/api/imports?name=big.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(file)))).body.id;
    const find = async (q: string) => (await ctx.http().get(`/api/imports/${id}/people`).query({ q }).set('cookie', c)).body;
    const both = await find('بدر');
    expect(both.map((x: { nasab: string; birthYear: number; sameName: number }) => [x.nasab, x.birthYear, x.sameName])).toEqual([
      ['بدر بن محمد بن عبدالله بن سعد الاختبار', 1980, 1],
      ['بدر بن محمد بن عبدالله بن ناصر الاختبار', 1995, 1],
    ]);
    expect((await find('بدر بن محمد عبدالله ناصر')).map((x: { xref: string }) => x.xref)).toEqual(['@B1@']);
    expect((await find('بدر محمد عبدالله سعد')).map((x: { xref: string }) => x.xref)).toEqual(['@A1@']);
    expect(await find('بدر سعد')).toEqual([]); // by position: سعد is not his father
    expect(await find('غير موجود')).toEqual([]);
    expect((await find('')).length).toBe(40);
    // The two بدر differ at the 4th name: not possible duplicates (D-097).
    const pv = (await ctx.http().get(`/api/imports/${id}`).set('cookie', c)).body;
    expect(pv.inFileDuplicates.filter((d: { a: { name: string } }) => d.a.name.startsWith('بدر'))).toEqual([]);
    // Only the uploader can search his file.
    const other = await verified(ctx, 'noura');
    expect((await ctx.http().get(`/api/imports/${id}/people`).set('cookie', other)).status).toBe(404);
  });
});

describe.skipIf(!testUrl)('possible duplicates inside the file (D-097)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('are shown with their full lineage', async () => {
    const c = await verified(ctx, 'fahd');
    const line = (k: string) => ['بدر', 'محمد', 'سعد'].map((n, i) => ({ x: `@${k}${i}@`, name: n, sur: 'التجربة', sex: 'M' as const }));
    const fams = (k: string) => [0, 1].map(i => ({ x: `@F${k}${i}@`, h: `@${k}${i + 1}@`, c: [`@${k}${i}@`] }));
    const file = ged([...line('A'), ...line('B')], [...fams('A'), ...fams('B')]);
    const pv = (await ctx.http().post('/api/imports?name=d.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(file)))).body;
    expect(pv.inFileDuplicates).toEqual([
      { a: { xref: '@A0@', name: 'بدر بن محمد بن سعد التجربة' }, b: { xref: '@B0@', name: 'بدر بن محمد بن سعد التجربة' } },
      { a: { xref: '@A1@', name: 'محمد بن سعد التجربة' }, b: { xref: '@B1@', name: 'محمد بن سعد التجربة' } },
    ]);
  });

  it('«هو نفسه» against the tree needs every name to agree where both lines have one', async () => {
    const c = await verified(ctx, 'fahd');
    const up = async (gf: string) => (await ctx.http().post('/api/imports?name=x.ged').set('cookie', c).set('content-type', 'application/octet-stream')
      .send(Buffer.from(new TextEncoder().encode(ged([{ x: '@I1@', name: 'نورة', sex: 'F' }, { x: '@I2@', name: 'عبدالله', sex: 'M' }, { x: '@I3@', name: gf, sex: 'M' }],
        [{ x: '@F1@', h: '@I2@', c: ['@I1@'] }, { x: '@F2@', h: '@I3@', c: ['@I2@'] }]))))).body;
    const differs = await up('زيد'); // tree: نورة بنت عبدالله بن إبراهيم
    expect(differs.candidates.map((x: { xref: string }) => x.xref)).not.toContain('@I1@');
    await ctx.http().delete(`/api/imports/${differs.id}`).set('cookie', c);
    const agrees = await up('إبراهيم');
    expect(agrees.candidates.map((x: { xref: string }) => x.xref)).toContain('@I1@');
    // Both sides with the full lineage (owner's report: «علي بن صالح» alone could not be decided).
    expect(agrees.candidates.find((x: { xref: string }) => x.xref === '@I1@')).toMatchObject({ fileNasab: 'نورة بنت عبدالله بن إبراهيم الاصطناعي', nasab: 'نورة بنت عبدالله بن إبراهيم' });
  });
});

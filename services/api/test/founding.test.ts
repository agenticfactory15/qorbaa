import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { foundingCheck, foundingImport, foundingInvite, foundingList, foundingRollback } from '../src/imports/founding';
import { templateXlsx } from '../src/imports/table';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Founding import by the operator (FR-016, GEDCOM-IMPORT.md §1, SOLUTION-ARCHITECTURE.md §5.10). Synthetic file only (D-057).
describe.skipIf(!testUrl)('founding import', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const enc = (s: string) => new TextEncoder().encode(s);
  // Three generations of «آل الاختبار», a second wife who was divorced, one person without sex (skipped), one deceased
  // grandfather, and an unconnected cousin's line (a second tree in the file). The surname matches no demo family.
  const file = enc(ged([
    { x: '@I1@', name: 'إبراهيم', sur: 'الاختبار', sex: 'M', birt: '1900', deat: true },
    { x: '@I2@', name: 'حصة', sur: 'الاختبار', sex: 'F', birt: '1905', deat: true },
    { x: '@I3@', name: 'محمد', sur: 'الاختبار', sex: 'M', birt: '1950' },
    { x: '@I4@', name: 'منيرة', sur: 'السابق', sex: 'F', birt: '1955' },
    { x: '@I5@', name: 'سارة', sur: 'الثانية', sex: 'F', birt: '1958' },
    { x: '@I6@', name: 'خالد', sur: 'الاختبار', sex: 'M', birt: '1980' },
    { x: '@I7@', name: 'ريم', sur: 'الاختبار', sex: 'F', birt: '1985' },
    { x: '@I8@', name: 'مجهول', sur: 'الاختبار' },
    { x: '@I9@', name: 'ناصر', sur: 'البعيد', sex: 'M', birt: '1940' },
    { x: '@I10@', name: 'بدر', sur: 'البعيد', sex: 'M', birt: '1970' },
  ], [
    { x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I3@'] },
    { x: '@F2@', h: '@I3@', w: '@I4@', c: ['@I6@', '@I7@', '@I8@'] },
    { x: '@F3@', h: '@I3@', w: '@I5@', c: [], div: true },
    { x: '@F4@', h: '@I9@', c: ['@I10@'] },
  ]));
  const count = async (t: string) => (await ctx.pool.query(`select count(*)::int as n from ${t}`)).rows[0].n as number;
  const snapshot = async () => Promise.all(['person', 'person_record', 'relation', 'kin_group', 'kin_graph', 'import_batch', 'change_set', 'marriage_event'].map(count));

  it('check reads the file only: counts, issues and nothing in the database', async () => {
    const before = await snapshot();
    const r = foundingCheck(file, 'family.ged');
    expect(r.state).toBe('checked');
    expect(r.counts).toMatchObject({ individuals: 10, unknownSex: 1 });
    expect(r.issues.map(i => [i.code, i.count])).toEqual([['no_sex', 1]]);
    expect(r.blocking).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it('trial writes, reconciles 100 % and leaves nothing behind', async () => {
    const before = await snapshot();
    const r = await foundingImport(ctx.pool, file, { fileName: 'family.ged', mode: 'trial', encodingConfirmed: false });
    expect(r.state).toBe('trial');
    expect(r.reconciliation).toMatchObject({
      ok: true, mismatches: [], trees: 3, // the line of ناصر, and سارة (divorced, no children: an ended marriage does not join families)
      expected: { persons: 9, parentLinks: 7, spouseLinks: 3, divorces: 1, skipped: 1, linksToSkipped: 2 },
      written: { persons: 9, names: 9, parentLinks: 7, spouseLinks: 3, divorces: 1 },
    });
    expect(r.batchId).toBeNull();
    expect(await snapshot()).toEqual(before);
  });

  it('commit makes a new tree with no anchor, keeps the xref, and never takes the same file twice', async () => {
    const r = await foundingImport(ctx.pool, file, { fileName: 'family.ged', mode: 'commit', encodingConfirmed: false, tribe: 'بني المثال' });
    // D-102: the founded family belongs to the tribe given.
    expect((await ctx.pool.query(`select t.name from kin_group g join kin_group t on t.id = g.parent_group_id where g.kind = 'family' and g.name = 'الاختبار'`)).rows).toEqual([{ name: 'بني المثال' }]);
    expect(r.state).toBe('committed');
    const id = r.batchId!;
    const recs = (await ctx.pool.query(`select pr.legacy_id, p.component_id, p.life_status, p.account_id from person_record pr join person p on p.id = pr.person_id where pr.import_batch_id = $1 order by pr.legacy_id`, [id])).rows;
    // Sorted here, not by the database: the order of '@I10@' and '@I1@' depends on the collation (C locally, en_US in CI).
    expect(recs.map(x => x.legacy_id).sort()).toEqual(['@I10@', '@I1@', '@I2@', '@I3@', '@I4@', '@I5@', '@I6@', '@I7@', '@I9@'].sort());
    expect(recs.every(x => x.account_id === null)).toBe(true);
    expect(recs.find(x => x.legacy_id === '@I1@')!.life_status).toBe('deceased');
    // Its own trees, unconnected to the demo family: no identity link, nothing pending.
    const demoComp = (await ctx.pool.query('select component_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].component_id;
    expect(new Set(recs.map(x => x.component_id)).size).toBe(3);
    expect(recs.some(x => x.component_id === demoComp)).toBe(false);
    expect(await count(`identity_link where record_id in (select id from person_record where import_batch_id = '${id}')`)).toBe(0);
    expect((await ctx.pool.query(`select kind, state, change_set_id is not null as cs from import_batch where id = $1`, [id])).rows[0]).toEqual({ kind: 'founding', state: 'committed', cs: true });
    expect(await foundingList(ctx.pool)).toMatchObject([{ id, state: 'committed', persons: 9, relations: 10, trees: 3, members: 0 }]);
    const again = await foundingImport(ctx.pool, file, { fileName: 'copy.ged', mode: 'commit', encodingConfirmed: false });
    expect([again.state, again.refused, again.batchId]).toEqual(['refused', 'already_imported', id]);
    expect(await count(`audit_log where action = 'founding.import'`)).toBe(1);
  });

  it('a stepped-up admin imports a new named family and its link reaches all branches only', async () => {
    const cookie = await verified(ctx, 'fahd');
    const adminId = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const request = (operation: string, bytes = file, extra = {}, name = 'family.ged') => ctx.http()
      .post(`/api/imports/founding/family/${operation}`).set('cookie', cookie).set('content-type', 'application/octet-stream')
      .set('x-qorbaa-import', encodeURIComponent(JSON.stringify({ family: 'العائلة الجديدة', tribe: 'بني مثال', fileName: name, ...extra })))
      .send(Buffer.from(bytes));
    expect((await request('preview')).body.error).toBe('not_admin');
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')", [adminId]);
    expect((await request('preview')).body.error).toBe('step_up_required');
    await ctx.http().post('/api/auth/password').set('cookie', cookie).send({ email: 'admin@example.test', password: 'admin password' });
    expect((await ctx.http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' })).status).toBe(200);
    await ctx.http().post('/api/admin/families/invite-availability').set('cookie', cookie).send({ slug: 'ExampleImport' }).expect(200, { available: true });
    await ctx.pool.query("insert into kin_group (kind, name) values ('tribe', 'بني مثال')");
    const before = await snapshot();
    const privacy = {
      men: { profile: 'self', media: 'verified', messaging: 'close', phone: 'verified', city: 'verified' },
      women: { profile: 'verified', media: 'verified', messaging: 'close', phone: 'verified', city: 'verified', presence: 'verified' },
    };
    const preview = await request('preview', file, { privacy });
    expect(preview.body).toMatchObject({ state: 'trial', reconciliation: { ok: true, trees: 3 } });
    expect(await snapshot()).toEqual(before);
    expect(await count('family_privacy_default')).toBe(0);
    expect((await request('commit', file, { sha256: '0'.repeat(64) })).body.refused).toBe('file_changed');
    expect(await snapshot()).toEqual(before);
    const result = await request('commit', file, { privacy, inviteSlug: 'ExampleImport', sha256: preview.body.file.sha256 });
    expect(result.body).toMatchObject({ state: 'committed', invitation: { slug: 'ExampleImport', link: expect.stringMatching(/\/f\/ExampleImport$/) } });
    const token = 'family:ExampleImport';
    const importedGroup = (await ctx.pool.query("select id from kin_group where name = 'العائلة الجديدة'")).rows[0].id;
    expect((await ctx.http().get(`/api/admin/families/${importedGroup}/privacy-defaults`).set('cookie', cookie)).body).toEqual(privacy);
    // Owner's note of 2026-11-24: the two wives who married in (منيرة السابق, سارة الثانية) are not put in the new family.
    expect((await ctx.http().get(`/api/join/link/${token}`)).body).toMatchObject({ family: 'العائلة الجديدة', count: 7, overview: { tribe: 'بني مثال' } });
    const renamed = await ctx.http().post(`/api/admin/families/${importedGroup}/invite`).set('cookie', cookie).send({ slug: 'NewExampleImport' }).expect(200);
    expect(renamed.body.link).toMatch(/\/f\/NewExampleImport$/);
    await ctx.http().post('/api/admin/families/invite-availability').set('cookie', cookie).send({ slug: 'exampleimport' }).expect(200, { available: false });
    const match = (given: string, father: string) => ctx.http().post('/api/join/match').send({ token, name: { given, father } });
    expect((await match('خالد', 'محمد')).body.match).toBe('one');
    expect((await match('بدر', 'ناصر')).body.match).toBe('one');
    expect((await match('سلمان', 'خالد')).body.match).toBe('none');
    expect((await ctx.http().get(`/api/imports/${result.body.batchId}`).set('cookie', cookie)).status).toBe(404);
    expect((await ctx.pool.query("select count(*)::int as n from kin_group where kind = 'tribe' and name = 'بني مثال'")).rows[0].n).toBe(1);
    const xlsx = templateXlsx();
    const excelPreview = await request('preview', xlsx, { family: 'عائلة الجدول', tribe: 'قبيلة الجدول' }, 'template.xlsx');
    expect(excelPreview.body).toMatchObject({ state: 'trial', reconciliation: { ok: true } });
    const excel = await request('commit', xlsx, { family: 'عائلة الجدول', tribe: 'قبيلة الجدول', sha256: excelPreview.body.file.sha256 }, 'template.xlsx');
    expect(excel.body).toMatchObject({ state: 'committed', invitation: { slug: expect.any(String) } });
  });

  it('a blocking file and an unconfirmed ANSI file are refused before anything is written', async () => {
    const before = await snapshot();
    const cycle = enc(ged([{ x: '@I1@', name: 'أ', sex: 'M' }, { x: '@I2@', name: 'ب', sex: 'M' }], [{ x: '@F1@', h: '@I1@', c: ['@I2@'] }, { x: '@F2@', h: '@I2@', c: ['@I1@'] }]));
    expect((await foundingImport(ctx.pool, cycle, { fileName: null, mode: 'commit', encodingConfirmed: false })).refused).toBe('blocking_issues');
    const ansi = new Uint8Array([...enc('0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR ANSI\n0 @I1@ INDI\n1 NAME '), 0xdd, 0xe5, 0xcf, ...enc(' /X/\n1 SEX M\n0 TRLR')]);
    const r = await foundingImport(ctx.pool, ansi, { fileName: null, mode: 'commit', encodingConfirmed: false });
    expect([r.refused, r.file.sample]).toEqual(['encoding_unconfirmed', ['فهد X']]);
    expect(await snapshot()).toEqual(before);
    expect((await foundingImport(ctx.pool, ansi, { fileName: null, mode: 'commit', encodingConfirmed: true })).state).toBe('committed');
  });

  it('the first invitation opens with the father’s name; then an undo asks first and keeps him and his fathers', async () => {
    const id = (await foundingImport(ctx.pool, file, { fileName: 'family.ged', mode: 'commit', encodingConfirmed: false })).batchId!;
    await expect(foundingInvite(ctx.pool, id, '@I1@')).rejects.toThrow('deceased');
    await expect(foundingInvite(ctx.pool, id, '@I9@')).rejects.toThrow('no_father');
    await expect(foundingInvite(ctx.pool, id, '@I99@')).rejects.toThrow('person_not_found');
    const inv = await foundingInvite(ctx.pool, id, '@I6@');
    expect(inv.name).toBe('خالد');
    expect(inv.text).toContain('إدارة قُربى');
    const token = inv.link.split('/i/')[1]!;
    const view = await ctx.http().get(`/api/invites/${token}`);
    expect(view.body).toMatchObject({ inviterName: 'إدارة قُربى', givenName: 'خالد', familyName: 'الاختبار' });
    expect((await ctx.http().post(`/api/invites/${token}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(false);
    const ok = await ctx.http().post(`/api/invites/${token}/verify`).send({ fatherName: 'محمد' });
    expect(ok.body.verified).toBe(true);
    const cookie = ok.headers['set-cookie']!;
    // He is a verified member of the founded tree and sees his father there.
    const tree = await ctx.http().get(`/api/tree/focus/${inv.personId}`).set('cookie', cookie);
    expect(tree.status).toBe(200);
    expect(JSON.stringify(tree.body)).toContain('محمد');
    await expect(foundingInvite(ctx.pool, id, '@I6@')).rejects.toThrow('already_member');
    // D-152: the undo stays possible; it asks first, then keeps the member and his fathers up to the root.
    await expect(foundingRollback(ctx.pool, id, false)).rejects.toThrow('confirm_needed');
    expect(await foundingList(ctx.pool)).toMatchObject([{ id, members: 1 }]);
    expect(await foundingRollback(ctx.pool, id, true)).toEqual({ state: 'rolled_back' });
    const left = (await ctx.pool.query('select n.given from person p join person_name n on n.person_id = p.id order by n.given')).rows.map(r => r.given);
    const again = await ctx.http().get(`/api/tree/focus/${inv.personId}`).set('cookie', cookie);
    expect(again.status).toBe(200);
    expect(JSON.stringify(again.body)).toContain('محمد');
    expect(left).toContain('خالد');
  });

  it('rollback before anyone joins removes the whole tree, its graphs and its unused invitations', async () => {
    const before = await Promise.all(['person', 'person_record', 'relation', 'kin_graph', 'marriage_event', 'invite'].map(count));
    const id = (await foundingImport(ctx.pool, file, { fileName: 'family.ged', mode: 'commit', encodingConfirmed: false })).batchId!;
    await foundingInvite(ctx.pool, id, '@I7@');
    expect(await foundingRollback(ctx.pool, id, false)).toEqual({ state: 'rolled_back' });
    expect(await Promise.all(['person', 'person_record', 'relation', 'kin_graph', 'marriage_event', 'invite'].map(count))).toEqual(before);
    await expect(foundingRollback(ctx.pool, id, false)).rejects.toThrow('not_committed');
    // Rolled back, the same file may be imported again.
    expect((await foundingImport(ctx.pool, file, { fileName: 'family.ged', mode: 'commit', encodingConfirmed: false })).state).toBe('committed');
  });
});

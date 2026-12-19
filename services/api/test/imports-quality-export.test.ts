import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged, readGedcom, type Analysis } from '@qurba/gedcom';
import { normalizeName } from '@qurba/arabic';
import { familiesOf, marriedIn, mergeSame } from '../src/imports/choices';
import { readRows, COLUMNS } from '../src/imports/table';
import { refreshAll } from '../src/kinship/graph';
import { planned, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner's notes of 2026-11-24 (synthetic people only, D-057):
//  1. people who married into the family were saved in it by imports; the family of a person can be changed;
//  2. «جودة البيانات»; 3. the admin's import offers the member's mechanisms; 4. exporting the tree (GEDCOM and Excel).
const enc = (s: string) => new TextEncoder().encode(s);
const xs = (l: { xref: string }[]) => l.map(x => x.xref).sort();

describe('choices (pure)', () => {
  // The root إبراهيم (no father) and his wife حصة; their son محمد married منيرة (another family) and سارة (no surname);
  // their daughter ريم married بدر (no father in the file), whose son فيصل belongs to his father's family.
  const file = readGedcom(enc(ged([
    { x: '@I1@', name: 'إبراهيم', sur: 'المثال', sex: 'M' }, { x: '@I2@', name: 'حصة', sur: 'المثال', sex: 'F' },
    { x: '@I3@', name: 'محمد', sur: 'المثال', sex: 'M' }, { x: '@I4@', name: 'منيرة', sur: 'السابق', sex: 'F' },
    { x: '@I5@', name: 'سارة', sur: '', sex: 'F' }, { x: '@I6@', name: 'ريم', sur: 'المثال', sex: 'F' },
    { x: '@I7@', name: 'بدر', sur: 'البعيد', sex: 'M' }, { x: '@I8@', name: 'فيصل', sur: '', sex: 'M' },
  ], [
    { x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I3@', '@I6@'] }, { x: '@F2@', h: '@I3@', w: '@I4@', c: [] },
    { x: '@F3@', h: '@I3@', w: '@I5@', c: [] }, { x: '@F4@', h: '@I7@', w: '@I6@', c: ['@I8@'] },
  ])));

  it('those who married in: wives without a father, and a daughter’s husband; never the founder', () => {
    expect([...marriedIn(file)].sort()).toEqual(['@I2@', '@I4@', '@I5@', '@I7@']);
  });

  it('a member’s import: the spouse keeps her own surname as text but joins no group of another family; a same-name wife joins', () => {
    const f = familiesOf(file, { mode: 'member', group: { id: 'g', name: 'المثال' } });
    expect(f.get('@I2@')).toEqual({ id: 'g' });         // her surname is the family's own
    expect(f.get('@I4@')).toBeNull();                   // منيرة السابق: linked to her family later (D-171)
    expect(f.get('@I5@')).toBeNull();
    expect(f.get('@I3@')).toEqual({ id: 'g' });
    expect(f.get('@I8@')).toEqual({ name: 'البعيد' });  // his father's family
    // The member's answers per person win; «spouses keep their own family» can be turned off.
    const answered = familiesOf(file, { mode: 'member', group: { id: 'g', name: 'المثال' }, choices: new Map([['@I4@', 'family'], ['@I3@', 'none']]) });
    expect([answered.get('@I4@'), answered.get('@I3@')]).toEqual([{ id: 'g' }, null]);
    expect(familiesOf(file, { mode: 'member', group: { id: 'g', name: 'المثال' }, spousesOwn: false }).get('@I5@')).toEqual({ id: 'g' });
  });

  it('the admin’s new family: everyone joins it except those who married in and the children of a husband who married in', () => {
    const f = familiesOf(file, { mode: 'family', group: { id: 'new', name: 'المثال' } });
    expect(['@I1@', '@I2@', '@I3@', '@I6@'].map(x => f.get(x))).toEqual(Array(4).fill({ id: 'new' }));
    expect([f.get('@I4@'), f.get('@I5@'), f.get('@I7@')]).toEqual([null, null, null]);
    expect(f.get('@I8@')).toEqual({ name: 'البعيد' });
  });

  it('«هو نفسه» in the file merges only a suggested pair, keeping each link once', () => {
    const dup = readGedcom(enc(ged([
      { x: '@A@', name: 'سعد', sex: 'M' }, { x: '@B@', name: 'علي', sex: 'M' }, { x: '@C@', name: 'علي', sex: 'M' }, { x: '@D@', name: 'نايف', sex: 'M' },
    ], [{ x: '@F1@', h: '@A@', c: ['@B@', '@C@'] }, { x: '@F2@', h: '@C@', c: ['@D@'] }])));
    expect(dup.duplicates).toEqual([{ a: '@B@', b: '@C@' }]);
    const { s, merged } = mergeSame(dup, [{ a: '@B@', b: '@C@' }, { a: '@A@', b: '@D@' }]);
    expect(merged).toEqual([['@B@', '@C@']]);
    expect(s.individuals.map(i => i.xref)).toEqual(['@A@', '@B@', '@D@']);
    expect(s.parentLinks).toEqual([{ parent: '@A@', child: '@B@' }, { parent: '@B@', child: '@D@' }]);
    expect(mergeSame(dup, [{ a: '@A@', b: '@D@' }]).merged).toEqual([]); // not suggested: never merged
  });
});

describe.skipIf(!testUrl)('imports, families, data quality and export', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  /** A person added to the demo family by SQL: father, spouse, years, family group. */
  async function add(given: string, gender: 'm' | 'f', o: { father?: string; spouse?: string; birth?: number; death?: number; life?: string; inFamily?: boolean; family?: string } = {}) {
    const p = (await ctx.pool.query<{ id: string }>(
      `insert into person (gender, life_status, birth_calendar, birth_year, death_calendar, death_year) values ($1, $2, $3, $4, $5, $6) returning id`,
      [gender, o.life ?? (o.death ? 'deceased' : 'alive'), o.birth ? 'greg' : null, o.birth ?? null, o.death ? 'greg' : null, o.death ?? null])).rows[0]!.id;
    await ctx.pool.query('insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $4)', [p, given, o.family ?? 'الاصطناعي', normalizeName(given)]);
    await ctx.pool.query(`insert into person_record (person_id, source) values ($1, 'user')`, [p]);
    if (o.inFamily !== false) await ctx.pool.query(`insert into membership (person_id, group_id, basis) select $1, id, 'lineage' from kin_group where name = 'الاصطناعي'`, [p]);
    const rec = async (id: string) => (await ctx.pool.query('select id from person_record where person_id = $1 limit 1', [id])).rows[0].id;
    if (o.father) await ctx.pool.query(`insert into relation (type, from_record, to_record) values ('PARENT_OF', $1, $2)`, [await rec(o.father), await rec(p)]);
    if (o.spouse) await ctx.pool.query(`insert into relation (type, from_record, to_record) values ('SPOUSE_OF', $1, $2)`, gender === 'f' ? [await rec(o.spouse), await rec(p)] : [await rec(p), await rec(o.spouse)]);
    const c = await ctx.pool.connect(); try { await refreshAll(c); } finally { c.release(); }
    return p;
  }

  it('1. a member’s import does not put a wife from another family in his family; he may say otherwise, per person', async () => {
    const c = await verified(ctx, 'fahd');
    const file = ged([
      { x: '@I1@', name: 'فهد', sur: 'الاصطناعي', sex: 'M' }, { x: '@I2@', name: 'ريم', sur: 'النموذجي', sex: 'F' }, { x: '@I3@', name: 'هيا', sur: '', sex: 'F' },
      { x: '@I4@', name: 'تركي', sur: 'الاصطناعي', sex: 'M' },
    ], [{ x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I4@'] }, { x: '@F2@', h: '@I1@', w: '@I3@', c: [] }]);
    const id = (await ctx.http().post('/api/imports?name=f.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(enc(file)))).body.id;
    const body = { anchorXref: '@I1@', anchorPersonId: ctx.demo.persons.fahd };
    const plan = (await ctx.http().post(`/api/imports/${id}/plan`).set('cookie', c).send(body)).body;
    expect(plan.family).toBe('الاصطناعي');
    const at = (x: string) => plan.newPeople.find((p: { xref: string }) => p.xref === x);
    expect(at('@I2@')).toMatchObject({ family: null, marriedIn: true });
    expect(at('@I3@')).toMatchObject({ family: null, marriedIn: true });
    expect(at('@I4@')).toMatchObject({ family: 'الاصطناعي', marriedIn: false });
    // He says هيا is of his family (a cousin): only she joins it.
    const again = (await ctx.http().post(`/api/imports/${id}/plan`).set('cookie', c).send({ ...body, families: { '@I3@': 'family', '@BAD@': 'family' } })).body;
    expect(again.newPeople.find((p: { xref: string }) => p.xref === '@I3@').family).toBe('الاصطناعي');
    await ctx.http().post(`/api/imports/${id}/commit`).set('cookie', c).send(await planned(ctx, c, id, { ...body, families: { '@I3@': 'family' } })).expect(200);
    const groups = async (x: string) => (await ctx.pool.query(
      `select coalesce(array_agg(g.name), '{}') as g from person_record pr join membership m on m.person_id = pr.person_id join kin_group g on g.id = m.group_id
        where pr.import_batch_id = $1 and pr.legacy_id = $2`, [id, x])).rows[0].g;
    expect(await groups('@I2@')).toEqual([]);
    expect(await groups('@I3@')).toEqual(['الاصطناعي']);
    expect(await groups('@I4@')).toEqual(['الاصطناعي']);
  });

  it('1. afterwards: a wife saved in the family can be taken out of it, her family then linked (D-171), and it can be undone', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = await add('ماجد', 'm', { spouse: ctx.demo.persons.noura, family: 'الآخر' }); // his sister's husband
    const facts = async () => (await ctx.http().get(`/api/persons/${wife}/facts`).set('cookie', c)).body;
    expect((await facts())).toMatchObject({ familyLeave: 'الاصطناعي', familyConnection: null });
    // A daughter of the family (her father is in it) cannot be taken out.
    expect((await ctx.http().get(`/api/persons/${ctx.demo.persons.noura}/facts`).set('cookie', c)).body.familyLeave).toBeNull();
    expect((await ctx.http().post(`/api/persons/${ctx.demo.persons.noura}/leave-family`).set('cookie', c)).body.error).toBe('family_by_lineage');
    const left = await ctx.http().post(`/api/persons/${wife}/leave-family`).set('cookie', c).expect(200);
    expect(left.body.family).toBe('الاصطناعي');
    expect((await ctx.http().post(`/api/persons/${wife}/leave-family`).set('cookie', c)).body.error).toBe('family_by_lineage'); // twice: nothing to leave
    const after = await facts();
    expect(after.familyLeave).toBeNull();
    expect(after.familyConnection).toMatchObject({ node: wife, family: 'الآخر', linkedFamily: null }); // the D-171 editor opens
    const list = (await ctx.http().get('/api/persons/limited-relatives').set('cookie', c)).body.changes;
    expect(list).toContainEqual({ id: left.body.id, relation: 'إخراج قريب من عائلة ليست عائلته' });
    await ctx.http().post(`/api/persons/limited-relatives/${left.body.id}/undo`).set('cookie', c).expect(200);
    expect((await facts()).familyLeave).toBe('الاصطناعي');
    // Someone outside his family cannot do it.
    const other = await ctx.http().post('/api/join/start').send({ family: 'غريبة', noTribe: true, gender: 'm', name: { given: 'دخيل', father: 'مجهول' } });
    const oc = String(other.headers['set-cookie']).split(';')[0]!;
    expect((await ctx.http().post(`/api/persons/${wife}/leave-family`).set('cookie', oc)).status).toBe(404);
  });

  it('2. «جودة البيانات» lists what needs correcting, with its fix, and never a woman hidden from him', async () => {
    const c = await verified(ctx, 'fahd');
    const p = ctx.demo.persons;
    await ctx.pool.query(`update person set birth_calendar = 'greg', birth_year = 1990 where id = $1`, [p.abdullah]);
    await ctx.pool.query(`update person set birth_calendar = 'greg', birth_year = 1995 where id = $1`, [p.fahd]); // father 5 years older
    await ctx.pool.query(`update person set birth_calendar = 'greg', birth_year = 1400 where id = $1`, [p.khalid]);    // Hijri typed as Gregorian
    const late = await add('ناصر', 'm', { father: p.abdullah, birth: 2000, death: 1990 });
    const twin = await add('فهد', 'm', { father: p.abdullah });
    const wifeIn = await add('هند', 'f', { spouse: p.fahd });                 // married in, saved in the family: visible to her husband
    // A son recorded with his mother only: no father.
    const lonely = await add('يتيم', 'm');
    await ctx.pool.query(`insert into relation (type, from_record, to_record) select 'PARENT_OF', (select id from person_record where person_id = $1), (select id from person_record where person_id = $2)`, [wifeIn, lonely]);
    { const cl = await ctx.pool.connect(); try { await refreshAll(cl); } finally { cl.release(); } }
    const hidden = await add('مستورة', 'f', { spouse: p.khalid, birth: 2100 }); // khalid's wife: not a mahram of fahd
    const r = await ctx.http().get('/api/tree/quality').set('cookie', c).expect(200);
    const of = (code: string) => r.body.issues.filter((x: { code: string }) => x.code === code).map((x: { personId: string }) => x.personId);
    expect(of('parent_too_young')).toContain(p.abdullah);
    expect(of('maybe_hijri')).toEqual([p.khalid]);
    expect(of('death_before_birth')).toEqual([late]);
    expect(of('duplicate').length).toBe(1);
    expect([p.fahd, twin]).toContain(of('duplicate')[0]);
    expect(of('spouse_in_family')).toEqual([wifeIn]);
    expect(of('no_father')).toEqual([lonely]);
    expect(of('no_father')).not.toContain(p.founder);  // the founder has none, as it should be
    expect(r.body.issues.find((x: { personId: string }) => x.personId === p.khalid)).toMatchObject({ fix: null, own: true }); // a member fixes his own
    expect(r.body.issues.find((x: { code: string }) => x.code === 'death_before_birth')).toMatchObject({ fix: 'facts', nasab: 'ناصر بن عبدالله بن إبراهيم' });
    expect(r.body.issues.find((x: { code: string }) => x.code === 'spouse_in_family')).toMatchObject({ fix: 'family' });
    expect(JSON.stringify(r.body)).not.toContain('مستورة');
    expect(r.body.issues.some((x: { personId: string }) => x.personId === hidden)).toBe(false);
    expect((await ctx.http().get('/api/tree/quality')).status).toBe(401);
  });

  it('2b. #305: two fathers, a mother not among the father’s wives, no mother, and a very old person of unknown status', async () => {
    const c = await verified(ctx, 'fahd');
    const p = ctx.demo.persons;
    const link = (from: string, to: string, type = 'PARENT_OF') => ctx.pool.query(
      `insert into relation (type, from_record, to_record) select $3, (select id from person_record where person_id = $1 limit 1), (select id from person_record where person_id = $2 limit 1)`, [from, to, type]);
    const wife = await add('هند', 'f', { spouse: p.fahd });
    const son = await add('سالم', 'm', { father: p.fahd });              // fahd has a wife, the son has no mother
    const other = await add('ليلى', 'f');
    const stray = await add('ماجد', 'm', { father: p.fahd });
    await link(other, stray);                                             // a mother who is not fahd's wife
    const two = await add('بدر', 'm', { father: p.fahd });
    await link(p.abdullah!, two);                                        // a second father
    const old = await add('عتيق', 'm', { father: p.fahd, birth: new Date().getUTCFullYear() - 104 });
    await ctx.pool.query(`update person set life_status = 'unknown' where id = $1`, [old]);
    { const cl = await ctx.pool.connect(); try { await refreshAll(cl); } finally { cl.release(); } }
    const r = await ctx.http().get('/api/tree/quality').set('cookie', c).expect(200);
    const of = (code: string) => r.body.issues.filter((x: { code: string }) => x.code === code).map((x: { personId: string }) => x.personId);
    expect(of('two_fathers')).toEqual([two]);
    expect(of('mother_not_wife')).toEqual([stray]);
    expect(of('no_mother')).toContain(son);
    expect(of('no_mother')).not.toContain(stray);
    expect(of('status_unknown_old')).toEqual([old]);
    expect(r.body.issues.find((x: { code: string }) => x.code === 'two_fathers')).toMatchObject({ fix: 'facts' });
    void wife;
  });

  it('4. the GEDCOM export reads back to the same people and links; a hidden woman is «كريمة» with no dates; no phone', async () => {
    const c = await verified(ctx, 'fahd');
    const p = ctx.demo.persons;
    await ctx.pool.query(`update person set birth_calendar = 'hijri_umq', birth_year = 1400, phone_e164 = '+966500000000' where id = $1`, [p.fahd]);
    const wife = await add('مستورة', 'f', { spouse: p.khalid, birth: 1990, inFamily: false, family: 'الغير' });
    await add('مهند', 'm', { father: p.khalid });
    await ctx.pool.query(`insert into relation (type, from_record, to_record) select 'PARENT_OF', (select id from person_record where person_id = $1), (select id from person_record where person_id = (select p.id from person p join person_name n on n.person_id = p.id where n.given = 'مهند'))`, [wife]);
    const res = await ctx.http().get('/api/tree/export.ged').set('cookie', c).buffer(true).parse((r, cb) => { const d: Buffer[] = []; r.on('data', (x: Buffer) => d.push(x)); r.on('end', () => cb(null, Buffer.concat(d))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    const text = (res.body as Buffer).toString('utf-8');
    expect(text).toContain('1 CHAR UTF-8');
    expect(text).toContain('2 VERS 5.5.1');
    expect(text).toContain('1 NOTE صادر من قُربى');
    expect(text).not.toContain('مستورة');
    expect(text).not.toContain('966');
    const back: Analysis = readGedcom(res.body as Buffer);
    expect(back.issues.filter(i => i.code !== 'sex_from_family')).toEqual([]);
    const people = await ctx.pool.query(`select count(*)::int as n from person where component_id = (select component_id from person where id = $1)`, [p.fahd]);
    expect(back.individuals.length).toBe(people.rows[0].n);
    const by = new Map(back.individuals.map(i => [i.xref, i]));
    const name = (x: string) => by.get(x)!.given;
    const links = back.parentLinks.map(l => `${name(l.parent)}>${name(l.child)}`).sort();
    expect(links).toEqual(['إبراهيم>سعد', 'إبراهيم>عبدالله', 'خالد>سلمان', 'خالد>مهند', 'سعد>خالد', 'عبدالله>فهد', 'عبدالله>نورة', 'كريمة>مهند'].sort());
    expect(back.spouseLinks.map(s => `${name(s.husb)}=${name(s.wife)}`)).toEqual(['خالد=كريمة']);
    const karima = back.individuals.find(i => i.given === 'كريمة')!;
    expect([karima.birth, karima.surname, karima.sex]).toEqual([null, null, 'f']);
    expect(back.individuals.find(i => i.given === 'فهد')).toMatchObject({ birth: { calendar: 'hijri_umq', year: 1400 }, surname: 'الاصطناعي' });
    // Her husband's son (a mahram) sees her name in his own export.
    const sc = await verified(ctx, 'salman');
    const his = await ctx.http().get('/api/tree/export.ged').set('cookie', sc).buffer(true).parse((r, cb) => { const d: Buffer[] = []; r.on('data', (x: Buffer) => d.push(x)); r.on('end', () => cb(null, Buffer.concat(d))); });
    expect((his.body as Buffer).toString('utf-8')).toContain('مستورة');
  });

  it('4. the Excel export opens with the template’s columns and reads back as an import', async () => {
    const c = await verified(ctx, 'fahd');
    const res = await ctx.http().get('/api/tree/export.xlsx').set('cookie', c).buffer(true).parse((r, cb) => { const d: Buffer[] = []; r.on('data', (x: Buffer) => d.push(x)); r.on('end', () => cb(null, Buffer.concat(d))); });
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(res.body as Buffer);
    const rows = readRows(bytes);
    expect(rows[0]).toEqual([...COLUMNS, 'النسب']);
    expect(rows.length).toBe(1 + 7);
    const fahd = rows.find(r => r[1] === 'فهد')!;
    expect(fahd[3]).toBe('ذكر');
    expect(fahd[10]).toBe('فهد بن عبدالله بن إبراهيم');
    expect(rows.find(r => r[0] === fahd[4])![1]).toBe('عبدالله');
    // The exported table is a valid table for the Excel import (#82).
    const up = await ctx.http().post('/api/imports?name=back.xlsx').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(bytes));
    expect(up.status).toBe(200);
    expect(up.body.counts).toMatchObject({ individuals: 7, parentLinks: 6 });
  });
});

describe.skipIf(!testUrl)('3. the admin’s import, step by step like a member’s', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  async function admin() {
    const cookie = await verified(ctx, 'fahd');
    const adminId = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].account_id;
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')", [adminId]);
    await ctx.http().post('/api/auth/password').set('cookie', cookie).send({ email: 'admin@example.test', password: 'admin password' });
    await ctx.http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' }).expect(200);
    return cookie;
  }
  // The root سعد and his wife; محمد listed twice by mistake (same lineage), his wife منيرة from another family, a person
  // with no sex, and a second small tree.
  const file = enc(ged([
    { x: '@I1@', name: 'سعد', sur: 'الجديدة', sex: 'M' }, { x: '@I2@', name: 'حصة', sur: 'الأخرى', sex: 'F' },
    { x: '@I3@', name: 'محمد', sur: 'الجديدة', sex: 'M', birt: '1950' }, { x: '@I4@', name: 'محمد', sur: 'الجديدة', sex: 'M', birt: '1951' },
    { x: '@I5@', name: 'منيرة', sur: 'السابق', sex: 'F' }, { x: '@I6@', name: 'خالد', sur: 'الجديدة', sex: 'M' },
    { x: '@I7@', name: 'مجهول' }, { x: '@I8@', name: 'ناصر', sur: 'البعيد', sex: 'M' }, { x: '@I9@', name: 'بدر', sur: 'البعيد', sex: 'M' },
  ], [
    { x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I3@', '@I4@'] }, { x: '@F2@', h: '@I4@', w: '@I5@', c: ['@I6@'] }, { x: '@F3@', h: '@I8@', c: ['@I9@'] },
  ]));
  const meta = { family: 'الجديدة', tribe: 'بني مثال' };

  it('plan, «هو نفسه» in the file, leaving out, each person’s family, search, trial and commit', async () => {
    const cookie = await admin();
    const before = (await ctx.pool.query('select count(*)::int as n from person')).rows[0].n;
    const st = await ctx.http().post('/api/imports/founding/stage?name=family.ged').set('cookie', cookie).set('content-type', 'application/octet-stream').send(Buffer.from(file));
    expect(st.status).toBe(200);
    expect(st.body.inFileDuplicates).toEqual([{ a: { xref: '@I3@', name: 'محمد بن سعد الجديدة' }, b: { xref: '@I4@', name: 'محمد بن سعد الجديدة' } }]);
    const id = st.body.id;
    expect((await ctx.pool.query('select count(*)::int as n from person')).rows[0].n).toBe(before); // nothing written
    // Search in the file, as in a member's import.
    expect((await ctx.http().get(`/api/imports/founding/stage/${id}/people`).query({ q: 'خالد محمد' }).set('cookie', cookie)).body.map((x: { xref: string }) => x.xref)).toEqual(['@I6@']);
    const plan = async (b: object) => (await ctx.http().post(`/api/imports/founding/stage/${id}/plan`).set('cookie', cookie).send({ ...meta, ...b })).body;
    const p0 = await plan({});
    expect(xs(p0.newPeople)).toEqual(['@I1@', '@I2@', '@I3@', '@I4@', '@I5@', '@I6@']);
    expect(xs(p0.unconnected)).toEqual(['@I8@', '@I9@']);
    expect(xs(p0.skipped)).toEqual(['@I7@']);
    expect(p0.ask).toHaveLength(1);
    const fam = (pl: typeof p0, x: string) => pl.newPeople.find((p: { xref: string }) => p.xref === x);
    expect(fam(p0, '@I5@')).toMatchObject({ family: null, marriedIn: true });
    expect(fam(p0, '@I2@')).toMatchObject({ family: null, marriedIn: true });
    expect(fam(p0, '@I6@')).toMatchObject({ family: 'الجديدة', marriedIn: false });
    expect(p0.unconnected.find((p: { xref: string }) => p.xref === '@I9@').family).toBe('البعيد'); // the file names the family: another surname's line
    const choices = { sameInFile: [{ a: '@I3@', b: '@I4@' }], skip: ['@I9@'], families: { '@I2@': 'family' }, edits: { '@I6@': { birthYear: 1980 } } };
    const p1 = await plan(choices);
    expect(p1.sameInFile).toEqual([['@I3@', '@I4@']]);
    expect(p1.ask).toEqual([]);
    expect(xs(p1.newPeople)).toEqual(['@I1@', '@I2@', '@I3@', '@I5@', '@I6@']);
    expect(xs(p1.left)).toEqual(['@I9@']);
    expect(fam(p1, '@I2@').family).toBe('الجديدة');
    const trial = await ctx.http().post(`/api/imports/founding/stage/${id}/trial`).set('cookie', cookie).send({ ...meta, ...choices });
    expect(trial.body).toMatchObject({ state: 'trial', reconciliation: { ok: true, written: { persons: 6 } } });
    expect((await ctx.pool.query('select count(*)::int as n from person')).rows[0].n).toBe(before);
    const done = await ctx.http().post(`/api/imports/founding/stage/${id}/commit`).set('cookie', cookie).send({ ...meta, ...choices, inviteSlug: 'NewFamilyStage' });
    expect(done.body).toMatchObject({ state: 'committed', batchId: id, invitation: { slug: 'NewFamilyStage' } });
    const people = (await ctx.pool.query(
      `select pr.legacy_id as x, p.birth_year, (select array_agg(g.name order by g.name) from membership m join kin_group g on g.id = m.group_id where m.person_id = p.id) as g
         from person_record pr join person p on p.id = pr.person_id where pr.import_batch_id = $1 order by pr.legacy_id`, [id])).rows;
    expect(people.map(r => [r.x, r.g])).toEqual([['@I1@', ['الجديدة']], ['@I2@', ['الجديدة']], ['@I3@', ['الجديدة']], ['@I5@', null], ['@I6@', ['الجديدة']], ['@I8@', ['البعيد']]]); // another surname's line keeps its own family
    expect(people.find(r => r.x === '@I6@').birth_year).toBe(1980);
    // خالد's father is the one محمد; the merge is recorded with the import (who, when, why).
    const father = await ctx.pool.query(`select fp.legacy_id from relation r join person_record fp on fp.id = r.from_record join person_record cp on cp.id = r.to_record where cp.import_batch_id = $1 and cp.legacy_id = '@I6@' and r.type = 'PARENT_OF' order by 1`, [id]);
    expect(father.rows.map(r => r.legacy_id)).toEqual(['@I3@', '@I5@']);
    const cs = await ctx.pool.query(`select payload_json->'choices' as c from change_set where kind = 'founding_import' and payload_json->>'batch' = $1`, [id]);
    expect(cs.rows[0].c).toEqual({ sameInFile: [['@I3@', '@I4@']], left: ['@I9@'] });
    // Once committed, the staged file is gone.
    expect((await ctx.http().post(`/api/imports/founding/stage/${id}/plan`).set('cookie', cookie).send(meta)).status).toBe(409);
  });

  it('only a stepped-up admin, only his own staged file; cancelling keeps nothing', async () => {
    const member = await verified(ctx, 'noura');
    expect((await ctx.http().post('/api/imports/founding/stage').set('cookie', member).set('content-type', 'application/octet-stream').send(Buffer.from(file))).body.error).toBe('not_admin');
    const cookie = await admin();
    const id = (await ctx.http().post('/api/imports/founding/stage').set('cookie', cookie).set('content-type', 'application/octet-stream').send(Buffer.from(file))).body.id;
    expect((await ctx.http().get(`/api/imports/founding/stage/${id}`).set('cookie', member)).body.error).toBe('not_admin');
    expect((await ctx.http().get(`/api/imports/${id}`).set('cookie', cookie)).status).toBe(404); // not a member's import
    await ctx.http().delete(`/api/imports/founding/stage/${id}`).set('cookie', cookie).expect(200);
    expect((await ctx.http().get(`/api/imports/founding/stage/${id}`).set('cookie', cookie)).status).toBe(409);
    expect((await ctx.pool.query(`select count(*)::int as n from import_batch where staging is not null`)).rows[0].n).toBe(0);
    expect((await ctx.http().get(`/api/imports/founding/stage/00000000-0000-0000-0000-000000000000`).set('cookie', cookie)).status).toBe(404);
  });
});

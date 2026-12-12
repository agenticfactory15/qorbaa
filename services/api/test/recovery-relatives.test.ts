import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// ASSUME: Recovery #260 acceptance, written by an independent author BEFORE implementation (D-273). Requirements: REC-14 / REC-02 / REC-10 /
// F3-07 (a sibling's parents are never inferred), F3-06 (life is never assumed alive), REC-15 (security refusals preserved, local creation
// for a family absent from the directory still works), C02/C03 (explicit parental relationships).
// API shape assumed (all already used by the app):
//  - single add: POST /api/persons/:id/relatives/preview then POST /api/persons/:id/relatives {confirm:true, fingerprint}
//  - batch: POST /api/persons/:id/relatives/batch {rows:[{relation,name,alive?,otherParent?,options}]} then again with confirm:true + each row's fingerprint
//  - sibling parent choice: options.shareFather (boolean) and options.siblingMother ('same' | 'unknown' | <wife id of the father>)
//  - a sibling add that omits shareFather or siblingMother is refused with HTTP 400 (error code is not asserted) at preview, and writes nothing
//  - in a batch, a row refused for the same reason is not saved (status !== 'saved') and writes nothing; the batch itself may answer 200 or 400
//  - life: omitted/null `alive` persists person.life_status = 'unknown'
//  - parentage is asserted on the relation table (PARENT_OF, confirmed) via the pool, not on API responses
describe.skipIf(!testUrl)('recovery #260: explicit parent choice for siblings, life unknown, wife of another family', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  let mother = '';

  /** fahd already has a recorded father (عبدالله, seeded) and mother (هيا, added here): the dangerous case, both parents known. */
  const withBothParents = async () => {
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("select id from kin_group where name = 'الاصطناعي'");
    const m = await createPerson(ctx.pool, { name: { given: 'هيا' }, gender: 'f', life: 'alive', createdBy: null, groupId: g!.id });
    const { rows: [f] } = await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd]);
    await addRelation(ctx.pool, 'PARENT_OF', m.recordId, f!.id, 'confirmed', null, null);
    mother = m.personId;
    return verified(ctx, 'fahd');
  };
  const parentsOf = async (personId: string) => (await ctx.pool.query<{ pid: string }>(
    `select a.person_id as pid from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
      where r.type = 'PARENT_OF' and r.status = 'confirmed' and b.person_id = $1 order by 1`, [personId])).rows.map(r => r.pid).sort();
  const byName = async (given: string) => (await ctx.pool.query<{ person_id: string }>('select person_id from person_name where given = $1', [given])).rows.map(r => r.person_id);
  const edgeCount = async () => Number((await ctx.pool.query("select count(*) from relation where type = 'PARENT_OF'")).rows[0].count);
  const peopleCount = async () => Number((await ctx.pool.query('select count(*) from person')).rows[0].count);

  /** The single flow as the app does it: preview, then save with the fingerprint. */
  const addOne = async (c: string, target: string, body: Record<string, unknown>) => {
    const pv = await http().post(`/api/persons/${target}/relatives/preview`).set('cookie', c).send(body);
    if (pv.status !== 200 || !pv.body.fingerprint) return pv;
    return http().post(`/api/persons/${target}/relatives`).set('cookie', c).send({ ...body, confirm: true, fingerprint: pv.body.fingerprint });
  };
  /** The batch flow: preview all rows, then confirm with each row's fingerprint. */
  const addBatch = async (c: string, target: string, rows: Record<string, unknown>[]) => {
    const pv = await http().post(`/api/persons/${target}/relatives/batch`).set('cookie', c).send({ rows });
    const pr: Record<string, unknown>[] = pv.status === 200 ? pv.body.rows : [];
    const send = rows.map((r, i) => ({ ...r, ...(pr[i]?.fingerprint ? { fingerprint: pr[i]!.fingerprint } : {}) }));
    return http().post(`/api/persons/${target}/relatives/batch`).set('cookie', c).send({ confirm: true, rows: send });
  };
  const sib = (given: string, extra: Record<string, unknown> = {}, relation = 'brother', match = 'search') =>
    ({ relation, name: { given }, alive: true, options: { match, ...extra } });

  it('REC-14/F3-07: a brother added with no explicit parent choice is refused with 400 and writes nothing (search and new)', async () => {
    const c = await withBothParents();
    const [e0, p0] = [await edgeCount(), await peopleCount()];
    for (const match of ['search', 'new']) {
      const r = await addOne(c, P().fahd!, sib('ماجد', {}, 'brother', match));
      expect(r.status, match).toBe(400);
    }
    // Half answered is still not an answer.
    expect((await addOne(c, P().fahd!, sib('ماجد', { shareFather: true }))).status).toBe(400);
    expect((await addOne(c, P().fahd!, sib('ماجد', { siblingMother: 'same' }))).status).toBe(400);
    expect(await byName('ماجد')).toEqual([]);
    expect([await edgeCount(), await peopleCount()]).toEqual([e0, p0]);
  });

  it('REC-14/F3-07: explicit full sibling (shareFather true + siblingMother same) writes both parent edges', async () => {
    const c = await withBothParents();
    const r = await addOne(c, P().fahd!, sib('ماجد', { shareFather: true, siblingMother: 'same' }));
    expect(r.status).toBe(200);
    expect(await parentsOf(r.body.personId)).toEqual([P().abdullah, mother].sort());
  });

  it('REC-14/F3-07: explicit paternal half-sibling (shareFather true + siblingMother unknown) writes only the father edge', async () => {
    const c = await withBothParents();
    const r = await addOne(c, P().fahd!, sib('ماجد', { shareFather: true, siblingMother: 'unknown' }));
    expect(r.status).toBe(200);
    expect(await parentsOf(r.body.personId)).toEqual([P().abdullah]);
  });

  it('REC-14/F3-07: explicit maternal half-sister (shareFather false + siblingMother same) writes only the mother edge', async () => {
    const c = await withBothParents();
    const r = await addOne(c, P().fahd!, sib('هند', { shareFather: false, siblingMother: 'same' }, 'sister'));
    expect(r.status).toBe(200);
    expect(await parentsOf(r.body.personId)).toEqual([mother]);
  });

  it('REC-14/REC-02: batch siblings without an explicit parent choice are not saved and write no PARENT_OF edge', async () => {
    const c = await withBothParents();
    const [e0, p0] = [await edgeCount(), await peopleCount()];
    const r = await addBatch(c, P().fahd!, [sib('ماجد'), sib('هند', {}, 'sister')]);
    expect(r.status === 200 || r.status === 400).toBe(true);
    if (r.status === 200) expect((r.body.rows as { status: string }[]).map(x => x.status)).not.toContain('saved');
    expect(await byName('ماجد')).toEqual([]);
    expect(await byName('هند')).toEqual([]);
    expect([await edgeCount(), await peopleCount()]).toEqual([e0, p0]);
  });

  it('REC-14/REC-02: batch siblings each persist exactly the parents their row chose (full, paternal, maternal)', async () => {
    const c = await withBothParents();
    const r = await addBatch(c, P().fahd!, [
      sib('ماجد', { shareFather: true, siblingMother: 'same' }),
      sib('تركي', { shareFather: true, siblingMother: 'unknown' }),
      sib('هند', { shareFather: false, siblingMother: 'same' }, 'sister'),
    ]);
    expect(r.status).toBe(200);
    expect((r.body.rows as { status: string }[]).map(x => x.status)).toEqual(['saved', 'saved', 'saved']);
    expect(await parentsOf((await byName('ماجد'))[0]!)).toEqual([P().abdullah, mother].sort());
    expect(await parentsOf((await byName('تركي'))[0]!)).toEqual([P().abdullah]);
    expect(await parentsOf((await byName('هند'))[0]!)).toEqual([mother]);
  });

  it('F3-06/REC-10: omitted alive persists life unknown, single and batch; alive:true only when chosen', async () => {
    const c = await verified(ctx, 'fahd');
    const life = async (given: string) => (await ctx.pool.query('select p.life_status from person p join person_name n on n.person_id = p.id where n.given = $1', [given])).rows[0].life_status;
    expect((await addOne(c, P().fahd!, { relation: 'son', name: { given: 'مازن' }, options: { match: 'search' } })).status).toBe(200);
    expect((await addOne(c, P().fahd!, { relation: 'son', name: { given: 'سالم' }, alive: true, options: { match: 'search' } })).status).toBe(200);
    const b = await addBatch(c, P().fahd!, [{ relation: 'daughter', name: { given: 'لمى' }, options: { match: 'search' } }]);
    expect(b.status).toBe(200);
    expect([await life('مازن'), await life('سالم'), await life('لمى')]).toEqual(['unknown', 'alive', 'unknown']);
  });

  it('REC-02/C03: batch children get the other parent only when the row names one; without it only the node is a parent', async () => {
    const c = await verified(ctx, 'fahd');
    const { rows: [f] } = await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd]);
    const wife = await createPerson(ctx.pool, { name: { given: 'سلمى' }, gender: 'f', life: 'alive', createdBy: null });
    await addRelation(ctx.pool, 'SPOUSE_OF', f!.id, wife.recordId, 'confirmed', null, null);
    const r = await addBatch(c, P().fahd!, [
      { relation: 'son', name: { given: 'مازن' }, options: { match: 'search' } },
      { relation: 'daughter', name: { given: 'لمى' }, otherParent: wife.personId, options: { match: 'search' } },
    ]);
    expect(r.status).toBe(200);
    expect(await parentsOf((await byName('مازن'))[0]!)).toEqual([P().fahd]);
    expect(await parentsOf((await byName('لمى'))[0]!)).toEqual([P().fahd, wife.personId].sort());
  });

  it('REC-15: a wife of a family name absent from the directory can be added locally when the user explicitly chose a new record', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await addOne(c, P().fahd!, { relation: 'wife', name: { given: 'ريم', family: 'عائلة غير مسجلة' }, alive: true, options: { match: 'new' } });
    expect(r.status).toBe(200);
    const spouse = await ctx.pool.query(
      `select 1 from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
        where r.type = 'SPOUSE_OF' and ((a.person_id = $1 and b.person_id = $2) or (a.person_id = $2 and b.person_id = $1))`, [P().fahd, r.body.personId]);
    expect(spouse.rowCount).toBe(1);
  });

  it('REC-15: the security refusal stays: forcing a new copy for a family name that exists in the directory is refused and writes nothing', async () => {
    const c = await verified(ctx, 'fahd');
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    const [e0, p0] = [await edgeCount(), await peopleCount()];
    const r = await addOne(c, P().fahd!, { relation: 'wife', name: { given: 'ريم', family: 'عائلة المثال' }, alive: true, options: { match: 'new' } });
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: 'relative_match_missing' });
    expect([await edgeCount(), await peopleCount()]).toEqual([e0, p0]);
  });

  it('REC-15 (owner 2026-12-12): after that refusal, the same wife without the family name is added locally, with no family and no link to that tree', async () => {
    const c = await verified(ctx, 'fahd');
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    expect((await addOne(c, P().fahd!, { relation: 'wife', name: { given: 'ريم', family: 'عائلة المثال' }, alive: true, options: { match: 'new' } })).status).toBe(409);
    const r = await addOne(c, P().fahd!, { relation: 'wife', name: { given: 'ريم' }, alive: true, options: { match: 'new' } });
    expect(r.status).toBe(200);
    const member = await ctx.pool.query('select 1 from membership where person_id = $1 and group_id = $2', [r.body.personId, g!.id]);
    expect(member.rowCount).toBe(0);
  });
});

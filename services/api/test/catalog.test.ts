import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalog } from '../src/dev/seed-catalog';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// The tribe catalog in the app (D-107) over the research graph (migration 018). Invented catalog (D-057).
describe.skipIf(!testUrl)('tribe catalog (D-107)', () => {
  const ctx = {} as Ctx;
  let cat: Awaited<ReturnType<typeof seedCatalog>>;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); cat = await seedCatalog(ctx.pool); });
  const http = () => ctx.http();

  it('needs a verified member', async () => {
    expect((await http().get('/api/catalog/tribes')).status).toBe(401);
  });

  it('suggests a tribe for an unregistered family only along an approved path, and reuses the selected tribe', async () => {
    const search = (name: string) => http().get('/api/join/families').query({ name, suggestTribe: '1' }).expect(200);
    expect((await search('الاصطناعي')).body).toEqual([{ name: 'الاصطناعي', tribe: null, trees: 1 }]);
    expect((await search('النموذجي')).body).toEqual([]);
    expect((await search('البعيد')).body).toEqual([{ name: 'آل البعيد', tribe: 'قبيلة المثال', trees: 0, suggested: true }]);
    expect((await http().get('/api/join/families').query({ name: 'البعيد' }).expect(200)).body).toEqual([]);
    await ctx.pool.query("update lineage_assertion set status = 'disputed' where subject_entity_id = $1 and object_entity_id = $2", [cat.batn, cat.tribe]);
    expect((await search('البعيد')).body).toEqual([]);

    const { rows: [tribe] } = await ctx.pool.query("insert into kin_group (kind, name) values ('tribe', 'قبيلة المثال') returning id");
    await http().post('/api/join/start').send({ family: 'البعيد', tribe: 'قبيلة المثال', newFamily: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } }).expect(200);
    const { rows: [family] } = await ctx.pool.query("select parent_group_id from kin_group where kind = 'family' and name = 'البعيد'");
    expect(family.parent_group_id).toBe(tribe.id);
    expect((await search('البعيد')).body).toEqual([{ name: 'البعيد', tribe: 'قبيلة المثال', trees: 1 }]);
  });

  it('lists tribes, and a tribe page shows only approved groups and families with their sources', async () => {
    const c = await verified(ctx, 'fahd');
    const tribes = (await http().get('/api/catalog/tribes').set('cookie', c)).body;
    expect(tribes).toEqual([expect.objectContaining({ id: cat.tribe, name: 'قبيلة المثال', families: 2, inQurba: 0 })]); // الاصطناعي، البعيد (النموذجي waits)
    const t = (await http().get(`/api/catalog/entities/${cat.tribe}`).set('cookie', c)).body;
    expect(t.children.map((x: { name: string; kind: string }) => [x.name, x.kind])).toEqual([['بطن الأول', 'branch']]);
    const f = (await http().get(`/api/catalog/entities/${cat.fakhdh}`).set('cookie', c)).body;
    expect(f.tribe).toBe('قبيلة المثال'); // #34: the friend's invitation names the tribe
    expect(f.parents.map((p: { name: string }) => p.name)).toEqual(['بطن الأول']);
    expect(f.parents[0].claim.source).toMatchObject({ title: 'مرجع اصطناعي للاختبار', page: '2' });
    expect(f.children.map((x: { name: string; inQurba: boolean; otherParents: number }) => [x.name, x.inQurba, x.otherParents])).toEqual([['آل الاصطناعي', false, 0], ['آل البعيد', false, 1]]);
    // What waits for review is listed apart, with its reference.
    expect(f.pending.map((x: { text: string }) => x.text)).toEqual(['آل النموذجي من فخذ الثاني']);
    // Two references place آل البعيد differently: both narrations, never settled.
    const far = (await http().get(`/api/catalog/entities/${cat.far}`).set('cookie', c)).body;
    expect(far.parents.map((p: { name: string; claim: { source: { title: string } } }) => [p.name, p.claim.source.title]).sort()).toEqual([['بطن الأول', 'مرجع اصطناعي ثانٍ'], ['فخذ الثاني', 'مرجع اصطناعي للاختبار']]);
    const s = (await http().get(`/api/catalog/entities/${cat.synth}`).set('cookie', c)).body;
    expect(s.facts.map((x: { text: string }) => x.text)).toEqual(['موطن آل الاصطناعي الرياض']);
  });

  it('open review: any verified member approves with a reason; the decision is kept with who made it', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().post(`/api/catalog/assertions/${cat.pending}/review`).set('cookie', c).send({ decision: 'approve' })).body).toEqual({ error: 'reason_required' });
    expect((await http().post(`/api/catalog/assertions/${cat.pending}/review`).set('cookie', c).send({ decision: 'approve', reason: 'مطابق للمرجع' })).body).toEqual({ status: 'approved' });
    const f = (await http().get(`/api/catalog/entities/${cat.fakhdh}`).set('cookie', c)).body;
    expect(f.children.map((x: { name: string }) => x.name)).toContain('آل النموذجي');
    expect(f.pending).toEqual([]);
    const ev = (await ctx.pool.query(`select actor, reason from lineage_review_event where assertion_id = $1 order by id desc limit 1`, [cat.pending])).rows[0];
    expect(ev.reason).toBe('مطابق للمرجع');
    expect(ev.actor).toMatch(/^account:/);
    const m = (await http().get(`/api/catalog/entities/${cat.model}`).set('cookie', c)).body;
    expect(m.parents[0].claim.reviewer).toBe('فهد');
    // A dispute moves it to «مختلف عليها»; it is no longer shown as settled.
    expect((await http().post(`/api/catalog/assertions/${cat.pending}/review`).set('cookie', c).send({ decision: 'dispute', reason: 'في مرجع آخر غير ذلك' })).body).toEqual({ status: 'disputed' });
    const f2 = (await http().get(`/api/catalog/entities/${cat.fakhdh}`).set('cookie', c)).body;
    expect(f2.children.map((x: { name: string }) => x.name)).not.toContain('آل النموذجي');
    expect(f2.disputed.map((x: { text: string; reason: string }) => [x.text, x.reason])).toEqual([['آل النموذجي من فخذ الثاني', 'في مرجع آخر غير ذلك']]);
  });

  it('a member links the catalog family to his own Qurba family: «في قُربى», with no counts or names', async () => {
    const c = await verified(ctx, 'fahd');
    const s = (await http().get(`/api/catalog/entities/${cat.synth}`).set('cookie', c)).body;
    expect(s.qurba).toBeNull();
    expect(s.linkable).toEqual([expect.objectContaining({ name: 'الاصطناعي', suggested: true })]);
    const other = (await ctx.pool.query(`insert into kin_group (kind, name) values ('family', 'غيرهم') returning id`)).rows[0].id;
    expect((await http().post(`/api/catalog/entities/${cat.synth}/link`).set('cookie', c).send({ groupId: other })).body).toEqual({ error: 'not_your_family' }); // only his own family
    expect((await http().post(`/api/catalog/entities/${cat.fakhdh}/link`).set('cookie', c).send({ groupId: s.linkable[0].id })).body).toEqual({ error: 'not_your_family' }); // a family to a family entry
    const linked = (await http().post(`/api/catalog/entities/${cat.synth}/link`).set('cookie', c).send({ groupId: s.linkable[0].id })).body;
    expect(linked.qurba).toEqual({ groupId: s.linkable[0].id });
    const f = (await http().get(`/api/catalog/entities/${cat.fakhdh}`).set('cookie', c)).body;
    expect(f.children.find((x: { name: string }) => x.name === 'آل الاصطناعي')).toEqual(expect.objectContaining({ inQurba: true, groupId: s.linkable[0].id }));
    expect(JSON.stringify(f)).not.toMatch(/فهد|عبدالله|members|total/);
    // The family page points to its catalog entry.
    expect((await http().get(`/api/groups/${s.linkable[0].id}`).set('cookie', c)).body.catalogId).toBe(cat.synth);
    expect((await http().get('/api/catalog/tribes').set('cookie', c)).body[0]).toMatchObject({ inQurba: 1 });
  });
  it('D-111: lists deep descendant families and aliases, and hides a sourced biography after its claim is disputed', async () => {
    const c = await verified(ctx, 'fahd');
    const ev = (await ctx.pool.query(`select e.id from lineage_evidence e join lineage_assertion a on a.id=e.assertion_id where a.subject_entity_id=$1 and a.predicate='located_in'`, [cat.synth])).rows[0].id;
    const revision = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    await ctx.pool.query(`insert into lineage_name(entity_id,name_ar,kind,source_unit_id) select $1,'آل البديل','historical',source_unit_id from lineage_evidence where id=$2`, [cat.synth,ev]);
    await ctx.pool.query(`insert into lineage_profile_revision(id,entity_id,version,author) values($1,$2,1,'owner:D-111/source-summaries')`,[revision,cat.synth]);
    const client=await ctx.pool.connect(); try { await client.query('begin'); await client.query(`insert into lineage_profile_paragraph values($1,1,'نبذة تركيبية مسندة.')`,[revision]); await client.query('insert into lineage_profile_citation values($1,1,$2)',[revision,ev]); await client.query('commit'); } finally {client.release();}
    const t = (await http().get(`/api/catalog/entities/${cat.tribe}`).set('cookie',c)).body;
    expect(t.families.map((x: {id:string})=>x.id).sort()).toEqual([cat.synth,cat.far].sort());
    expect(t.families.find((x: {id:string})=>x.id===cat.synth).aliases).toEqual(['آل البديل']);
    await http().post(`/api/catalog/assertions/${cat.pending}/review`).set('cookie',c).send({decision:'dispute',reason:'رواية مسندة مختلفة'});
    const withDispute=(await http().get(`/api/catalog/entities/${cat.tribe}`).set('cookie',c)).body;
    expect(withDispute.families.find((x:{id:string})=>x.id===cat.model)).toMatchObject({disputed:true});
    const f = (await http().get(`/api/catalog/entities/${cat.synth}`).set('cookie',c)).body;
    expect(f.profile).toEqual([expect.objectContaining({body:'نبذة تركيبية مسندة.',sources:[expect.objectContaining({page:'4'})]})]);
    const assertion=(await ctx.pool.query('select assertion_id from lineage_evidence where id=$1',[ev])).rows[0].assertion_id;
    expect((await http().post(`/api/catalog/assertions/${assertion}/review`).set('cookie',c).send({decision:'dispute',reason:'مراجعة الرواية في مصدر آخر'})).status).toBe(200);
    const changed=(await http().get(`/api/catalog/entities/${cat.synth}`).set('cookie',c)).body;
    expect(changed.profile).toEqual([]);
    expect(changed.unsettledProfile).toEqual([expect.objectContaining({status:'disputed',source:expect.objectContaining({page:'4'})})]);
  });

});

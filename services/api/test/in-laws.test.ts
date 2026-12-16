import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizeName } from '@qurba/arabic';
import { refreshAll } from '../src/kinship/graph';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-295 (7), D-298 «أصهار العائلة» (synthetic families, D-057). In the seeded family «الاصطناعي»: فهد and his sister
// نورة (children of عبدالله), and their distant cousin سلمان. We add فهد's wife ريم of «التجريبي» and نورة's husband
// ماجد of «المثالي». Viewers: سلمان (a man who is no mahram of either woman), نورة (a woman), فهد (ريم's husband and
// نورة's brother: a mahram of both).
describe.skipIf(!testUrl)('family in-laws (D-298)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  const P = () => ctx.demo.persons;
  let group = '';
  const rec = async (person: string) => (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1 limit 1', [person])).rows[0]!.id;
  /** A spouse from outside the family, as the app records one: name, typed family and father, a record and a marriage. */
  async function spouse(of: string, given: string, gender: 'm' | 'f', family: string | null, father: string, rel: { status?: string; limited?: boolean } = {}) {
    const id = (await ctx.pool.query<{ id: string }>(`insert into person (gender, life_status) values ($1, 'alive') returning id`, [gender])).rows[0]!.id;
    await ctx.pool.query('insert into person_name (person_id, given, family, ancestor_names, search_key) values ($1, $2, $3, $4, $5)', [id, given, family, [father], normalizeName(given)]);
    const r = (await ctx.pool.query<{ id: string }>(`insert into person_record (person_id, source) values ($1, 'user') returning id`, [id])).rows[0]!.id;
    const [husband, wife] = gender === 'm' ? [r, await rec(of)] : [await rec(of), r];
    await ctx.pool.query('insert into relation (type, from_record, to_record, status, limited_family_link) values ($1, $2, $3, $4, $5)',
      ['SPOUSE_OF', husband, wife, rel.status ?? 'confirmed', rel.limited ?? false]);
    await refreshAll(ctx.pool);
    return id;
  }
  const familyGroup = async (name: string) => (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', $1) returning id`, [name])).rows[0]!.id;
  const inLaws = async (cookie: string, id = group) => ctx.http().get(`/api/groups/${id}/in-laws`).set('cookie', cookie);
  const names = (list: { name: string; couples: unknown[] }[]) => list.map(f => [f.name, f.couples.length]);
  const accountOf = async (person: string) => (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [person])).rows[0]!.account_id;

  let reem = '', majid = '';
  beforeEach(async () => {
    ctx.demo = await resetDb(ctx.pool);
    group = (await ctx.pool.query<{ id: string }>(`select id from kin_group where kind = 'family' and name = $1`, [ctx.demo.family])).rows[0]!.id;
    reem = await spouse(P().fahd!, 'ريم', 'f', 'التجريبي', 'منصور');
    majid = await spouse(P().noura!, 'ماجد', 'm', 'المثالي', 'حمد');
  });

  it('1: only a member of the family by lineage gets the page; anyone else gets 404 with nothing in it', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    const other = await familyGroup('التجريبي');
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [reem, other]);
    const r = await inLaws(cs, other);
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/ريم|فهد|couples/);
    expect((await inLaws(cs, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('2: a man who is no mahram never sees a hidden wife, her family, her id or a count that includes her', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    const r = await inLaws(cs);
    expect(r.status).toBe(200);
    expect(r.body.sons).toEqual([]);
    const json = JSON.stringify(r.body);
    for (const leak of [reem, 'ريم بنت', '"ريم', 'التجريبي', 'منصور']) expect(json).not.toContain(leak);
  });

  it('3: the same wife appears when she widens her audience, and to a woman and to her mahram by default', async () => {
    const [cs, cn, cf] = [await verified(ctx, 'salman', 'خالد'), await verified(ctx, 'noura'), await verified(ctx, 'fahd')];
    for (const c of [cn, cf]) {
      const sons = (await inLaws(c)).body.sons;
      expect(names(sons)).toEqual([['التجريبي', 1]]);
      expect(sons[0].couples[0]).toEqual({ ours: { personId: P().fahd, name: 'فهد بن عبدالله' }, theirs: { personId: reem, name: 'ريم بنت منصور' } });
    }
    await ctx.pool.query(`insert into privacy_setting (person_id, presence_audience) values ($1, 'verified')`, [reem]);
    expect(names((await inLaws(cs)).body.sons)).toEqual([['التجريبي', 1]]);
  });

  it('4: a deceased wife is named to every verified relative (D-204)', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    await ctx.pool.query(`update person set life_status = 'deceased' where id = $1`, [reem]);
    expect(names((await inLaws(cs)).body.sons)).toEqual([['التجريبي', 1]]);
  });

  it('5: her family default (D-160) applies when she has not chosen; her own choice wins over it', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    const other = await familyGroup('التجريبي');
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [reem, other]);
    await ctx.pool.query(`insert into family_privacy_default (group_id, gender, profile, media, messaging, phone, city, presence)
      values ($1, 'f', 'verified', 'verified', 'verified', 'verified', 'verified', 'verified')`, [other]);
    const shown = (await inLaws(cs)).body.sons;
    expect(shown).toEqual([{ key: `g:${other}`, name: 'التجريبي', couples: [expect.objectContaining({ theirs: { personId: reem, name: 'ريم بنت منصور' } })] }]);
    await ctx.pool.query(`insert into privacy_setting (person_id, presence_audience) values ($1, 'mahrams_women')`, [reem]);
    const hidden = await inLaws(cs);
    expect(hidden.body.sons).toEqual([]);
    expect(JSON.stringify(hidden.body)).not.toMatch(new RegExp(`${reem}|ريم بنت|التجريبي|${other}`));
  });

  it('6: a hidden daughter stays as «كريمة» beside her husband, with no id and no name (D-154, non-strict rule)', async () => {
    const [cs, cf] = [await verified(ctx, 'salman', 'خالد'), await verified(ctx, 'fahd')];
    const r = await inLaws(cs);
    expect(r.body.daughters).toEqual([{ key: `n:${normalizeName('المثالي')}`, name: 'المثالي', couples: [
      { ours: { personId: null, name: 'كريمة بنت عبدالله' }, theirs: { personId: majid, name: 'ماجد بن حمد' } }] }]);
    const json = JSON.stringify(r.body);
    expect(json).not.toContain(P().noura!);
    expect(json).not.toContain('نورة');
    expect((await inLaws(cf)).body.daughters[0].couples[0].ours).toEqual({ personId: P().noura, name: 'نورة بنت عبدالله' });
  });

  it('7: a block either way drops the couple from the lists and the counts', async () => {
    const cs = await verified(ctx, 'salman', 'خالد');
    const mine = await accountOf(P().salman!);
    const acc = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
    await ctx.pool.query('update person set account_id = $1 where id = $2', [acc, majid]);
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [acc, mine]);
    let r = await inLaws(cs);
    expect(r.body.daughters).toEqual([]);
    expect(JSON.stringify(r.body)).not.toMatch(new RegExp(`${majid}|ماجد|المثالي`));
    await ctx.pool.query('delete from block');
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [mine, acc]);
    r = await inLaws(cs);
    expect(r.body.daughters).toEqual([]);
  });

  it('8: removed people, unconfirmed or disputed marriages and pending cross-family links are left out', async () => {
    const cf = await verified(ctx, 'fahd');
    await ctx.pool.query('update person set removed_at = now() where id = $1', [majid]);
    await spouse(P().salman!, 'هند', 'f', 'المؤقت', 'سالم', { status: 'unconfirmed' });
    await spouse(P().salman!, 'سارة', 'f', 'المختلف', 'سالم', { status: 'disputed' });
    await spouse(P().khalid!, 'منى', 'f', 'المعلق', 'سالم', { limited: true });
    const r = await inLaws(cf);
    expect(r.body.daughters).toEqual([]);
    expect(names(r.body.sons)).toEqual([['التجريبي', 1]]);
    expect(JSON.stringify(r.body)).not.toMatch(/ماجد|هند|سارة|منى|المؤقت|المختلف|المعلق/);
  });

  it('9: a merged family opens as the one it joined; an archived one falls back to the typed name; ordering is by name', async () => {
    const cf = await verified(ctx, 'noura'); // a woman sees the other wives too
    const old = await familyGroup('التجريبي القديم');
    const kept = await familyGroup('التجريبي');
    await ctx.pool.query('update kin_group set merged_into = $1 where id = $2', [kept, old]);
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [reem, old]);
    const husband = await familyGroup('المثالي الأرشيفي');
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [majid, husband]);
    await ctx.pool.query('update kin_group set archived_at = now() where id = $1', [husband]);
    const r = (await inLaws(cf)).body;
    expect(r.sons.map((f: { key: string }) => f.key)).toEqual([`g:${kept}`]);
    expect(r.daughters.map((f: { name: string }) => f.name)).toEqual(['المثالي']);
    await spouse(P().salman!, 'أروى', 'f', 'الأول', 'سالم');
    await spouse(P().khalid!, 'لمى', 'f', null, 'سالم');
    const sons = (await inLaws(cf)).body.sons.map((f: { name: string }) => f.name);
    expect(sons).toEqual(['الأول', 'التجريبي', 'لم تُذكر العائلة']);
  });
});

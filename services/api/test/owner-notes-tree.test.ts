import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { SessionsService } from '../src/identity/sessions.service';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// Owner's notes of 2026-11-16 on the tree and adding relatives (NEXT-RELEASE-INVENTORY.md §2: 6, 14, 20–24).
describe.skipIf(!testUrl)('owner’s notes: tree and relatives', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const kin = () => ctx.app.get(KinshipService).engineFor(P().fahd!);
  const khalid = async () => `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
  const add = (c: string, node: string, body: Record<string, unknown>) => addRelative(http(), c, `/api/persons/${node}/relatives`, body);

  it('20: the mother added to my son is my wife, stays visible to me, and a repeat is refused with a clear reason', async () => {
    const c = await verified(ctx, 'fahd');
    const ali = (await add(c, P().fahd!, { relation: 'son', name: { given: 'علي' }, alive: true })).body.personId;
    const m = await add(c, ali, { relation: 'mother', name: { given: 'هند' }, alive: true });
    expect(m.status).toBe(200);
    expect(m.body.hiddenFromYou).toBe(false);
    const k = (await kin())!;
    expect(k.marriages(P().fahd!).map(x => x.spouse)).toContain(m.body.personId);
    expect(k.parents(ali).sort()).toEqual([P().fahd, m.body.personId].sort());
    const focus = await http().get(`/api/tree/focus/${ali}`).set('cookie', c);
    expect(focus.body.person.mother?.name).toBe('هند');
    expect((await add(c, ali, { relation: 'mother', name: { given: 'هند' } })).body).toEqual({ error: 'mother_exists' });
    // «ليست زوجته» is respected when the member says so.
    const omar = (await add(c, P().fahd!, { relation: 'son', name: { given: 'عمر' } })).body.personId;
    const m2 = await add(c, omar, { relation: 'mother', name: { given: 'سارة' }, options: { spouseOfParent: false } });
    expect((await kin())!.marriages(P().fahd!).map(x => x.spouse)).not.toContain(m2.body.personId);
  });

  it('22: a wife I added to a cousin is offered as his son’s mother even when her tree name is masked', async () => {
    const k = await khalid();
    const w = await add(k, P().fahd!, { relation: 'wife', name: { given: 'ريم' }, alive: true });
    expect(w.body.hiddenFromYou).toBe(true); // a cousin's wife is not his mahram
    const son = (await add(k, P().fahd!, { relation: 'son', name: { given: 'بدر' } })).body.personId;
    const opts = await http().get(`/api/persons/${son}/mother-options`).set('cookie', k);
    expect(opts.body).toEqual([{ personId: w.body.personId, name: 'ريم' }]);
    expect((await http().put(`/api/persons/${son}/mother`).set('cookie', k).send({ personId: w.body.personId })).status).toBe(200);
    // Someone else's addition stays hidden from him, and is only counted.
    const c = await verified(ctx, 'fahd');
    const w2 = await add(c, P().fahd!, { relation: 'wife', name: { given: 'لمى' } });
    const son2 = (await add(c, P().fahd!, { relation: 'son', name: { given: 'سعد' } })).body.personId;
    expect((await http().get(`/api/persons/${son2}/mother-options`).set('cookie', k)).body.map((x: { personId: string }) => x.personId)).not.toContain(w2.body.personId);
    const focus = (await http().get(`/api/tree/focus/${son}`).set('cookie', k)).body;
    expect(focus.person.mother).toMatchObject({ id: w.body.personId, name: 'كريمة', veiled: true });
    expect(JSON.stringify(focus)).not.toContain('"ريم"');
    const ch = await http().get(`/api/persons/${son2}/add-options`).set('cookie', k);
    // Superseded by U-5(a) (2026-12-11): never expose hidden person counts or existence to unauthorized viewers.
    expect(ch.body.hidden).toBe(0);
    expect(ch.body.mother).toBeNull();
    expect(JSON.stringify(ch.body)).not.toContain('لمى');
  });

  it('23: a new wife takes the children chosen for her; a brother is asked about his mother', async () => {
    const c = await verified(ctx, 'fahd');
    const ali = (await add(c, P().fahd!, { relation: 'son', name: { given: 'علي' } })).body.personId;
    const omar = (await add(c, P().fahd!, { relation: 'son', name: { given: 'عمر' } })).body.personId;
    const ch = await http().get(`/api/persons/${P().fahd}/add-options`).set('cookie', c);
    expect(ch.body.motherlessChildren.map((x: { name: string }) => x.name).sort()).toEqual(['علي', 'عمر']);
    const w = (await add(c, P().fahd!, { relation: 'wife', name: { given: 'هند' }, options: { children: [ali] } })).body.personId;
    const w2 = (await add(c, P().fahd!, { relation: 'wife', name: { given: 'منى' }, options: { children: [omar] } })).body.personId;
    expect((await kin())!.parents(ali)).toContain(w);
    expect((await kin())!.parents(omar)).toContain(w2);
    // Ali's brother from the other wife; another with the mother unknown.
    const b = (await add(c, ali, { relation: 'brother', name: { given: 'زياد' }, options: { siblingMother: w2 } })).body.personId;
    expect((await kin())!.parents(b).sort()).toEqual([P().fahd, w2].sort());
    const u = (await add(c, ali, { relation: 'sister', name: { given: 'دانة' }, options: { siblingMother: 'unknown' } })).body.personId;
    expect((await kin())!.parents(u)).toEqual([P().fahd]);
    expect((await add(c, ali, { relation: 'brother', name: { given: 'س' }, options: { siblingMother: P().noura } })).body).toEqual({ error: 'mother_invalid' });
    expect((await add(c, P().fahd!, { relation: 'wife', name: { given: 'س' }, options: { children: [P().khalid] } })).body).toEqual({ error: 'child_invalid' });
  });

  it('14: optional details while adding, and the names of someone who has not joined can be corrected', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await add(c, P().fahd!, { relation: 'son', name: { given: 'مازن' }, alive: true, options: { nickname: 'أبو الريش', birth: { calendar: 'hijri_umq', year: 1440 } } });
    const f = await http().get(`/api/persons/${r.body.personId}/facts`).set('cookie', c);
    expect(f.body.birth).toEqual({ calendar: 'hijri_umq', year: 1440 });
    expect(f.body.names).toMatchObject({ given: 'مازن', nickname: 'أبو الريش' });
    const s = await http().put(`/api/persons/${P().salman}/facts`).set('cookie', c).send({ life: 'alive', names: { given: 'سلمان', kunya: 'أبو خالد', family: '' } });
    expect(s.status).toBe(200);
    expect(s.body.names).toMatchObject({ given: 'سلمان', kunya: 'أبو خالد', family: null });
    expect((await http().put(`/api/persons/${P().salman}/facts`).set('cookie', c).send({ life: 'alive', names: { given: '' } })).body).toEqual({ error: 'name_invalid' });
    // A member keeps his own names.
    expect((await http().get(`/api/persons/${P().khalid}/facts`).set('cookie', c)).body.names).toBeNull();
  });

  it('21 and 24: «آل اصطناعي» and «الاصطناعي» are one family; the tribe shows on every relative, not only on my own page', async () => {
    const c = await verified(ctx, 'fahd');
    const fam = (await ctx.pool.query<{ id: string }>(`select group_id as id from membership where person_id = $1`, [P().fahd])).rows[0]!.id;
    const tribe = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('tribe', 'المثالية') returning id`)).rows[0]!.id;
    await ctx.pool.query('update kin_group set parent_group_id = $2 where id = $1', [fam, tribe]);
    // A copy of the family written differently (as an import made it), holding Salman.
    const dup = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'آل اصطناعي') returning id`)).rows[0]!.id;
    await ctx.pool.query('update membership set group_id = $2 where person_id = $1', [P().salman, dup]);
    await ctx.pool.query('select merge_family_duplicates()');
    expect((await ctx.pool.query('select merged_into from kin_group where id = $1', [dup])).rows[0].merged_into).toBe(fam);
    expect((await ctx.pool.query('select group_id from membership where person_id = $1', [P().salman])).rows).toEqual([{ group_id: fam }]);
    const t = await http().get(`/api/tree/focus/${P().salman}`).set('cookie', c);
    expect(t.body.person.tribe).toEqual({ id: tribe, name: 'المثالية' });
    // The old link still opens the family page.
    { const pg = await http().get(`/api/groups/${dup}`).set("cookie", c); expect(pg.body.id, JSON.stringify(pg.body)).toBe(fam); }
  });

  it('6: the drawn tree climbs to older grandfathers on request', async () => {
    const c = await verified(ctx, 'fahd');
    const b0 = await http().get(`/api/tree/branch/${P().salman}?up=0`).set('cookie', c);
    expect(b0.body.top).toBe(P().salman);
    expect(b0.body.canUp).toBe(true);
    const b = await http().get(`/api/tree/branch/${P().salman}?up=12`).set('cookie', c);
    expect(b.body.top).toBe(P().founder);
    expect(b.body.canUp).toBe(false);
  });
});

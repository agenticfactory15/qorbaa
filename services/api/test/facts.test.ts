import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';
import { TEMPLATES } from '../src/governance/policy';

// D-104: updating a relative's facts (alive or deceased, birth and death years). Demo: عبدالله (فهد's father) has not
// joined; نورة (فهد's sister) has; سلمان is a distant cousin.
describe.skipIf(!testUrl)('a relative’s facts (D-104)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('a verified relative records the death and the years of someone who has not joined; it is logged', async () => {
    const cf = await verified(ctx, 'fahd');
    const url = `/api/persons/${P().abdullah}/facts`;
    // This test is about the facts themselves: the family allows status changes directly (#152 governance is in governance.test.ts).
    await ctx.pool.query(`insert into family_policy (family_id, version, mode, rules) select id, 1, 'custom', $1 from kin_group where name = 'الاصطناعي'`,
      [JSON.stringify({ ...TEMPLATES.flexible, status_sensitive: { scope: 'ALL', approval: 'DIRECT' } })]);
    expect((await http().get(url).set('cookie', cf)).body).toMatchObject({ life: 'alive', can: 'all' });
    // Owner note 2026-12-16: عبدالله's family comes from his father; the founder has no father in the tree.
    expect((await http().get(url).set('cookie', cf)).body.familyFromFather).toBe(true);
    expect((await http().get(`/api/persons/${P().founder}/facts`).set('cookie', cf)).body.familyFromFather).toBe(false);
    expect((await http().put(url).set('cookie', cf).send({ life: 'deceased', birth: { calendar: 'hijri_umq', year: 1390 }, death: { calendar: 'hijri_umq', year: 1380 } })).body).toEqual({ error: 'death_before_birth' });
    expect((await http().put(url).set('cookie', cf).send({ life: 'deceased', birth: { calendar: 'hijri_umq', year: 1360 }, death: { calendar: 'greg', year: 3000 } })).body).toEqual({ error: 'year_invalid' });
    const r = await http().put(url).set('cookie', cf).send({ life: 'deceased', birth: { calendar: 'hijri_umq', year: 1360 }, death: { calendar: 'hijri_umq', year: 1440 } });
    expect(r.body).toMatchObject({ life: 'deceased', birth: { calendar: 'hijri_umq', year: 1360 }, death: { calendar: 'hijri_umq', year: 1440 } });
    const log = (await ctx.pool.query(`select payload_json from change_set where kind = 'person.facts'`)).rows;
    expect(log).toHaveLength(1);
    expect(log[0].payload_json.before.life_status).toBe('alive');
    // Back to alive clears the death.
    expect((await http().put(url).set('cookie', cf).send({ life: 'alive', birth: { calendar: 'hijri_umq', year: 1360 } })).body).toMatchObject({ life: 'alive', death: null });
    // Owner's note (2026-11-18): the city too, for someone who has not joined; kept when not sent.
    expect((await http().put(url).set('cookie', cf).send({ life: 'alive', cityId: 108410 })).body).toMatchObject({ city: 'الرياض', citySelection: { id: 108410, country: 'SA' } });
    expect((await http().put(url).set('cookie', cf).send({ life: 'alive' })).body).toMatchObject({ city: 'الرياض' });
    expect((await http().put(url).set('cookie', cf).send({ life: 'alive', city: '<x>' })).body).toEqual({ error: 'city_invalid' });
    expect((await http().put(url).set('cookie', cf).send({ life: 'alive', cityId: null })).body).toMatchObject({ city: null, citySelection: null });
  });

  it('a joined member keeps his own facts; only a first-degree relative may record his death (D-218); strangers see nothing', async () => {
    await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    const ca = await verified(ctx, 'abdullah', 'إبراهيم');
    const cs = await verified(ctx, 'salman', 'خالد');
    const url = `/api/persons/${P().noura}/facts`;
    expect((await http().get(url).set('cookie', cf)).body.can).toBe('none'); // her brother is second degree
    expect((await http().get(url).set('cookie', ca)).body.can).toBe('death'); // her father
    expect((await http().put(url).set('cookie', ca).send({ life: 'alive', birth: { calendar: 'greg', year: 1990 } })).body).toEqual({ error: 'registered_member' });
    expect((await http().get(`/api/persons/${P().fahd}/facts`).set('cookie', cs)).body.can).toBe('none');
    expect((await http().get(`/api/persons/${P().fahd}/facts`).set('cookie', cf)).body.can).toBe('own');
    expect((await http().get(url).set('cookie', cs)).status).toBe(404); // D-101: he does not see her
    expect((await http().put(url).set('cookie', cf).send({ life: 'deceased' })).body).toEqual({ error: 'registered_member' });
    expect((await http().put(url).set('cookie', ca).send({ life: 'deceased', death: { calendar: 'hijri_umq', year: 1447 } })).body).toMatchObject({ life: 'deceased' });
  });
});

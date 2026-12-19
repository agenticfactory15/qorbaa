import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizeName } from '@qurba/arabic';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-310: the platform admin's family page shows the four-part name (name, father, grandfather, family), opens one person's
// details (audited) and shows each family's app with its state. Synthetic family «الاصطناعي» (D-057):
// إبراهيم ← سعد ← خالد ← سلمان, and إبراهيم ← عبدالله ← فهد / نورة.
describe.skipIf(!testUrl)('admin family page: four-part names, person details and the family app (D-310)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const accOf = async (k: string) => (await ctx.pool.query('select account_id from person where id = $1', [P()[k]])).rows[0].account_id as string;
  async function admin() {
    const cookie = await verified(ctx, 'fahd');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf('fahd')]);
    await http().post('/api/auth/password').set('cookie', cookie).send({ email: 'd307-admin@example.test', password: 'admin password' }).expect(200);
    await http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' }).expect(200);
    return cookie;
  }
  const family = async () => (await ctx.pool.query("select id from kin_group where kind = 'family' and name = 'الاصطناعي'")).rows[0].id as string;

  it('names search results and moderators by name, father, grandfather and family, from the tree', async () => {
    const a = await admin();
    const g = await family();
    const base = `/api/admin/families/${g}/people`;
    const { body: salman } = await http().get(base).query({ q: 'سلمان' }).set('cookie', a).expect(200);
    expect(salman).toEqual([expect.objectContaining({ id: P().salman, name: 'سلمان', fullName: 'سلمان خالد سعد الاصطناعي' })]);
    // A woman: the admin already saw her name and her father's here (D-165); only the grandfather and the family are added.
    const { body: noura } = await http().get(base).query({ q: 'نورة' }).set('cookie', a).expect(200);
    expect(noura).toEqual([expect.objectContaining({ id: P().noura, fullName: 'نورة عبدالله إبراهيم الاصطناعي' })]);
    await verified(ctx, 'noura');
    await http().post('/api/admin/moderators').set('cookie', a).send({ groupId: g, personId: P().noura }).expect(200);
    const fam = (await http().get('/api/admin/families').set('cookie', a).expect(200)).body.find((f: { id: string }) => f.id === g);
    expect(fam.moderators).toContainEqual({ personId: P().noura, name: 'نورة', fullName: 'نورة عبدالله إبراهيم الاصطناعي' });
    expect(fam.moderator).toBe(fam.moderators[0].name);
  });

  it('continues the line with the names typed on the last record, and uses the fourth name when there is no family name', async () => {
    const a = await admin();
    const g = await family();
    await ctx.pool.query("update person_name set ancestor_names = '{محمد,ناصر}' where person_id = $1", [P().founder]);
    const details = (await http().get(`/api/admin/families/${g}/people/${P().salman}/details`).set('cookie', a).expect(200)).body;
    expect(details.lineage).toEqual(['سلمان', 'خالد', 'سعد', 'إبراهيم', 'محمد', 'ناصر']);
    expect(details.fullName).toBe('سلمان خالد سعد الاصطناعي');
    // A record with no father in the tree and no family name: the typed names make the four.
    const p = (await ctx.pool.query("insert into person (gender, life_status) values ('m', 'alive') returning id")).rows[0].id;
    await ctx.pool.query("insert into person_name (person_id, given, ancestor_names, search_key) values ($1, 'ماجد', '{تركي,سالم,بدر,عمر}', $2)", [p, normalizeName('ماجد')]);
    await ctx.pool.query("insert into person_record (person_id, source) values ($1, 'user')", [p]);
    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [p, g]);
    const { body: found } = await http().get(`/api/admin/families/${g}/people`).query({ q: 'ماجد' }).set('cookie', a).expect(200);
    // He is a lineage member, so the family group's name is his family name.
    expect(found[0].fullName).toBe('ماجد تركي سالم الاصطناعي');
  });

  it('opens one person only for a stepped-up admin, inside the family, and records each opening', async () => {
    const member = await verified(ctx, 'noura');
    const g = await family();
    const path = `/api/admin/families/${g}/people/${P().noura}/details`;
    await http().get(path).set('cookie', member).expect(403);
    const a = await admin();
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'اختبار آخر') returning id")).rows[0].id;
    await http().get(`/api/admin/families/${other}/people/${P().noura}/details`).set('cookie', a).expect(404);
    await http().get(`/api/admin/families/${g}/people/not-an-id/details`).set('cookie', a).expect(404);
    await ctx.pool.query("update person set phone_e164 = '+12025550123', birth_calendar = 'greg', birth_year = 2000 where id = $1", [P().noura]);
    const { body } = await http().get(path).set('cookie', a).expect(200);
    expect(body).toMatchObject({
      id: P().noura, fullName: 'نورة عبدالله إبراهيم الاصطناعي', lineage: ['نورة', 'عبدالله', 'إبراهيم'], familyName: 'الاصطناعي',
      gender: 'f', life: 'alive', birth: { calendar: 'greg', year: 2000 }, death: null, phone: '+12025550123',
      account: { id: await accOf('noura'), status: 'active', since: expect.any(String) }, moderator: false, platformAdmin: false,
    });
    // Nothing private is part of the details (D-216).
    expect(Object.keys(body).sort()).toEqual(['account', 'birth', 'city', 'death', 'familyName', 'fullName', 'gender', 'id', 'kunya', 'life', 'lineage', 'moderator', 'nickname', 'phone', 'platformAdmin'].sort());
    const deceased = (await http().get(`/api/admin/families/${g}/people/${P().saad}/details`).set('cookie', a).expect(200)).body;
    expect(deceased).toMatchObject({ life: 'deceased', account: null, fullName: 'سعد إبراهيم الاصطناعي' });
    const self = (await http().get(`/api/admin/families/${g}/people/${P().fahd}/details`).set('cookie', a).expect(200)).body;
    expect(self).toMatchObject({ platformAdmin: true });
    expect((await ctx.pool.query("select object_ref, detail->>'family' as family from audit_log where action = 'admin.person_view' order by id")).rows)
      .toEqual([`person:${P().noura}`, `person:${P().saad}`, `person:${P().fahd}`].map(object_ref => ({ object_ref, family: g })));
  });

  it('D-312: names the family for the app wizard, for the platform admin of a family he is not in, and for nobody else', async () => {
    const before = process.env.FAMILY_APPS_ENABLED;
    process.env.FAMILY_APPS_ENABLED = '1';
    try {
      const member = await verified(ctx, 'noura');
      const a = await admin();
      const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'الوادي الاصطناعي') returning id")).rows[0].id as string;
      // The member family page refuses him (he is not in it); the wizard's own route names it.
      await http().get(`/api/groups/${other}`).set('cookie', a).expect(res => expect(res.status).not.toBe(200));
      expect((await http().get(`/api/family-apps/${other}/family`).set('cookie', a).expect(200)).body).toEqual({ id: other, name: 'الوادي الاصطناعي' });
      await http().get(`/api/family-apps/${other}/family`).set('cookie', member).expect(403);
      await http().get(`/api/family-apps/${other}/family`).expect(401);
      await http().get('/api/family-apps/not-an-id/family').set('cookie', a).expect(404);
    } finally {
      if (before === undefined) delete process.env.FAMILY_APPS_ENABLED; else process.env.FAMILY_APPS_ENABLED = before;
    }
  });

  it('shows each family app with its state; the admin opens its console and suspends and restores it', async () => {
    const before = process.env.FAMILY_APPS_ENABLED;
    process.env.FAMILY_APPS_ENABLED = '1';
    try {
      const a = await admin();
      const g = await family();
      const list = async () => (await http().get('/api/admin/families').set('cookie', a).expect(200)).body.find((f: { id: string }) => f.id === g);
      expect(await list()).toMatchObject({ app: null, appsEnabled: true });
      const app = (await ctx.pool.query(
        `insert into family_app (kin_group_id, subdomain_label, status, draft) values ($1, 'synthetic-d307', 'draft', '{}'::jsonb) returning id`, [g])).rows[0].id;
      expect((await list()).app).toEqual({ id: app, address: 'synthetic-d307', status: 'draft', entitlement: 'active', published: false, unpublishedChanges: true, installed: false });
      // The console the family's moderators use opens for the platform admin too.
      expect((await http().get(`/api/family-apps/${g}/draft`).set('cookie', a).expect(200)).body).toMatchObject({ id: app, status: 'draft' });
      const entitlement = `/api/admin/family-apps/${app}/entitlement`;
      await http().put(entitlement).set('cookie', a).send({ status: 'suspended', reason: 'مراجعة اختبارية' }).expect(200);
      expect((await list()).app).toMatchObject({ status: 'suspended' });
      // Restoring a never-published app returns it to draft; «published» needs a published version.
      await http().put(entitlement).set('cookie', a).send({ status: 'published', reason: 'إعادة' }).expect(409, { error: 'not_published_yet' });
      await http().put(entitlement).set('cookie', a).send({ status: 'draft', entitlementState: 'trial', reason: 'إعادة' }).expect(200);
      expect((await list()).app).toMatchObject({ status: 'draft', entitlement: 'trial' });
      expect((await ctx.pool.query("select count(*)::int as n from audit_log where action = 'family_app.entitlement'")).rows[0].n).toBe(2);
    } finally {
      if (before === undefined) delete process.env.FAMILY_APPS_ENABLED; else process.env.FAMILY_APPS_ENABLED = before;
    }
  });
});

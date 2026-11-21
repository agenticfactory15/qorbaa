import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPerson, addRelation } from '../src/persons/persons';
import { PolicyService } from '../src/policy/policy.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

describe.skipIf(!testUrl)('family privacy defaults', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });

  it('applies by subject family without widening account gates and preserves individual choices', async () => {
    const { persons } = ctx.demo;
    const http = ctx.http;
    const admin = await verified(ctx, 'fahd');
    const cousin = await verified(ctx, 'salman');
    const group = (await ctx.pool.query("select id from kin_group where kind = 'family'")).rows[0].id;
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'عائلة الاختبار الثانية') returning id")).rows[0].id;
    const extra = await createPerson(ctx.pool, { name: { given: 'سارة' }, gender: 'f', life: 'alive', createdBy: null, groupId: other });
    const father = (await ctx.pool.query('select id from person_record where person_id = $1', [persons.abdullah])).rows[0].id;
    await addRelation(ctx.pool, 'PARENT_OF', father, extra.recordId, 'confirmed', null, null);
    const path = `/api/admin/families/${group}/privacy-defaults`;
    const policy = ctx.app.get(PolicyService);
    const search = (q: string) => http().get('/api/tree/search').query({ q }).set('cookie', cousin);
    const focus = () => http().get(`/api/tree/focus/${persons.noura}`).set('cookie', cousin);
    const print = () => http().get(`/api/tree/print/${persons.abdullah}`).set('cookie', cousin);
    const audience = (v: 'verified' | 'close' | 'self' | 'mahrams_women') => ({
      profile: v, media: v, messaging: v, phone: v, city: v,
    });

    expect((await search('نورة')).body).toEqual([]);
    expect((await focus()).body.person).toMatchObject({ id: persons.noura, name: 'كريمة' });
    expect((await print()).body.nodes).toContainEqual(expect.objectContaining({ id: persons.noura, name: 'كريمة' }));
    expect((await http().get(path).set('cookie', admin)).body.error).toBe('not_admin');
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type) values ((select account_id from person where id = $1), 'super_admin', 'global')", [persons.fahd]);
    expect((await http().get(path).set('cookie', admin)).body.error).toBe('step_up_required');
    await http().post('/api/auth/password').set('cookie', admin).send({ email: 'privacy@example.test', password: 'admin password' });
    expect((await http().post('/api/admin/step-up').set('cookie', admin).send({ password: 'admin password' })).status).toBe(200);
    const set = (men: ReturnType<typeof audience>, women: Record<string, string>) => http().put(path).set('cookie', admin).send({ men, women });
    const women = { ...audience('verified'), presence: 'verified' };
    expect((await set(audience('mahrams_women'), women)).body.error).toBe('family_privacy_invalid');
    expect((await set(audience('close'), women)).body).toEqual({ men: audience('close'), women });
    expect((await http().get('/api/privacy').set('cookie', cousin)).body.audiences).toEqual(audience('close'));
    expect(await policy.subject(persons.noura!)).toMatchObject({ accountId: null, audiences: audience('verified') });
    expect(await policy.visible(persons.salman!, persons.noura!, ['phone', 'city', 'messaging', 'media', 'profile'])).toEqual(new Set());
    expect((await search('نورة')).body).toContainEqual(expect.objectContaining({ id: persons.noura }));
    expect((await search('سارة')).body).toEqual([]);
    expect((await focus()).body.person).toMatchObject({ id: persons.noura, name: 'نورة' });
    expect((await print()).body.nodes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: persons.noura, name: 'نورة' }),
      expect.objectContaining({ id: extra.personId, name: 'كريمة' }),
    ]));

    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [persons.noura, other]);
    expect((await search('نورة')).body).toEqual([]);
    await ctx.pool.query('delete from membership where person_id = $1 and group_id = $2', [persons.noura, other]);

    const member = await verified(ctx, 'noura');
    const own = () => http().get('/api/privacy').set('cookie', member);
    expect((await own()).body).toMatchObject({ audiences: audience('verified'), presence: 'verified', inherited: { phone: true, city: true } });
    expect((await http().put('/api/profile/phone').set('cookie', member).send({ phone: '0551234567' })).status).toBe(200);
    expect((await own()).body.inherited.phone).toBe(true);
    await http().put('/api/privacy').set('cookie', member).send({ field: 'phone', audience: 'self' });
    await http().put('/api/privacy/presence').set('cookie', member).send({ audience: 'verified' });
    expect((await set(audience('close'), { ...audience('mahrams_women'), presence: 'mahrams_women' })).status).toBe(200);
    expect((await own()).body).toMatchObject({
      audiences: { ...audience('mahrams_women'), phone: 'self' },
      presence: 'verified', inherited: { phone: false, city: true, presence: false },
    });
    const reset = await http().put('/api/privacy').set('cookie', member).send({ field: 'phone', audience: null });
    expect(reset.body).toMatchObject({ audiences: { phone: 'mahrams_women' }, inherited: { phone: true } });
    expect((await http().put('/api/privacy/presence').set('cookie', member).send({ audience: null })).body).toMatchObject({ presence: 'mahrams_women' });
    expect((await search('نورة')).body).toEqual([]);
  });
});

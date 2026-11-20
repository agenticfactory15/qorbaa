import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate, tx } from '../src/db/db';
import { KinshipService } from '../src/kinship/kinship.service';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Profile completion after verification (FR-007, UX-SPEC §8.1 step 4, D-046, D-059, D-060, D-063, D-064).
describe.skipIf(!testUrl)('profile completion (FR-007)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('needs a session', async () => {
    expect((await http().get('/api/profile')).status).toBe(401);
  });

  it('starts empty with default audiences and a private 0 % indicator; men are never offered «المحارم والنساء فقط»', async () => {
    const c = await verified(ctx, 'fahd');
    const r = await http().get('/api/profile').set('cookie', c);
    expect(r.body).toMatchObject({
      gender: 'm', givenName: 'فهد', birth: null, city: null, phone: null, personId: P().fahd,
      audiences: { phone: 'verified', city: 'verified' }, audienceOptions: ['verified', 'close', 'self'],
      mother: null, spouses: [], milkMothers: [], maternalUncles: [],
      // D-119: his father and his sister نورة are recorded (2 of 9); joining is separate (invites).
      completion: { percent: 22, next: 'birth', self: { done: 0, total: 3 }, family: { done: 2, total: 6 }, invites: { joined: 0, total: 2 } },
    });
    expect((await http().put('/api/profile/audience').set('cookie', c).send({ field: 'phone', audience: 'mahrams_women' })).body).toEqual({ error: 'audience_invalid' });
  });

  it('women are offered «المحارم والنساء فقط» and can choose it', async () => {
    const c = await verified(ctx, 'noura');
    const r = await http().put('/api/profile/phone').set('cookie', c).send({ phone: '٠٥٥١٢٣٤٥٦٧', audience: 'mahrams_women' });
    expect(r.status).toBe(200);
    expect(r.body.audienceOptions).toEqual(['verified', 'close', 'mahrams_women', 'self']);
    expect(r.body.phone).toBe('+966551234567');
    expect(r.body.audiences.phone).toBe('mahrams_women');
  });

  it('saves birth year (هـ or م), city and phone, validates them, and logs each change without the value', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'hijri_umq', year: 1500 })).body).toEqual({ error: 'year_invalid' });
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'greg', year: 2099 })).body).toEqual({ error: 'year_invalid' });
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'x', year: 1400 })).body).toEqual({ error: 'calendar_invalid' });
    expect((await http().put('/api/profile/birth').set('cookie', c).send({ calendar: 'hijri_umq', year: 1410 })).body.birth).toEqual({ calendar: 'hijri_umq', year: 1410 });
    expect((await http().put('/api/profile/phone').set('cookie', c).send({ phone: '123' })).body).toEqual({ error: 'phone_invalid' });
    expect((await http().put('/api/profile/city').set('cookie', c).send({ city: '  ' })).body).toEqual({ error: 'city_invalid' });
    const r = await http().put('/api/profile/city').set('cookie', c).send({ city: ' الرياض ', audience: 'close' });
    expect(r.body.city).toBe('الرياض');
    expect(r.body.audiences).toEqual({ phone: 'verified', city: 'close' });
    const p = await http().put('/api/profile/phone').set('cookie', c).send({ phone: '+971 50 123 4567' });
    expect(p.body.phone).toBe('+971501234567');
    expect(p.body.completion).toMatchObject({ percent: 56, self: { done: 3, total: 3 }, next: 'mother' }); // 5 of 9 (D-119)
    const log = await ctx.pool.query(`select kind, payload_json::text as p from change_set order by created_at`);
    expect(log.rows.map(x => x.kind)).toEqual(['profile.birth', 'profile.city', 'profile.phone']);
    expect(log.rows.map(x => x.p).join()).not.toMatch(/الرياض|971501234567/);
  });

  it('adds his mother (separate name fields) and wife as new persons; a second mother is refused', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: '' } })).body).toEqual({ error: 'name_invalid' });
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'هيا1' } })).body).toEqual({ error: 'name_invalid' });
    const m = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false });
    expect(m.body.mother).toEqual({ given: 'هيا', alive: false, confirmed: true });
    expect(m.body.completion.percent).toBe(33); // father, mother, sister: 3 of 9 (D-119)
    const n = await ctx.pool.query(`select pn.family, pn.ancestor_names, p.gender from person_name pn join person p on p.id = pn.person_id where pn.given = 'هيا'`);
    expect(n.rows).toEqual([{ family: 'المثالي', ancestor_names: ['محمد'], gender: 'f' }]);
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'سارة' } })).status).toBe(409);
    const w = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'spouse', name: { given: 'ريم' }, alive: true });
    expect(w.body.spouses).toEqual([{ given: 'ريم', alive: true, confirmed: true }]);
    const g = await ctx.pool.query(`select p.gender from person p join person_name pn on pn.person_id = p.id where pn.given = 'ريم'`);
    expect(g.rows[0].gender).toBe('f');
  });

  it('records a new milk mother immediately and includes the member’s children in the kinship', async () => {
    const c = await verified(ctx, 'fahd');
    const son = await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c)
      .send({ relation: 'son', name: { given: 'سعود' } });
    const engine = ctx.app.get(KinshipService);
    await engine.engineFor(P().fahd!); // An immediate read must also invalidate a warmed cache.
    const r = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'milk_mother', name: { given: 'لطيفة' } });
    expect(r.body.milkMothers).toEqual([{ given: 'لطيفة', alive: null, confirmed: true }]);
    expect((await ctx.pool.query('select conditions_state, confirmed_at from nursing')).rows).toEqual([{ conditions_state: 'recorded', confirmed_at: null }]);
    const focus = await http().get('/api/tree/focus/me').set('cookie', c);
    expect(focus.body.person.mother).toBeNull(); // Blood lineage is still distinct.
    const mother = focus.body.person.milkMothers[0];
    expect(mother).toMatchObject({ name: 'لطيفة' });
    const kin = (await engine.engineFor(P().fahd!))!;
    expect(kin.title(son.body.personId, mother.id)).toBe('جدتك لأبيك من الرضاعة');
    expect(kin.mahram(mother.id, son.body.personId)).toBe('mahram');
    expect(kin.mahram(mother.id, P().abdullah!)).toBe('not_mahram');
    const cousin = await verified(ctx, 'salman');
    const masked = await http().get(`/api/tree/focus/${P().fahd}`).set('cookie', cousin);
    expect(masked.body.person.milkMothers).toMatchObject([{ id: mother.id, name: 'كريمة', veiled: true }]);
  });

  it('links a visible existing woman once without creating a person', async () => {
    const c = await verified(ctx, 'fahd');
    const count = async () => (await ctx.pool.query('select count(*)::int as n from person')).rows[0].n;
    const before = await count();
    const link = (personId: string) => http().put(`/api/persons/${P().fahd}/milk-mother`).set('cookie', c).send({ personId });
    expect((await link(P().salman!)).status).toBe(404);
    const replies = await Promise.all([link(P().noura!), link(P().noura!)]);
    for (const response of replies) expect(response.body).toEqual({ state: 'confirmed' });
    expect(await count()).toBe(before);
    const relation = await ctx.pool.query(`select a.person_id as child, b.person_id as mother, r.status, n.conditions_state
      from nursing n join relation r on r.id = n.relation_id
      join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record`);
    expect(relation.rows).toEqual([{ child: P().fahd, mother: P().noura, status: 'confirmed', conditions_state: 'recorded' }]);
    expect((await http().get('/api/profile').set('cookie', c)).body.milkMothers).toEqual([{ given: 'نورة', alive: true, confirmed: true }]);
  });

  it('resets old pending links and removes only a standalone record created for the old flow', async () => {
    const c = await verified(ctx, 'fahd');
    const fixture = await tx(ctx.pool, async db => {
      const records = (await db.query<{ id: string; person_id: string }>(
        'select id, person_id from person_record where person_id = any($1)', [[P().fahd, P().noura, P().salman]])).rows;
      const rec = (key: string) => records.find(r => r.person_id === P()[key])!.id;
      const actor = ctx.demo.inviterAccountId;
      const cs = await changeSet(db, actor, 'profile.add_milk_mother', { person: P().fahd });
      const onlyMilk = await createPerson(db, { name: { given: 'لطيفة' }, gender: 'f', life: 'alive', createdBy: actor });
      const old = await addRelation(db, 'NURSED_BY', rec('fahd'), onlyMilk.recordId, 'unconfirmed', actor, cs);
      const withOther = await createPerson(db, { name: { given: 'هيا' }, gender: 'f', life: 'alive', createdBy: actor });
      const oldWithOther = await addRelation(db, 'NURSED_BY', rec('fahd'), withOther.recordId, 'unconfirmed', actor, cs);
      const blood = await addRelation(db, 'PARENT_OF', withOther.recordId, rec('salman'), 'confirmed', actor, null);
      const linkCs = await changeSet(db, actor, 'relative.link_milk_mother', { person: P().fahd, mother: P().noura });
      const linked = await addRelation(db, 'NURSED_BY', rec('fahd'), rec('noura'), 'unconfirmed', actor, linkCs);
      await db.query('insert into nursing (relation_id) select unnest($1::uuid[])', [[old, oldWithOther, linked]]);
      const historical = await addRelation(db, 'NURSED_BY', rec('salman'), rec('noura'), 'confirmed', actor, null);
      await db.query("insert into nursing (relation_id, conditions_state) values ($1, 'confirmed_by_her')", [historical]);
      return { onlyMilk, withOther, old, oldWithOther, linked, blood, historical, cs, linkCs };
    });
    // Run the new migration through the app's migration runner on a disposable schema with legacy rows.
    const migration = '043_record_milk_mothers.sql';
    await ctx.pool.query('delete from schema_migration where name = $1', [migration]);
    expect(await migrate(ctx.pool)).toEqual([migration]);
    expect(await migrate(ctx.pool)).toEqual([]);
    const removed = async (id: string) => (await ctx.pool.query('select removed_at is not null as removed from person where id = $1', [id])).rows[0].removed;
    expect(await removed(fixture.onlyMilk.personId)).toBe(true);
    expect(await removed(fixture.withOther.personId)).toBe(false);
    expect(await removed(P().noura!)).toBe(false);
    for (const id of [fixture.old, fixture.oldWithOther, fixture.linked]) {
      expect((await ctx.pool.query('select id from relation where id = $1', [id])).rowCount).toBe(0);
    }
    for (const id of [fixture.blood, fixture.historical]) {
      expect((await ctx.pool.query('select id from relation where id = $1', [id])).rowCount).toBe(1);
    }
    expect((await ctx.pool.query("select count(*)::int as n from change_set where id = any($1) and state = 'reverted'", [[fixture.cs, fixture.linkCs]])).rows[0].n).toBe(2);
    const again = await http().put(`/api/persons/${P().fahd}/milk-mother`).set('cookie', c).send({ personId: P().noura });
    expect(again.body).toEqual({ state: 'confirmed' });
  });

  it('enforces the name audience in both the milk-mother search and the link endpoint', async () => {
    const c = await verified(ctx, 'fahd');
    const hidden = await http().post(`/api/persons/${P().khalid}/relatives`).set('cookie', c)
      .send({ relation: 'wife', name: { given: 'لطيفة' }, alive: true });
    expect(hidden.body.hiddenFromYou).toBe(true);
    const matches = await http().get('/api/tree/search').set('cookie', c).query({ q: 'لطيفة', gender: 'f' });
    expect(matches.body).toEqual([]);
    const refused = await http().put(`/api/persons/${P().fahd}/milk-mother`).set('cookie', c).send({ personId: hidden.body.personId });
    expect(refused.status).toBe(404);
    expect((await ctx.pool.query('select relation_id from nursing')).rowCount).toBe(0);
  });

  it('edits only the signed-in member’s optional nickname and kunya', async () => {
    const c = await verified(ctx, 'fahd');
    const put = (body: unknown) => http().put('/api/profile/name-details').set('cookie', c).send(body as object);
    expect((await put({ nickname: 'نجم1', kunya: '' })).body).toEqual({ error: 'name_invalid' });
    expect((await put({ nickname: 'النجم', kunya: 'أبو محمد', personId: P().noura })).body).toMatchObject({
      personId: P().fahd, nickname: 'النجم', kunya: 'أبو محمد', givenName: 'فهد',
    });
    expect((await put({ nickname: '', kunya: '' })).body).toMatchObject({ nickname: null, kunya: null });
  });

  it('if his mother is deceased he can add a maternal uncle; her father is created once from her stored father name (D-064)', async () => {
    const c = await verified(ctx, 'fahd');
    expect((await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'maternal_uncle', name: { given: 'ناصر' } })).body).toEqual({ error: 'mother_missing' });
    await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false });
    await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'maternal_uncle', name: { given: 'ناصر' }, alive: true });
    const r = await http().post('/api/profile/kin').set('cookie', c).send({ kind: 'maternal_uncle', name: { given: 'سالم' } });
    expect(r.body.maternalUncles.map((u: { given: string }) => u.given).sort()).toEqual(['سالم', 'ناصر']);
    const gf = await ctx.pool.query(`select pn.given, pn.family from person_name pn where pn.given = 'محمد'`);
    expect(gf.rows).toEqual([{ given: 'محمد', family: 'المثالي' }]); // created once, family taken from her
  });

  it('the indicator counts living relatives of the 1st–3rd degree when they join (D-063), and only he sees it', async () => {
    const c = await verified(ctx, 'fahd');
    await verified(ctx, 'noura'); // his sister joins
    const r = await http().get('/api/profile').set('cookie', c);
    expect(r.body.completion.invites).toEqual({ joined: 1, total: 2 }); // father عبدالله and sister نورة; the deceased are not counted
    expect(r.body.completion.percent).toBe(22); // D-119: a relative joining is encouraged separately, never part of the percentage
  });

  it('D-119: «لا يوجد» leaves the denominator, «لا أعرف» does not, a recorded relative wins, and nothing is invented', async () => {
    const c = await verified(ctx, 'fahd');
    const people = async () => (await ctx.pool.query('select count(*)::int n from person')).rows[0].n;
    const before = await people();
    const d = (category: string, state: string | null) => http().put('/api/profile/declarations').set('cookie', c).send({ category, state });
    const r = await d('brothers', 'none');
    expect(r.body.completion.items.find((i: { key: string }) => i.key === 'brothers').state).toBe('none');
    expect(r.body.completion.percent).toBe(25); // 2 of 8: brothers no longer asked
    expect(await people()).toBe(before); // no brother invented
    expect((await d('sisters', 'none')).body).toEqual({ error: 'relatives_exist' }); // his sister نورة cannot be hidden by a declaration
    const u = await d('children', 'unknown');
    expect(u.body.completion.items.find((i: { key: string }) => i.key === 'children').state).toBe('unknown');
    expect(u.body.completion.percent).toBe(25); // «لا أعرف» is not «لا يوجد»
    await d('children', 'none');
    expect((await http().get('/api/profile').set('cookie', c)).body.completion.percent).toBe(29); // 2 of 7
    // He declared no children, then adds a son: the son counts and the declaration is set aside, no conflict.
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'مازن' } });
    const after = (await http().get('/api/profile').set('cookie', c)).body.completion;
    expect(after.items.find((i: { key: string }) => i.key === 'children')).toMatchObject({ state: 'done', count: 1 });
    expect(after.percent).toBe(38); // 3 of 8
    expect((await d('brothers', null)).body.completion.items.find((i: { key: string }) => i.key === 'brothers').state).toBe('missing'); // withdrawn
    expect((await d('father', 'none')).body).toEqual({ error: 'category_invalid' }); // everyone has a father
    const log = await ctx.pool.query(`select count(*)::int n from change_set where kind = 'profile.declaration'`);
    expect(log.rows[0].n).toBe(4);
  });
});

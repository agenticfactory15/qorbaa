import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { addRelation, createPerson } from '../src/persons/persons';
import { refreshComponents } from '../src/kinship/graph';
import { planned, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';
import { editAllowed } from '../src/moderation/edit-restriction';

// Ticket #147: edit restrictions (migration 056), central enforcement, hidden buttons and reports on edits. Synthetic family (D-057).
// Tree: إبراهيم → سعد → خالد → سلمان; إبراهيم → عبدالله → فهد, نورة. Direct family of فهد: عبدالله and نورة.
describe.skipIf(!testUrl)('edit restrictions', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = { id: string }>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const accountOf = async (person: string) => (await q<{ account_id: string }>('select account_id from person where id = $1', [person]))[0]!.account_id;
  const family = async () => (await q('select id from kin_group where name = \'الاصطناعي\''))[0]!.id;
  const moderator = async (person: string, group?: string) => ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accountOf(person), group ?? await family()]);
  const SECRET = 'سبب-خاص-٧٧';
  const restrict = (c: string, person: string, level: 'family' | 'self', extra: object = {}) => http().post('/api/moderation/restrictions').set('cookie', c).send({ accountPersonId: person, level, reason: SECRET, ...extra });
  /** A restriction written straight to the table, for scenarios that need a family without a session. */
  const insertRestriction = async (person: string, fam: string, level: 'family' | 'self') =>
    ctx.pool.query('insert into edit_restriction (account_id, family_id, level, reason, imposed_by) values ($1, $2, $3, $4, $5)', [await accountOf(person), fam, level, SECRET, ctx.demo.inviterAccountId]);
  const add = (c: string, to: string, relation: string, given: string) => http().post(`/api/persons/${to}/relatives`).set('cookie', c).send({ relation, name: { given }, alive: true, options: { sameNameOk: true } });
  const facts = (c: string, person: string, body: object = { life: 'alive' }) => http().put(`/api/persons/${person}/facts`).set('cookie', c).send(body);
  const refused = (r: { status: number; body: unknown }) => { expect(r.status).toBe(403); expect(r.body).toEqual({ error: 'not_allowed' }); };
  const allowed = (r: { status: number; body: unknown }, what = '') => expect(r.status, `${what} ${JSON.stringify(r.body)}`).toBeLessThan(300);
  /** A man of family F, another son of عبدالله, so he is connected to فهد and unregistered. */
  const brother = async (given: string) => {
    const b = await createPerson(ctx.pool, { name: { given }, gender: 'm', life: 'alive', createdBy: null, groupId: await family() });
    await addRelation(ctx.pool, 'PARENT_OF', (await q('select id from person_record where person_id = $1', [P().abdullah]))[0]!.id, b.recordId, 'confirmed', null, null);
    await refreshComponents(ctx.pool, [b.personId, P().abdullah!]);
    return b.personId;
  };
  /** A man of another family G, married to نورة, so he sits inside فهد's tree while his data belongs to G. */
  async function inLaw() {
    const g = (await q(`insert into kin_group (kind, name) values ('family', 'أخرى') returning id`))[0]!.id;
    const h = await createPerson(ctx.pool, { name: { given: 'ناصر' }, gender: 'm', life: 'alive', createdBy: null, groupId: g });
    const rec = (await q('select id from person_record where person_id = $1', [P().noura]))[0]!.id;
    await addRelation(ctx.pool, 'SPOUSE_OF', rec, h.recordId, 'confirmed', null, null);
    await refreshComponents(ctx.pool, [h.personId, P().noura!]);
    return { g, h: h.personId };
  }

  it('only an active moderator of family F imposes and lifts for F; one active row per member; a new level lifts the old', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    expect((await restrict(cf, P().noura!, 'self')).status).toBe(403); // a plain member
    const other = (await q(`insert into kin_group (kind, name) values ('family', 'ثانية') returning id`))[0]!.id;
    await moderator(P().noura!, other);
    expect((await restrict(cn, P().fahd!, 'self', { familyId: await family() })).status).toBe(403); // moderator of another family, not of F
    expect((await restrict(cs, P().fahd!, 'self', { familyId: other })).status).toBe(403);
    expect((await restrict(cs, P().fahd!, 'bad' as 'self')).status).toBe(400);
    expect((await http().post('/api/moderation/restrictions').set('cookie', cs).send({ accountPersonId: P().fahd, level: 'self', reason: 'x' })).status).toBe(400);
    expect((await restrict(cs, P().fahd!, 'family')).status).toBe(200);
    const first = (await q('select id from edit_restriction'))[0]!.id;
    expect((await restrict(cs, P().fahd!, 'family')).body.id).toBe(first); // same level: nothing new
    expect((await restrict(cs, P().fahd!, 'self')).status).toBe(200);
    const rows = await q<{ level: string; lifted_at: Date | null }>('select level, lifted_at from edit_restriction order by imposed_at, id');
    expect(rows.map(r => [r.level, r.lifted_at !== null])).toEqual([['family', true], ['self', false]]);
    const list = (await http().get('/api/moderation/restrictions').set('cookie', cs)).body;
    expect(list.restrictions).toHaveLength(1);
    expect(list.restrictions[0]).toMatchObject({ level: 'self', reason: SECRET, person: { personId: P().fahd } });
    expect((await http().get('/api/moderation/restrictions').set('cookie', cf)).status).toBe(403);
    // lift: only by a moderator of the family; the person can edit again; the row stays
    const id = list.restrictions[0].id;
    expect((await http().post(`/api/moderation/restrictions/${id}/lift`).set('cookie', cn)).status).toBe(404);
    expect((await http().post(`/api/moderation/restrictions/${id}/lift`).set('cookie', cs)).status).toBe(200);
    expect((await http().post(`/api/moderation/restrictions/${id}/lift`).set('cookie', cs)).status).toBe(404);
    allowed(await add(cf, P().fahd!, 'son', 'ماجد'));
    expect((await q('select id from edit_restriction')).length).toBe(2);
    const audit = await q<{ action: string }>(`select action from audit_log where action like 'moderator.edit_restrict%' order by at`);
    expect(audit.map(a => a.action)).toEqual(['moderator.edit_restrict', 'moderator.edit_restrict', 'moderator.edit_restriction_lift']);
  });

  it('the history is immutable: no delete, no edit, a restriction is lifted only once', async () => {
    await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await restrict(cs, P().fahd!, 'self');
    const id = (await q('select id from edit_restriction'))[0]!.id;
    await expect(ctx.pool.query('delete from edit_restriction where id = $1', [id])).rejects.toThrow(/append-only/);
    await expect(ctx.pool.query(`update edit_restriction set reason = 'تغيير' where id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(ctx.pool.query(`update edit_restriction set level = 'family' where id = $1`, [id])).rejects.toThrow(/append-only/);
    await ctx.pool.query('update edit_restriction set lifted_by = $2, lifted_at = now() where id = $1', [id, await accountOf(P().salman!)]);
    await expect(ctx.pool.query('update edit_restriction set lifted_at = null, lifted_by = null where id = $1', [id])).rejects.toThrow(/append-only/);
    await expect(ctx.pool.query('update edit_restriction set lifted_at = now() where id = $1', [id])).rejects.toThrow(/append-only/);
    await restrict(cs, P().fahd!, 'self');
    await expect(ctx.pool.query('insert into edit_restriction (account_id, family_id, level, reason, imposed_by) select account_id, family_id, level, reason, imposed_by from edit_restriction where lifted_at is null')).rejects.toThrow(/unique|duplicate/); // one active row
  });

  it('level «أسرته المباشرة»: himself and his direct family only; everything else is a generic 403', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const haya = (await add(cs, P().abdullah!, 'wife', 'هيا')).body.personId as string; // his stepmother: not a parent, so outside the direct family
    const turki = (await add(cs, P().khalid!, 'son', 'تركي')).body.personId as string; // an unregistered man outside his direct family
    await restrict(cs, P().fahd!, 'family');
    allowed(await http().put('/api/profile/birth').set('cookie', cf).send({ calendar: 'hijri_umq', year: 1410 }), 'own birth');
    allowed(await add(cf, P().fahd!, 'son', 'ماجد'), 'his son');
    allowed(await facts(cf, P().noura!, { life: 'alive' }), 'his sister');
    allowed(await add(cf, P().noura!, 'husband', 'سالم'), 'his sister\'s husband (a relation of his direct family)');
    // outside his direct family
    refused(await facts(cf, P().saad!, { life: 'deceased' }));
    refused(await facts(cf, P().founder!, { life: 'deceased' }));
    refused(await add(cf, P().salman!, 'son', 'سعيد'));
    refused(await add(cf, P().salman!, 'wife', 'هيا'));
    refused(await http().put(`/api/persons/${P().salman}/milk-mother`).set('cookie', cf).send({ personId: P().noura }));
    refused(await http().put(`/api/persons/${P().noura}/mother`).set('cookie', cf).send({ personId: haya })); // a relation with someone outside the direct family
    refused(await http().post(`/api/persons/${turki}/remove`).set('cookie', cf).send({ reason: 'خطأ' }));
    // a wife who belongs to the family only through her husband: leaving it is a link change on her
    const wifeOf = async (husband: string) => {
      const w = await createPerson(ctx.pool, { name: { given: 'سارة' }, gender: 'f', life: 'alive', createdBy: null, groupId: await family() });
      await addRelation(ctx.pool, 'SPOUSE_OF', (await q('select id from person_record where person_id = $1', [husband]))[0]!.id, w.recordId, 'confirmed', null, null);
      await refreshComponents(ctx.pool, [w.personId, husband]);
      return w.personId;
    };
    allowed(await http().post(`/api/persons/${await wifeOf(P().fahd!)}/leave-family`).set('cookie', cf), 'his own wife');
    // merges check both records; removals check the removed person
    const son = (await q<{ id: string }>(`select p.id from person p join person_name n on n.person_id = p.id where n.given = 'ماجد'`))[0]!.id;
    refused(await http().post(`/api/persons/${son}/same-as`).set('cookie', cf).send({ personId: P().khalid })); // real record outside
    const dup = (await add(cf, P().fahd!, 'son', 'خالد')).body.personId as string;
    refused(await http().post(`/api/persons/${dup}/same-as`).set('cookie', cf).send({ personId: P().khalid }));
    allowed(await http().post(`/api/persons/${dup}/remove`).set('cookie', cf).send({ reason: 'خطأ' }), 'removing his own addition');
    // a restricted account that is not a moderator is never refused for confirmations: answering is not an edit
    expect((await http().get('/api/changes/mine').set('cookie', cf)).status).toBe(200);
    // another member (not restricted) is untouched
    expect((await q('select 1 from person_name where given = \'ماجد2\'')).length).toBe(0);
  });

  it('level «بياناته فقط»: own facts yes; any relation or link no, even from his own profile', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const haya = (await add(cs, P().abdullah!, 'wife', 'هيا')).body.personId as string;
    await restrict(cs, P().fahd!, 'self');
    allowed(await http().put('/api/profile/birth').set('cookie', cf).send({ calendar: 'hijri_umq', year: 1410 }));
    allowed(await http().put('/api/profile/name-details').set('cookie', cf).send({ nickname: 'أبو ماجد', kunya: null }));
    refused(await http().post('/api/profile/kin').set('cookie', cf).send({ kind: 'spouse', name: { given: 'ريم' }, alive: true }));
    refused(await http().post('/api/profile/kin').set('cookie', cf).send({ kind: 'mother', name: { given: 'منيرة' }, alive: true }));
    refused(await add(cf, P().fahd!, 'son', 'ماجد'));
    refused(await add(cf, P().fahd!, 'wife', 'ريم'));
    refused(await add(cf, P().fahd!, 'mother', 'منيرة'));
    refused(await http().put(`/api/persons/${P().fahd}/milk-mother`).set('cookie', cf).send({ personId: P().noura }));
    refused(await http().put(`/api/persons/${P().noura}/mother`).set('cookie', cf).send({ personId: haya }));
    refused(await facts(cf, P().noura!, { life: 'alive' })); // even his sister's facts
    refused(await http().post(`/api/persons/${P().noura}/remove`).set('cookie', cf).send({ reason: 'خطأ' }));
    expect((await q('select 1 from person where removed_at is not null')).length).toBe(0);
    expect((await q('select 1 from relation where created_by = $1', [await accountOf(P().fahd!)])).length).toBe(0);
  });

  it('imports (commit, rollback) by a restricted member of the family are refused entirely', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    // #152: importing is the moderator's once the family has one; this family has none, so only #147 decides here.
    const file = ged([{ x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I3@', name: 'سعود', sex: 'M', birt: '2015' }], [{ x: '@F1@', h: '@I1@', c: ['@I3@'] }]);
    const up = (c: string) => http().post('/api/imports?name=a.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(file)));
    const id = (await up(cf)).body.id;
    const id2 = (await up(cf)).body.id;
    allowed(await http().post(`/api/imports/${id2}/commit`).set('cookie', cf).send(await planned(ctx, cf, id2, { anchorXref: '@I1@', anchorPersonId: P().fahd })));
    await insertRestriction(P().fahd!, await family(), 'family');
    const people = (await q('select count(*)::int as n from person'))[0] as unknown as { n: number };
    refused(await http().post(`/api/imports/${id}/commit`).set('cookie', cf).send(await planned(ctx, cf, id, { anchorXref: '@I1@', anchorPersonId: P().fahd })));
    refused(await http().post(`/api/imports/${id2}/rollback`).set('cookie', cf).send({ confirm: true }));
    expect(((await q('select count(*)::int as n from person'))[0] as unknown as { n: number }).n).toBe(people.n);
    expect((await q(`select state from import_batch where id = $1`, [id2]))[0]).toMatchObject({ state: 'committed' });
  });

  it('a restriction in F does not reach independent data of G; one operation touching F and G uses the strictest', async () => {
    const cf = await verified(ctx, 'fahd');
    const { g, h } = await inLaw();
    await insertRestriction(P().fahd!, await family(), 'self');
    allowed(await facts(cf, h, { life: 'alive', birth: { calendar: 'greg', year: 1980 } }), 'G\'s own data');
    // a relation between G's man and F's man touches both families: refused while F is restricted
    const dup = await brother('ناصر');
    refused(await http().post(`/api/persons/${dup}/same-as`).set('cookie', cf).send({ personId: h }));
    // restricted only in G: F's data is free, G's data and any relation with it are not
    await ctx.pool.query('delete from edit_restriction').catch(() => undefined); // append-only: must fail
    await ctx.pool.query('update edit_restriction set lifted_by = imposed_by, lifted_at = now()');
    await insertRestriction(P().fahd!, g, 'self');
    allowed(await facts(cf, P().abdullah!, { life: 'alive' }), 'F\'s data');
    refused(await facts(cf, h, { life: 'alive' }));
    refused(await add(cf, h, 'son', 'سعود'));
    refused(await http().post(`/api/persons/${dup}/same-as`).set('cookie', cf).send({ personId: h }));
  });

  it('no bypass through membership in another family or through a linked record', async () => {
    const cf = await verified(ctx, 'fahd');
    const { g, h } = await inLaw();
    await insertRestriction(P().fahd!, await family(), 'self');
    allowed(await facts(cf, h, { life: 'alive' }));
    // he also belongs to F: F's rule applies to him
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')`, [h, await family()]);
    refused(await facts(cf, h, { life: 'alive' }));
    await ctx.pool.query('delete from membership where person_id = $1 and group_id = $2', [h, await family()]);
    allowed(await facts(cf, h, { life: 'alive' }));
    // a record of G whose link points to F: a plain facts edit is G's data only (owner's note 1), but a write that changes
    // its links touches F too, so F's rule applies to that one (the most restrictive wins)
    const cs = (await q(`insert into change_set (kind, state) values ('relative.family_reference', 'applied') returning id`))[0]!.id;
    await ctx.pool.query('insert into person_family_link (person_id, family_id, change_set_id) values ($1, $2, $3)', [h, await family(), cs]);
    allowed(await facts(cf, h, { life: 'alive' }));
    expect(await editAllowed(ctx.pool, await accountOf(P().fahd!), [{ personId: h }], { relational: true })).toBe(false);
    void g;
  });

  it('the restricted member sees nothing about it in any endpoint (only the card\'s edit level)', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await restrict(cs, P().fahd!, 'self');
    const bodies = [
      await http().get('/api/auth/me').set('cookie', cf), await http().get('/api/profile').set('cookie', cf), await http().get('/api/tree/focus/me').set('cookie', cf),
      await http().get(`/api/tree/focus/${P().noura}`).set('cookie', cf), await http().get('/api/changes/mine').set('cookie', cf), await http().get('/api/changes/family').set('cookie', cf),
      await http().get('/api/me/roles').set('cookie', cf), await http().get('/api/inbox').set('cookie', cf), await http().get(`/api/persons/${P().noura}/facts`).set('cookie', cf),
    ];
    for (const r of bodies) expect(JSON.stringify(r.body), r.status.toString()).not.toMatch(/restrict|lifted|imposed|سبب-خاص/);
    expect(bodies[2]!.body).toMatchObject({ canImport: false, person: { edit: 'own' } });
    expect(bodies[3]!.body.person.edit).toBe('none');
    expect((await q('select 1 from inbox_item where account_id = $1', [await accountOf(P().fahd!)])).length).toBe(0); // no notification
  });

  it('the person card says what the viewer may do, and an unrestricted member keeps everything', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    expect((await http().get(`/api/tree/focus/${P().noura}`).set('cookie', cf)).body).toMatchObject({ canImport: true, person: { edit: 'full' } }); // no moderator yet (#152)
    await insertRestriction(P().fahd!, await family(), 'family');
    expect((await http().get(`/api/tree/focus/${P().noura}`).set('cookie', cf)).body).toMatchObject({ canImport: false, person: { edit: 'full' } });
    expect((await http().get(`/api/tree/focus/${P().khalid}`).set('cookie', cf)).body.person.edit).toBe('none');
    expect((await http().get(`/api/tree/focus/${P().khalid}`).set('cookie', cs)).body.person.edit).toBe('full');
  });

  describe('reports on edits', () => {
    const edits = async (f: string) => (await q<{ id: string; kind: string }>(`select id, kind from change_set where family_id = $1 and executed_at is not null order by executed_at desc, id desc`, [f]));
    const report = (c: string, id: string, kind: string, reason = 'اعتراض على التعديل') => http().post('/api/reports').set('cookie', c).send({ objectType: 'change', objectId: id, reason, kind });

    it('goes to the moderators of the event\'s family; correction or abuse; never reverts or punishes; dismissal changes nothing', async () => {
      const cf = await verified(ctx, 'fahd');
      const cn = await verified(ctx, 'noura');
      const cs = await verified(ctx, 'salman', 'خالد');
      await moderator(P().salman!);
      await q(`update person set life_status = 'unknown' where id = $1`, [P().abdullah]); // #152: a first known status is ordinary (direct)
      allowed(await facts(cf, P().abdullah!, { life: 'deceased' }));
      const ev = (await edits(await family())).find(e => e.kind === 'person.facts')!.id;
      expect((await report(cn, ev, 'wrong')).status).toBe(400);
      expect((await report(cn, ev, 'abuse', 'ab')).status).toBe(400);
      expect((await report(cn, ev, 'abuse')).status).toBe(200);
      const row = (await q<{ state: string; report_kind: string; family_id: string; component_id: string | null }>('select state, report_kind, family_id, component_id from content_report'))[0]!;
      expect(row).toMatchObject({ state: 'open', report_kind: 'abuse', family_id: await family(), component_id: null });
      const queue = (await http().get('/api/moderation').set('cookie', cs)).body;
      expect(queue.counts.open).toBe(1);
      expect(queue.reports[0]).toMatchObject({ objectType: 'change', reportKind: 'abuse', change: { actor: { personId: P().fahd }, person: { personId: P().abdullah } } });
      // the moderator may open the restriction form for the actor, but nothing happens by itself
      expect((await q('select 1 from edit_restriction')).length).toBe(0);
      expect((await http().post(`/api/moderation/reports/${queue.reports[0].id}`).set('cookie', cs).send({ action: 'hide' })).status).toBe(400);
      expect((await http().post(`/api/moderation/reports/${queue.reports[0].id}`).set('cookie', cs).send({ action: 'dismiss' })).body).toEqual({ state: 'dismissed' });
      expect((await q('select 1 from edit_restriction')).length).toBe(0);
      expect((await q(`select life_status from person where id = $1`, [P().abdullah]))[0]).toMatchObject({ life_status: 'deceased' }); // not reverted
      expect((await q(`select state from change_set where id = $1`, [ev]))[0]).toMatchObject({ state: 'applied' });
      expect((await http().get('/api/moderation').set('cookie', cs)).body.counts.open).toBe(0);
      // a non-moderator's report never reaches him as a dismiss target and a stranger cannot act
      expect((await http().post(`/api/moderation/reports/${queue.reports[0].id}`).set('cookie', cf).send({ action: 'dismiss' })).status).toBe(404);
    });

    it('a report on a moderator\'s own action goes straight to the platform admin and not to his queue', async () => {
      const cn = await verified(ctx, 'noura');
      const cs = await verified(ctx, 'salman', 'خالد');
      await moderator(P().salman!);
      allowed(await add(cs, P().salman!, 'son', 'تركي'));
      const ev = (await edits(await family())).find(e => e.kind === 'relative.add_son')!.id;
      expect((await report(cn, ev, 'abuse')).status).toBe(200);
      expect((await q('select state, handled_by from content_report'))[0]).toMatchObject({ state: 'escalated', handled_by: null });
      for (const view of ['open', 'escalated', 'handled']) {
        const r = (await http().get(`/api/moderation?view=${view}`).set('cookie', cs)).body;
        expect(r.reports, view).toEqual([]);
      }
      expect((await http().get('/api/moderation').set('cookie', cs)).body.counts).toMatchObject({ open: 0, escalated: 0 });
      expect((await q(`select 1 from inbox_item where kind = 'report'`)).length).toBe(0);
      const hit = await q(`select 1 from content_report where object_type = 'change' and state = 'escalated'`);
      expect(hit.length).toBe(1); // in the admin queue (state escalated, no component)
    });

    it('reveals no hidden name or value; an event the reporter cannot see is 404', async () => {
      const cf = await verified(ctx, 'fahd');
      const cn = await verified(ctx, 'noura');
      const cs = await verified(ctx, 'salman', 'خالد');
      await moderator(P().salman!); // not her mahram: her name is hidden from him
      const wife = (await add(cf, P().fahd!, 'sister', 'ريم')).body.personId as string; // unregistered, a woman of the family: hidden from سلمان
      allowed(await facts(cf, wife, { life: 'alive', names: { given: 'ريم', nickname: 'نونا' } }));
      const ev = (await edits(await family())).find(e => e.kind === 'person.facts')!.id;
      expect((await report(cn, ev, 'correction')).status).toBe(200);
      const queue = (await http().get('/api/moderation').set('cookie', cs)).body;
      expect(queue.reports[0].change).toMatchObject({ person: { personId: null, name: 'قريب' }, details: { diff: [] } });
      expect(JSON.stringify(queue.reports)).not.toMatch(new RegExp(`${wife}|نونا|ريم`));
      // invisible: another family's event, an unexecuted change, and an unknown id
      const other = (await q(`insert into kin_group (kind, name) values ('family', 'غريبة') returning id`))[0]!.id;
      const foreign = (await q(`insert into change_set (kind, executed_at, family_id, target_person_id, state) values ('person.facts', now(), $1, $2, 'applied') returning id`, [other, P().fahd]))[0]!.id;
      const idle = (await q(`insert into change_set (kind, family_id, target_person_id, state) values ('person.facts', $1, $2, 'pending') returning id`, [await family(), P().fahd]))[0]!.id;
      for (const id of [foreign, idle, '00000000-0000-4000-8000-000000000000']) expect((await report(cf, id, 'abuse')).status, id).toBe(404);
      expect((await http().post('/api/reports').send({ objectType: 'change', objectId: ev, reason: 'سبب', kind: 'abuse' })).status).toBe(401);
    });
  });
});

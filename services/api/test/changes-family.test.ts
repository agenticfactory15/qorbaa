import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ged } from '@qurba/gedcom';
import { createPerson, addRelation } from '../src/persons/persons';
import { refreshComponents } from '../src/kinship/graph';
import { safeDiff } from '../src/changes/family-log.service';
import { rollbackPreview, planned, resetDb, startApp, testUrl, verified, type Ctx, addKin, addRelative } from './helpers';

// «التعديلات» in «عائلتي»: the read-only family log of EXECUTED changes (migration 055). Synthetic family (D-057).
describe.skipIf(!testUrl)('family changes log', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const feed = async (cookie: string, qs = '') => (await http().get(`/api/changes/family${qs}`).set('cookie', cookie)).body as { familyId: string | null; items: Item[]; next: string | null };
  interface Item { id: string; kind: string; label: string; state: string; person: { personId: string | null; name: string } | null; actor: { personId: string | null; name: string } | null; kinship: { scope: string; scopeLabel: string; title: string | null } | null; details: { diff: { field: string; before: string; after: string }[]; reason: string | null; revertedAt: string | null } }
  const family = async () => (await ctx.pool.query<{ id: string }>(`select id from kin_group where kind = 'family' limit 1`)).rows[0]!.id;
  const accountOf = async (person: string) => (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [person])).rows[0]!.account_id;
  const facts = (c: string, person: string, body: Record<string, unknown>) => http().put(`/api/persons/${person}/facts`).set('cookie', c).send(body);
  const upload = (c: string, text: string, name = 'family.ged') =>
    http().post(`/api/imports?name=${name}`).set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(text)));
  const file = ged([
    { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'ريم', sur: 'النموذجي', sex: 'F', birt: '1992' },
    { x: '@I3@', name: 'سعود', sex: 'M', birt: '2015' }, { x: '@I5@', name: 'عبدالله', sex: 'M', birt: '1960' },
  ], [{ x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I3@'] }, { x: '@F2@', h: '@I5@', c: ['@I1@'] }]);

  it('lists only executed changes of my own family, with the editor, the person, the current kinship and the changed values', async () => {
    const cf = await verified(ctx, 'fahd');
    const son = (await addRelative(http(), cf, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'ماجد' }, alive: true })).body.personId;
    await ctx.pool.query(`update person set life_status = 'unknown' where id = any($1)`, [[P().abdullah, P().salman]]); // #152: a first known status is ordinary (direct)
    await facts(cf, P().abdullah!, { life: 'deceased', birth: { calendar: 'hijri_umq', year: 1360 }, death: { calendar: 'hijri_umq', year: 1440 } });
    await facts(cf, P().salman!, { life: 'deceased', death: { calendar: 'greg', year: 2000 } });
    const r = await feed(cf);
    expect(r.familyId).toBe(await family());
    expect(r.items.map(x => x.kind)).toEqual(['person.facts', 'person.facts', 'relative.add_son']);
    const [far, near, add] = r.items;
    expect(add).toMatchObject({ label: 'إضافة ابن', person: { personId: son, name: expect.stringContaining('ماجد') }, actor: { personId: P().fahd }, kinship: { scope: 'immediate', scopeLabel: 'أسرته المباشرة' } });
    expect(near).toMatchObject({ person: { personId: P().abdullah }, kinship: { scope: 'immediate', title: 'أبوه' } });
    expect(near!.details.diff).toEqual(expect.arrayContaining([{ field: 'الحالة', before: 'غير معروف', after: 'متوفى' }, { field: 'الوفاة', before: '—', after: '١٤٤٠ هـ' }]));
    expect(far).toMatchObject({ kinship: { scope: 'distant', scopeLabel: 'أقاربه البعيدون' } });
    expect(JSON.stringify(r)).not.toMatch(/phone|audit/);
    // Another family's log is refused; a family id from the client counts only among my own.
    const other = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'أخرى') returning id`)).rows[0]!.id;
    await ctx.pool.query(`insert into change_set (kind, executed_at, family_id, target_person_id) values ('person.facts', now(), $1, $2)`, [other, P().fahd]);
    expect((await http().get(`/api/changes/family?family=${other}`).set('cookie', cf)).status).toBe(403);
    expect((await http().get('/api/changes/family?family=not-an-id').set('cookie', cf)).status).toBe(403);
    expect((await feed(cf)).items).toHaveLength(3);
    expect((await http().get('/api/changes/family')).status).toBe(401);
    expect((await http().get('/api/changes/family?cursor=zzz').set('cookie', cf)).status).toBe(404);
    // A person from another tree: his card is refused too.
    const stranger = await createPerson(ctx.pool, { name: { given: 'غريب' }, gender: 'm', life: 'alive', createdBy: null, groupId: other });
    expect((await http().get(`/api/tree/kin/${stranger.personId}`).set('cookie', cf)).status).toBe(404);
  });

  it('the kinship shown is the current one, and «صلة غير محددة» when it cannot be established', async () => {
    const cf = await verified(ctx, 'fahd');
    const fam = await family();
    const executed = async (editor: string, target: string) => (await ctx.pool.query<{ id: string }>(
      `insert into change_set (author_account_id, kind, executed_at, family_id, target_person_id) values ($1, 'person.facts', now(), $2, $3) returning id`, [await accountOf(editor), fam, target])).rows[0]!.id;
    // خالد edited his son سلمان.
    const id = await executed(P().khalid!, P().salman!);
    const kinOf = async () => (await feed(cf)).items.find(x => x.id === id)!.kinship;
    expect(await kinOf()).toMatchObject({ scope: 'immediate', title: 'ابنه' });
    // The tree changes later: سلمان is now recorded as the son of سعد (خالد's father), so he is خالد's brother.
    const rec = async (person: string) => (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [person])).rows[0]!.id;
    await ctx.pool.query('delete from relation where from_record = $1 and to_record = $2', [await rec(P().khalid!), await rec(P().salman!)]);
    await ctx.pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'confirmed')`, [await rec(P().saad!), await rec(P().salman!)]);
    await refreshComponents(ctx.pool, [P().khalid!, P().salman!, P().saad!]);
    expect(await kinOf()).toMatchObject({ scope: 'immediate', title: 'أخوه' });
    // Removed from every tree since: the relation cannot be established.
    await ctx.pool.query(`update person set removed_at = now(), component_id = null where id = $1`, [P().khalid]);
    expect(await kinOf()).toMatchObject({ scope: 'unknown', scopeLabel: 'صلة غير محددة', title: null });
  });

  it('a deletion executed once is one event and stays visible after the membership and links are gone', async () => {
    const cf = await verified(ctx, 'fahd');
    const son = (await addRelative(http(), cf, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'ماجد' }, alive: true })).body.personId;
    const del = await http().post(`/api/persons/${son}/remove`).set('cookie', cf).send({ reason: 'أُضيف بالخطأ' });
    expect(del.body).toEqual({ state: 'applied' });
    expect((await ctx.pool.query('select 1 from membership where person_id = $1', [son])).rowCount).toBe(0);
    const items = (await feed(cf)).items;
    expect(items.filter(x => x.kind === 'person.remove')).toHaveLength(1);
    expect(items.find(x => x.kind === 'person.remove')).toMatchObject({ label: 'حذف شخص من الشجرة', person: { personId: null, name: expect.stringContaining('ماجد') }, details: { reason: 'أُضيف بالخطأ' }, kinship: { scope: 'unknown', scopeLabel: 'صلة غير محددة' } });
    // The person's own addition is still shown (executed once, not reverted by status).
    expect(items.filter(x => x.kind === 'relative.add_son')).toHaveLength(1);
  });

  it('a moderator deletion marks earlier removal requests applied but is still one event; a cancelled proposal is never shown', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    const kid = (await addRelative(http(), cs, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'ماجد' }, alive: true })).body.personId;
    // fahd (not the author) proposes a removal: pending, so nothing executed yet.
    // #152: a removal is now a governance request, with no change row until executed; a legacy proposal stays as it was.
    expect((await http().post(`/api/persons/${kid}/remove`).set('cookie', cf).send({ reason: 'x' })).body).toMatchObject({ state: 'pending', pending: { category: 'remove' } });
    expect((await ctx.pool.query(`select id from change_set where kind = 'remove_person'`)).rowCount).toBe(0);
    await ctx.pool.query(`insert into change_set (author_account_id, kind, payload_json, reason, sensitivity, state, target_person_id) values ($1, 'remove_person', '{}', 'x', 'sensitive', 'pending', $2)`, [await accountOf(P().fahd!), kid]);
    const pending = await ctx.pool.query(`select id from change_set where kind = 'remove_person'`);
    expect(pending.rowCount).toBe(1);
    expect((await feed(cf)).items.map(x => x.kind)).toEqual(['relative.add_son']);
    // an import cancel marks a never-applied pending proposal «reverted»: still not an event
    await ctx.pool.query(`update change_set set state = 'reverted' where kind = 'remove_person'`);
    expect((await feed(cf)).items.map(x => x.kind)).toEqual(['relative.add_son']);
    // a pending proposal later marked applied by a moderator deletion is not an event on its own either
    await ctx.pool.query(`update change_set set state = 'applied' where kind = 'remove_person'`);
    expect((await feed(cf)).items.some(x => x.kind === 'remove_person')).toBe(false);
  });

  it('hides the editor and every value when the policy hides them; blocks and a later privacy change apply at read time', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    // fahd corrects his sister نورة (a woman: her name is for her mahrams and the women of the family).
    await facts(cf, P().noura!, { life: 'alive', names: { given: 'نورة', nickname: 'نونا' } });
    const mine = (await feed(cf)).items.find(x => x.kind === 'person.facts')!;
    expect(mine.person).toMatchObject({ personId: P().noura });
    expect(mine.details.diff).toEqual([{ field: 'اللقب', before: '—', after: 'نونا' }]);
    // سلمان is not her mahram: her identity and the values stay out and the event is shortened; the editor (a man) is shown.
    const hidden = (await feed(cs)).items.find(x => x.kind === 'person.facts')!;
    expect(hidden).toMatchObject({ label: 'تعديل في الشجرة', person: { personId: null, name: 'قريب' }, actor: { personId: P().fahd }, kinship: null, details: { diff: [], reason: null } });
    expect(JSON.stringify(hidden)).not.toContain(P().noura!);
    expect(JSON.stringify(hidden)).not.toContain('نونا');
    // She widens her audience after the edit: read time decides, so سلمان now sees her and the change.
    await ctx.pool.query(`insert into privacy_setting (person_id, presence_audience) values ($1, 'verified') on conflict (person_id) do update set presence_audience = 'verified'`, [P().noura]);
    expect((await feed(cs)).items.find(x => x.kind === 'person.facts')!.person).toMatchObject({ personId: P().noura });
    // And back: narrowed after the edit, hidden again.
    await ctx.pool.query(`update privacy_setting set presence_audience = 'mahrams_women' where person_id = $1`, [P().noura]);
    expect((await feed(cs)).items.find(x => x.kind === 'person.facts')!.person).toMatchObject({ personId: null, name: 'قريب' });
    // A block either way hides who made the change, the values and the kinship.
    await ctx.pool.query(`update person set life_status = 'unknown' where id = any($1)`, [[P().abdullah, P().salman]]); // #152: a first known status is ordinary (direct)
    await facts(cf, P().abdullah!, { life: 'deceased' });
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [await accountOf(P().salman!), await accountOf(P().fahd!)]);
    const blocked = (await feed(cs)).items.find(x => x.person?.personId === P().abdullah)!;
    expect(blocked.actor).toMatchObject({ personId: null, name: 'أحد الأعضاء' });
    expect(blocked.kinship).toBeNull();
    expect(blocked.details.diff).toEqual([]);
    expect(JSON.stringify(blocked)).not.toContain(P().fahd!);
    // Without the block, the same viewer sees all of it.
    await ctx.pool.query('delete from block');
    const open = (await feed(cs)).items.find(x => x.person?.personId === P().abdullah)!;
    expect(open.actor).toMatchObject({ personId: P().fahd });
    expect(open.details.diff).toEqual([{ field: 'الحالة', before: 'غير معروف', after: 'متوفى' }]);
  });

  it('batch import commit and rollback are one summarised event each, with no file name and no people', async () => {
    const cf = await verified(ctx, 'fahd');
    const id = (await upload(cf, file, 'سرّي.ged')).body.id;
    expect((await http().post(`/api/imports/${id}/commit`).set('cookie', cf).send(await planned(ctx, cf, id, { anchorXref: '@I1@', anchorPersonId: P().fahd }))).status).toBe(200);
    let items = (await feed(cf)).items.filter(x => x.kind.startsWith('gedcom'));
    expect(items.map(x => x.kind)).toEqual(['gedcom_import']);
    expect(items[0]).toMatchObject({ label: 'استيراد ملف شجرة', person: null });
    expect(JSON.stringify(items)).not.toContain('سرّي');
    expect((await http().post(`/api/imports/${id}/rollback`).set('cookie', cf).send({ confirm: true, fingerprint: (await rollbackPreview(http, cf, id)).fingerprint })).status).toBe(200);
    items = (await feed(cf)).items.filter(x => x.kind.startsWith('gedcom'));
    expect(items.map(x => x.kind)).toEqual(['gedcom_rollback', 'gedcom_import']);
    expect(items[1]).toMatchObject({ state: 'reverted' });
    expect(items[1]!.details.revertedAt).toBeTruthy();
  });

  it('pages a large log without repeats or gaps, even when many changes share one instant', async () => {
    const cf = await verified(ctx, 'fahd');
    const fam = await family();
    await ctx.pool.query(
      `insert into change_set (author_account_id, kind, executed_at, family_id, target_person_id)
       select $1, 'person.facts', timestamptz '2026-01-01 00:00:00.123456+00' + make_interval(secs => (i / 3)::int), $2, $3 from generate_series(1, 120) i`,
      [await accountOf(P().fahd!), fam, P().abdullah]);
    const seen: string[] = [];
    let cursor: string | null = null, pages = 0;
    do {
      const r: { items: Item[]; next: string | null } = await feed(cf, cursor ? `?cursor=${cursor}` : '');
      expect(r.items.length).toBeLessThanOrEqual(20);
      seen.push(...r.items.map(x => x.id));
      cursor = r.next; pages++;
    } while (cursor && pages < 20);
    const all = (await ctx.pool.query<{ id: string }>(`select id from change_set where family_id = $1 order by executed_at desc, id desc`, [fam])).rows.map(x => x.id);
    expect(all).toHaveLength(120);
    expect(seen).toEqual(all);
    expect(pages).toBe(6);
  });

  it('completeness: every tree-UI write endpoint leaves an executed change with its family', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    const fam = await family();
    const done = async () => (await ctx.pool.query<{ kind: string }>(`select kind from change_set where executed_at is not null and family_id = $1`, [fam])).rows.map(x => x.kind);
    const add = (c: string, to: string, relation: string, given: string, alive = true) => addRelative(http(), c, `/api/persons/${to}/relatives`, { relation, name: { given }, alive, options: { sameNameOk: true } });
    const walks: [string, () => Promise<unknown>][] = [
      ['relative.add_son', () => add(cf, P().fahd!, 'son', 'ماجد')],
      ['relative.add_wife', () => add(cf, P().abdullah!, 'wife', 'هيا')],
      ['person.facts', () => facts(cf, P().abdullah!, { life: 'alive', birth: { calendar: 'hijri_umq', year: 1360 } })], // ordinary facts: direct (#152)
      ['relative.link_milk_mother', () => http().put(`/api/persons/${P().fahd}/milk-mother`).set('cookie', cf).send({ personId: P().noura })],
      ['profile.birth', () => http().put('/api/profile/birth').set('cookie', cf).send({ calendar: 'hijri_umq', year: 1410 })],
      ['profile.name_details', () => http().put('/api/profile/name-details').set('cookie', cf).send({ nickname: 'أبو ماجد', kunya: null })],
      ['profile.add_spouse', () => addKin(http(), cf, { kind: 'spouse', name: { given: 'ريم' }, alive: true })],
    ];
    for (const [kind, run] of walks) {
      const before = (await done()).filter(k => k === kind).length;
      const res = await run() as { status?: number; body?: unknown };
      expect(res.status ?? 200, `${kind}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
      expect((await done()).filter(k => k === kind).length, kind).toBe(before + 1);
    }
    // set mother: the new wife of his father becomes his mother
    const wife = (await ctx.pool.query<{ id: string }>(`select person_id as id from person_name where given = 'هيا'`)).rows[0]!.id;
    expect((await http().put(`/api/persons/${P().noura}/mother`).set('cookie', cf).send({ personId: wife })).status).toBe(200);
    expect(await done()).toContain('relative.set_mother');
    // «هو نفسه»: a copy of خالد merged by the member himself (answer yes), and by the family moderator at once
    const dup = (await add(cf, P().saad!, 'son', 'خالد')).body.personId as string;
    const dup2 = (await add(cf, P().saad!, 'son', 'خالد')).body.personId as string;
    const group = (await ctx.pool.query<{ group_id: string }>(`select group_id from membership where person_id = $1 and basis = 'lineage'`, [P().fahd])).rows[0]!.group_id;
    // #152: a member's merge waits under the family's rule («مرنة»: two relatives); one approval is not enough
    const asked = (await http().post(`/api/persons/${dup}/same-as`).set('cookie', cf).send({ personId: P().khalid })).body;
    expect(asked).toMatchObject({ state: 'pending', pending: { category: 'merge', approval: 'TWO_RELATIVES' } });
    expect(await done()).not.toContain('identity_link'); // pending: not an event yet
    expect((await http().post(`/api/governance/requests/${asked.pending.id}/vote`).set('cookie', cs).send({ answer: 'yes' })).body).toEqual({ state: 'pending' });
    expect(await done()).not.toContain('identity_link');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accountOf(P().fahd!), group]);
    expect((await http().post(`/api/persons/${dup2}/same-as`).set('cookie', cf).send({ personId: P().khalid })).body).toMatchObject({ state: 'applied', moderator: true });
    expect(await done()).toContain('identity_link');
    // removal by the author (direct), by a moderator, and a member's request answered
    const x1 = (await add(cf, P().fahd!, 'daughter', 'جوري')).body.personId as string;
    expect((await http().post(`/api/persons/${x1}/remove`).set('cookie', cf).send({ reason: 'خطأ' })).body).toEqual({ state: 'applied' });
    const x2 = (await add(cs, P().salman!, 'son', 'تركي')).body.personId as string;
    expect((await http().post(`/api/persons/${x2}/remove`).set('cookie', cf).send({ reason: 'خطأ' })).body).toMatchObject({ state: 'applied', moderator: true });
    expect((await done()).filter(k => k === 'person.remove')).toHaveLength(2);
    // leave a family the person does not belong to by lineage (a wife from another family)
    const wifeIn = await createPerson(ctx.pool, { name: { given: 'سارة' }, gender: 'f', life: 'alive', createdBy: null, groupId: group });
    await addRelation(ctx.pool, 'SPOUSE_OF', (await ctx.pool.query<{ id: string }>('select id from person_record where person_id = $1', [P().fahd])).rows[0]!.id, wifeIn.recordId, 'confirmed', null, null);
    const left = await http().post(`/api/persons/${wifeIn.personId}/leave-family`).set('cookie', cf);
    expect(left.status, JSON.stringify(left.body)).toBeLessThan(300);
    expect(await done()).toContain('relative.family_leave');
    // and its undo is an event too, the original shown as reverted
    expect((await http().post(`/api/persons/limited-relatives/${left.body.id}/undo`).set('cookie', cf)).status).toBe(200);
    expect(await done()).toContain('change.revert');
    const log = await feed(cf);
    expect(log.items.find(x => x.id === left.body.id)).toMatchObject({ state: 'reverted' });
    // generic guard: nothing written as applied by a tree-UI kind is left without execution
    const gap = await ctx.pool.query(`select kind from change_set where state = 'applied' and executed_at is null and (kind like 'relative.%' or kind like 'person.%' or kind like 'profile.add_%' or kind in ('profile.birth', 'profile.name_details'))`);
    expect(gap.rows).toEqual([]);
  });

  it('old rows: only those with explicit evidence of execution and one provable family are backfilled; nothing is reconstructed', async () => {
    const fam = await family();
    const ins = async (kind: string, state: string, person: string | null, payload: object = {}) => (await ctx.pool.query<{ id: string }>(
      `insert into change_set (kind, state, target_person_id, payload_json, created_at) values ($1, $2, $3, $4, '2026-02-01 10:00:00+00') returning id`, [kind, state, person, JSON.stringify(payload)])).rows[0]!.id;
    const ok = await ins('person.facts', 'applied', P().abdullah!);
    const added = await ins('relative.add_son', 'applied', null, { node: P().fahd });
    const reverted = await ins('person.facts', 'reverted', P().abdullah!);
    const link = await ins('identity_link', 'applied', P().khalid!);
    const request = await ins('remove_person', 'applied', P().khalid!);
    const gone = await ins('person.remove', 'applied', null, { node: P().salman });
    const moderated = await ins('person.remove', 'applied', null, { node: P().salman, moderator: true, family: fam });
    const twoFamilies = await ins('person.facts', 'applied', P().noura!);
    const other = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'أخرى') returning id`)).rows[0]!.id;
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')`, [P().noura, other]);
    await ctx.pool.query('delete from membership where person_id = $1', [P().salman]);
    const sql = readFileSync(resolve(__dirname, '../migrations/055_change_log_family.sql'), 'utf8');
    await ctx.pool.query(sql.slice(sql.indexOf('with ev as')));
    const row = async (id: string) => (await ctx.pool.query<{ executed_at: Date | null; family_id: string | null }>('select executed_at, family_id from change_set where id = $1', [id])).rows[0]!;
    expect(await row(ok)).toMatchObject({ family_id: fam, executed_at: new Date('2026-02-01T10:00:00Z') });
    expect((await row(added)).family_id).toBe(fam);
    expect((await row(moderated)).family_id).toBe(fam);
    for (const id of [reverted, link, request, gone, twoFamilies]) expect(await row(id), id).toEqual({ executed_at: null, family_id: null });
  });

  it('allow-listed values only: never the phone, no partial names, no differently formatted dates', () => {
    expect(safeDiff('person.facts', {
      before: { life_status: 'alive', birth_calendar: 'greg', birth_year: 1950, death_calendar: null, death_year: null, city: null, city_id: null, phone_e164: '+966500000000', names: { given: 'أ', family: 'ب', kunya: null, nickname: null } },
      after: { life_status: 'deceased', birth: { calendar: 'hijri_umq', year: 1370 }, death: { calendar: 'hijri_umq', year: 1440 }, phone: '+966511111111', names: { given: 'ج', family: undefined, kunya: undefined, nickname: 'ل' } },
    })).toEqual([
      { field: 'الحالة', before: 'حي', after: 'متوفى' },
      { field: 'الميلاد', before: '١٩٥٠ م', after: '١٣٧٠ هـ' },
      { field: 'الوفاة', before: '—', after: '١٤٤٠ هـ' },
      { field: 'الاسم', before: 'أ', after: 'ج' },
      { field: 'اللقب', before: '—', after: 'ل' },
    ]);
    expect(safeDiff('person.facts', { before: { life_status: 'alive' }, after: { life_status: 'alive', phone: 'x' } })).toEqual([]);
    expect(safeDiff('profile.birth', { before: {}, after: {} })).toEqual([]);
  });
});

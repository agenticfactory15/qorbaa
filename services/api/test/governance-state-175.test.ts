import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { refreshComponents } from '../src/kinship/graph';
import { GovernanceService, type Effect } from '../src/governance/governance.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #175: defensive assertions on the governance request state machine, on the synthetic family (D-057) and the
// disposable *_test database only. Balanced mode, no moderator: two eligible relatives decide.

describe.skipIf(!testUrl)('governance #175: request states', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = { id: string }>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const family = async () => (await q('select id from kin_group where name = \'الاصطناعي\''))[0]!.id;
  const named = async (given: string) => (await q('select person_id as id from person_name where given = $1', [given])).length;
  const add = (c: string, to: string, given: string) => http().post(`/api/persons/${to}/relatives`).set('cookie', c).send({ relation: 'son', name: { given }, alive: true, options: { sameNameOk: true } });
  const vote = (c: string, id: string, answer: 'yes' | 'no') => http().post(`/api/governance/requests/${id}/vote`).set('cookie', c).send({ answer });
  const states = async (id: string) => (await q<{ state: string; failure: string | null }>('select state, failure from gov_request where id = $1', [id]))[0]!;

  /** Balanced policy saved, the moderator role ended, a pending lineage addition filed by فهد. */
  const filed = async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    const fam = await family();
    const a = (await q<{ id: string }>('select id from account where id = (select account_id from person where id = $1)', [P().salman]))[0]!.id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [a, fam]);
    await http().put(`/api/governance/families/${fam}`).set('cookie', cs).send({ mode: 'balanced' });
    await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator'`);
    const r = await add(cf, P().fahd!, 'ماجد');
    return { cf, cn, cs, fam, id: r.body.pending.id as string };
  };

  it('eligible reviewer sees a safe summary; a still-pending request writes nothing', async () => {
    const { cn, id } = await filed();
    const listed = (await http().get('/api/governance/requests/approvals').set('cookie', cn)).body as { id: string; summary: Record<string, unknown> }[];
    expect(listed.map(x => x.id)).toEqual([id]);
    expect(Object.keys(listed[0]!.summary).sort()).toEqual(['action', 'name', 'relation', 'to']);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect(await named('ماجد')).toBe(0);
    expect(await states(id)).toEqual({ state: 'pending', failure: null });
  });

  it('limits a mixed-family approval to the viewer’s authorized family', async () => {
    const { cn, cs, fam, id } = await filed();
    const b = (await q("insert into kin_group (kind, name) values ('family', 'عائلة اختبار ثانية') returning id"))[0]!.id;
    const original = (await q<{ families: { family: string; decision?: string }[] }>(
      'select families from gov_request where id = $1', [id],
    ))[0]!.families;
    expect(original).toContainEqual(expect.objectContaining({ family: fam, decision: 'new_son' }));
    const needs = [fam, b].map(family => ({
      ...original.find(need => need.family === family),
      family, version: 1, approval: 'MODERATOR_APPROVAL', category: 'add_paternal', scope: 'ALL',
    }));
    await ctx.pool.query(`
      insert into role_assignment (account_id, role, scope_type, scope_id)
      select account_id, 'family_moderator', 'group', $2 from person where id = $1
    `, [P().noura, fam]);
    await ctx.pool.query(`
      insert into role_assignment (account_id, role, scope_type, scope_id)
      select account_id, 'family_moderator', 'group', $2 from person where id = $1
    `, [P().salman, b]);
    await ctx.pool.query("update gov_request set families = $2, summary = $3, approval = 'MODERATOR_APPROVAL' where id = $1", [
      id, JSON.stringify(needs), JSON.stringify({ action: 'add', name: 'SYNTHETIC-FAMILY-A', reason: 'SYNTHETIC-FAMILY-B' }),
    ]);
    await ctx.pool.query(`
      insert into gov_vote (request_id, account_id, answer, as_moderator)
      select $1, account_id, 'yes', true from person where id = $2
    `, [id, P().salman]);

    const first = await http().get('/api/governance/requests/approvals').set('cookie', cn);
    const second = await http().get('/api/governance/requests/approvals').set('cookie', cs);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const forA = first.body.find((item: { id: string }) => item.id === id);
    const forB = second.body.find((item: { id: string }) => item.id === id);
    expect(forA).toBeDefined();
    expect(forB).toBeDefined();
    expect.soft(forA).toMatchObject({ author: null, summary: { action: 'family_scope_new_son' } });
    expect.soft(forA.summary).toEqual({ action: 'family_scope_new_son' });
    expect.soft(forB).toMatchObject({ author: null, summary: { action: 'family_scope' } });
    expect.soft(JSON.stringify(forA.summary)).not.toContain('SYNTHETIC-FAMILY-B');
    expect.soft(JSON.stringify(forB.summary)).not.toContain('SYNTHETIC-FAMILY-A');
    expect.soft(forA.progress).toMatchObject({ yes: 0, need: 1 });
    expect.soft(forB.progress).toMatchObject({ yes: 0, need: 1 });
    const refused = await vote(cs, id, 'no');
    expect(refused.status).toBe(409);
    expect(refused.body).toEqual({ error: 'governance_context_required' });
    expect(await states(id)).toEqual({ state: 'pending', failure: null });
    expect(await named('ماجد')).toBe(0);
    await ctx.pool.query(`
      insert into role_assignment (account_id, role, scope_type)
      select account_id, 'super_admin', 'global' from person where id = $1
    `, [P().salman]);
    const full = (await http().get('/api/governance/requests/approvals').set('cookie', cs)).body.find((item: { id: string }) => item.id === id);
    expect(full).toMatchObject({ summary: { action: 'add', name: 'SYNTHETIC-FAMILY-A', reason: 'SYNTHETIC-FAMILY-B' } });
    expect(full.author).toBeTruthy();
    expect(full).toMatchObject({ mine: null, canDecide: true, progress: { yes: 0, need: 1 } });
    expect(await q('select request_id from gov_vote where request_id = $1', [id])).toHaveLength(1);
    expect(await states(id)).toEqual({ state: 'pending', failure: null });
  });

  it('limits a mixed-family filing from the real relative endpoint and applies one indivisible effect', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    const people = ctx.demo.persons;
    const owner = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'QA-FOREIGN-FAMILY') returning id")).rows[0].id;
    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')", [people.fahd, other]);
    for (const [person, family] of [[people.noura, owner], [people.salman, other]]) {
      await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id)
        select account_id, 'family_moderator', 'group', $2 from person where id = $1`, [person, family]);
      await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'conservative', '{}')", [family]);
    }

    const added = await ctx.http().post(`/api/persons/${people.fahd}/relatives`).set('cookie', cf)
      .send({ relation: 'son', name: { given: 'ماجد اختبار' }, alive: true, options: { sameNameOk: true } });
    expect(added.status).toBe(200);
    expect(added.body.pending).toMatchObject({ approval: 'MODERATOR_APPROVAL', category: 'add_paternal' });
    const id = added.body.pending.id;
    const stored = (await ctx.pool.query('select families, summary, state from gov_request where id = $1', [id])).rows[0];
    expect(stored.families).toHaveLength(2);
    expect(stored.families).toEqual(expect.arrayContaining([
      expect.objectContaining({ family: owner, decision: 'new_son' }),
      expect.objectContaining({ family: other }),
    ]));
    expect(stored.families.find((item: { family: string }) => item.family === other)).not.toHaveProperty('decision');
    expect(stored.state).toBe('pending');

    const approval = async (cookie: string) => {
      const res = await ctx.http().get('/api/governance/requests/approvals').set('cookie', cookie);
      expect(res.status).toBe(200);
      const row = res.body.find((item: { id: string }) => item.id === id);
      expect(row).toBeDefined();
      return row;
    };
    expect(await approval(cn)).toMatchObject({ summary: { action: 'family_scope_new_son' }, author: null });
    expect(await approval(cs)).toMatchObject({ summary: { action: 'family_scope' }, author: null });
    expect((await vote(cs, id, 'yes')).status).toBe(409);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect(await named('ماجد اختبار')).toBe(0);
    expect((await approval(cn)).progress).toMatchObject({ yes: 1, need: 1 });
    expect((await approval(cs)).progress).toMatchObject({ yes: 0, need: 1 });
    for (const cookie of [cn, cs]) {
      const visible = await approval(cookie);
      expect(JSON.stringify(visible)).not.toContain('QA-FOREIGN-FAMILY');
      expect(JSON.stringify(visible)).not.toContain('ماجد اختبار');
      expect(visible).not.toHaveProperty('families');
    }

    expect(await approval(cn)).toMatchObject({ mine: 'yes', progress: { yes: 1, need: 1 } });
    const promoted = (await q(`insert into role_assignment (account_id, role, scope_type)
      select account_id, 'super_admin', 'global' from person where id = $1 returning id`, [people.noura]))[0]!.id;
    expect(await approval(cn)).toMatchObject({
      summary: stored.summary, mine: null, canDecide: true, progress: { yes: 0, need: 1 },
    });
    expect(await states(id)).toEqual({ state: 'pending', failure: null });
    expect(await named('ماجد اختبار')).toBe(0);
    // The applicable vote is still visible in its original scope.
    await ctx.pool.query('update role_assignment set ends = now() where id = $1', [promoted]);
    expect(await approval(cn)).toMatchObject({ mine: 'yes', progress: { yes: 1, need: 1 } });
    await ctx.pool.query('update role_assignment set ends = null where id = $1', [promoted]);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await named('ماجد اختبار')).toBe(1);
    expect(await q("select id from change_set where kind = 'relative.add_son'")).toHaveLength(1);
  });

  it('limits a mixed-family compound tree edit and requires fresh approval after author refiling', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const ck = await verified(ctx, 'khalid', 'سعد');
    const local = await family();
    const other = (await q("insert into kin_group (kind, name) values ('family', 'QA-OTHER-FAMILY') returning id"))[0]!.id;
    const relative = await createPerson(ctx.pool, { name: { given: 'سامي اختبار' }, gender: 'm', life: 'alive', createdBy: null, groupId: local });
    const father = (await q('select id from person_record where person_id = $1', [P().abdullah]))[0]!.id;
    await addRelation(ctx.pool, 'PARENT_OF', father, relative.recordId, 'confirmed', null, null);
    await refreshComponents(ctx.pool, [relative.personId, P().abdullah!]);
    const facts = (life: string, year: number) => http().put(`/api/persons/${relative.personId}/facts`).set('cookie', cf)
      .send({ life, birth: { calendar: 'hijri_umq', year } });
    const readFacts = async () => (await q('select life_status, birth_year from person where id = $1', [relative.personId]))[0];
    const writes = async () => q("select id from change_set where kind = 'person.facts' and payload_json->>'person' = $1", [relative.personId]);
    expect((await facts('alive', 1400)).body.pending).toBeUndefined();
    const original = { life_status: 'alive', birth_year: 1400 };
    expect(await readFacts()).toEqual(original);
    const baseline = (await writes()).length;
    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')", [relative.personId, other]);

    const first = await facts('deceased', 1401);
    expect(first.body.pending).toMatchObject({ category: 'status_sensitive', approval: 'TWO_RELATIVES' });
    const id = first.body.pending.id;
    const stored = (await q<{ families: { family: string }[] }>('select families from gov_request where id = $1', [id]))[0]!;
    expect(stored.families.map(f => f.family).sort()).toEqual([local, other].sort());
    const view = async (c: string, request: string) => (await http().get('/api/governance/requests/approvals').set('cookie', c))
      .body.find((row: { id: string }) => row.id === request);
    const partial = await view(cn, id);
    expect(partial).toMatchObject({ summary: { action: 'family_scope' }, canDecide: false, author: null });
    expect(partial.summary).toEqual({ action: 'family_scope' });
    expect(JSON.stringify(partial)).not.toMatch(/سامي اختبار|QA-OTHER-FAMILY|1401/);
    expect((await vote(cn, id, 'yes')).status).toBe(409);
    expect((await vote(cn, id, 'no')).status).toBe(409);
    expect(await readFacts()).toEqual(original);
    expect(await writes()).toHaveLength(baseline);

    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $3, 'marriage'), ($2, $3, 'marriage')",
      [P().noura, P().khalid, other]);
    const full = await view(cn, id);
    expect(full).toMatchObject({ canDecide: true, summary: { action: 'facts' } });
    expect(full.summary.changes.map((change: { field: string }) => change.field)).toEqual(['الحالة', 'الميلاد']);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect(await readFacts()).toEqual(original);
    // The author explicitly chooses a different action through the normal withdraw/refile routes.
    expect((await http().post(`/api/governance/requests/${id}/withdraw`).set('cookie', cf)).body).toEqual({ state: 'withdrawn' });
    expect(await q('select request_id from gov_vote where request_id = $1', [id])).toHaveLength(1);
    expect(await q("select id from audit_log where action = 'governance.vote' and object_ref = $1", [`gov:${id}`])).toHaveLength(1);
    const second = await facts('deceased', 1402);
    const revised = second.body.pending.id;
    expect(revised).not.toBe(id);
    expect(await view(cn, revised)).toMatchObject({ canDecide: true, mine: null, progress: { yes: 0, need: 2 } });
    expect(await q('select request_id from gov_vote where request_id = $1', [revised])).toHaveLength(0);
    expect((await vote(cn, revised, 'yes')).body).toEqual({ state: 'pending' });
    expect(await readFacts()).toEqual(original);
    expect(await writes()).toHaveLength(baseline);
    expect((await vote(ck, revised, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(ck, revised, 'yes')).body).toEqual({ state: 'applied' });
    expect(await readFacts()).toEqual({ life_status: 'deceased', birth_year: 1402 });
    expect(await writes()).toHaveLength(baseline + 1);
  });

  it('limits a mixed-family scope and clarifies unchanged compound effects, retaining applicable votes and requiring newly informed approval', async () => {
    const { cf, cn, cs, fam } = await filed();
    const b = (await q("insert into kin_group (kind, name) values ('family', 'عائلة اختبار ثانية') returning id"))[0]!.id;
    for (const [person, familyId] of [[P().noura, fam], [P().salman, b]]) {
      await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id)
        select account_id, 'family_moderator', 'group', $2 from person where id = $1`, [person, familyId]);
      await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 9, 'conservative', '{}')", [familyId]);
    }
    const author = (await q<{ account_id: string }>('select account_id from person where id = $1', [P().fahd]))[0]!.account_id;
    const gov = ctx.app.get(GovernanceService);
    const target = P().fahd!;
    const op = 'test.compound_context';
    const summary = { action: 'add', name: 'SYNTHETIC-GLOBAL' };
    const one: Effect = { category: 'add_paternal', target, family: fam, decision: { family: fam, action: 'new_son' } };
    const other: Effect = { category: 'add_paternal', target, family: b };
    gov.register(op, async () => {
      await ctx.pool.query("insert into audit_log (actor_account_id, action) values ($1, $2)", [author, op]);
    });
    const id = (await gov.gate(author, op, ['same-action'], [one, other], summary))!.pending.id;
    const view = async (cookie: string, wanted = id) => (await http().get('/api/governance/requests/approvals').set('cookie', cookie))
      .body.find((x: { id: string }) => x.id === wanted);
    const ledger = async () => q('select id from audit_log where action = $1', [op]);
    expect(await view(cn)).toMatchObject({ summary: { action: 'family_scope_new_son' }, author: null });
    expect(await view(cs)).toMatchObject({ summary: { action: 'family_scope' }, author: null });
    expect((await vote(cs, id, 'yes')).status).toBe(409);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    await ctx.pool.query(`insert into gov_vote (request_id, account_id, answer, as_moderator, at)
      select $1, account_id, 'yes', true, now() - interval '1 day' from person where id = $2`, [id, P().salman]);
    expect(await ledger()).toHaveLength(0);
    const enriched: Effect = { ...other, decision: { family: b, action: 'new_daughter' } };
    const refreshed = await gov.gate(author, op, ['same-action'], [one, enriched], summary);
    expect(refreshed?.pending.id).toBe(id);
    expect(await view(cn)).toMatchObject({ mine: 'yes', progress: { yes: 1 } });
    expect(await view(cs)).toMatchObject({ summary: { action: 'family_scope_new_daughter' }, mine: null, progress: { yes: 0 } });
    expect(await ledger()).toHaveLength(0);
    expect(await q("select id from audit_log where action = 'governance.context_clarified' and object_ref = $1", [`gov:${id}`])).toHaveLength(1);
    expect(await q('select request_id from gov_vote where request_id = $1', [id])).toHaveLength(2);

    const changed = await gov.gate(author, op, ['changed-action'], [one, enriched], { ...summary, name: 'SYNTHETIC-CHANGED' });
    expect(changed?.pending.id).not.toBe(id);
    const altered = await gov.gate(author, op, ['changed-action'], [one, enriched], { ...summary, name: 'SYNTHETIC-RESOLVED-DIFFERENTLY' });
    expect(altered?.pending.id).toBe(changed?.pending.id);
    expect(await view(cn, changed!.pending.id)).toMatchObject({ canDecide: false, mine: null, progress: { yes: 0 } });
    expect((await vote(cn, changed!.pending.id, 'yes')).status).toBe(409);
    expect((await vote(cs, changed!.pending.id, 'no')).status).toBe(409);
    expect(await q("select id from audit_log where action = 'governance.context_changed' and object_ref = $1", [`gov:${changed!.pending.id}`])).toHaveLength(1);
    expect(await states(id)).toEqual({ state: 'pending', failure: null });

    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await ledger()).toHaveLength(1);
    expect(await q("select id from audit_log where action = 'governance.vote' and object_ref = $1 and detail->'previous'->>'answer' = 'yes'", [`gov:${id}`])).toHaveLength(1);
    expect((await http().get('/api/governance/requests/mine').set('cookie', cf)).body).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: changed!.pending.id, state: 'pending' }),
    ]));
  });

  it('limits a mixed-family expanded review to the original recorded vote until the newly clarified family is approved', async () => {
    const { cn, cs, fam: a } = await filed();
    const ck = await verified(ctx, 'khalid', 'سعد');
    const [b, c] = (await q("insert into kin_group (kind, name) values ('family', 'QA-B'), ('family', 'QA-C') returning id")).map(row => row.id);
    const addModerator = (person: string, family: string) => ctx.pool.query(
      `insert into role_assignment (account_id, role, scope_type, scope_id)
       select account_id, 'family_moderator', 'group', $2 from person where id = $1`, [person, family],
    );
    await addModerator(P().noura!, a);
    await addModerator(P().salman!, c!);
    // A uses the balanced rule, so Khalid can observe its progress as a relative without a second moderator.
    for (const family of [b, c]) {
      await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 9, 'conservative', '{}')", [family]);
    }

    const author = (await q<{ account_id: string }>('select account_id from person where id = $1', [P().fahd]))[0]!.account_id;
    const gov = ctx.app.get(GovernanceService);
    const target = P().fahd!;
    const op = 'test.expanded_review_scope';
    const summary = { action: 'add', name: 'SYNTHETIC-FULL-SUMMARY' };
    const effect = (family: string, action?: 'new_son' | 'new_daughter'): Effect => ({
      category: 'add_paternal', target, family, ...(action ? { decision: { family, action } } : {}),
    });
    const effects = [effect(a, 'new_son'), effect(b!), effect(c!, 'new_son')];
    gov.register(op, async () => {
      await ctx.pool.query("insert into audit_log (actor_account_id, action) values ($1, $2)", [author, op]);
    });
    const submit = (input: Effect[]) => gov.gate(author, op, ['same-action'], input, summary);
    const id = (await submit(effects))!.pending.id;
    const view = async (cookie: string) => (await http().get('/api/governance/requests/approvals').set('cookie', cookie))
      .body.find((row: { id: string }) => row.id === id);
    const writes = () => q('select id from audit_log where action = $1', [op]);
    const recordedScopes = () => q(`select detail->'families' as families from audit_log
      where action = 'governance.vote' and object_ref = $1 order by at, id`, [`gov:${id}`]);

    expect(await view(cn)).toMatchObject({ summary: { action: 'family_scope_new_son' }, mine: null, canDecide: true });
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect(await view(cn)).toMatchObject({ mine: 'yes', progress: { yes: 2, need: 2 } });
    expect(await recordedScopes()).toEqual([{ families: [a] }]);

    await addModerator(P().noura!, b!);
    expect(await view(cn)).toMatchObject({ mine: null, partiallyApproved: true, canDecide: false,
      summary: { action: 'family_scope' }, progress: { yes: 0, need: 2 } });
    expect(await view(ck)).toMatchObject({ progress: { yes: 2, need: 2 } });
    expect((await vote(cn, id, 'yes')).status).toBe(409);

    expect((await submit([effects[0]!, effect(b!, 'new_daughter'), effects[2]!]))?.pending.id).toBe(id);
    const expanded = await view(cn);
    expect(expanded).toMatchObject({ mine: null, partiallyApproved: true, canDecide: true, author: null,
      summary: { action: 'family_scope_compound', localActions: ['new_son', 'new_daughter'] }, progress: { yes: 0, need: 2 } });
    expect(JSON.stringify(expanded)).not.toMatch(/QA-C|SYNTHETIC-FULL-SUMMARY/);
    expect(await view(ck)).toMatchObject({ progress: { yes: 2, need: 2 } });
    expect(await recordedScopes()).toEqual([{ families: [a] }]);
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'pending' });
    expect(await writes()).toHaveLength(0);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await recordedScopes()).toEqual([{ families: [a] }, { families: [a, c] }, { families: [a, b] }]);
    expect(await writes()).toHaveLength(1);
  });

  it('D-101: a reviewer who may not see the target is refused at vote() with the generic not_an_approver, and nothing is recorded', async () => {
    const { cs, fam } = await filed(); // salman is not her mahram: noura is hidden from him
    await ctx.pool.query(`update role_assignment set ends = null where role = 'family_moderator'`); // he may approve in the family, but not see her
    const acct = async (p: string | undefined) => {
      const a = (await q<{ account_id: string | null }>('select account_id from person where id = $1', [p]))[0]?.account_id;
      expect(a).toBeTruthy(); // fahd was bound by filed()'s verified()
      return a as string;
    };
    const need = JSON.stringify([{ family: fam, version: 1, approval: 'MODERATOR_APPROVAL', category: 'add_paternal', scope: 'CLOSE' }]);
    const rid = (await q(
      `insert into gov_request (family_id, policy_version, families, category, approval, op, args, target_person_id, summary, author_account_id, idempotency_key)
       values ($1, 1, $2, 'add_paternal', 'MODERATOR_APPROVAL', 'relatives.add', '[]', $3, '{}', $4, 'k-d101') returning id`,
      [fam, need, P().noura, await acct(P().fahd)]))[0]!.id;
    const res = await vote(cs, rid, 'yes');
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ error: 'not_an_approver' });
    expect(JSON.stringify(res.body)).not.toContain('نورة');
    expect((await q('select 1 as id from gov_vote where request_id = $1', [rid])).length).toBe(0);
    expect(await states(rid)).toEqual({ state: 'pending', failure: null });
  });

  it('a rejection writes nothing and stays rejected', async () => {
    const { cn, cs, id } = await filed();
    expect((await vote(cn, id, 'no')).body).toEqual({ state: 'rejected' });
    expect(await named('ماجد')).toBe(0);
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'rejected' });
    expect(await named('ماجد')).toBe(0);
  });

  it('a materially changed scope is not applied: the approval does not cover a family it was not filed for', async () => {
    const { cn, cs, id } = await filed();
    const other = (await q(`insert into kin_group (kind, name) values ('family', 'أخرى') returning id`))[0]!.id;
    await ctx.pool.query(`insert into membership (person_id, group_id, basis) values ($1, $2, 'marriage')`, [P().fahd, other]);
    const rules = JSON.stringify({ add_paternal: { scope: 'CLOSE', approval: 'MODERATOR_APPROVAL' } });
    await ctx.pool.query(`insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'custom', $2)`, [other, rules]);
    await vote(cn, id, 'yes');
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'failed' });
    expect(await named('ماجد')).toBe(0);
    expect(await states(id)).toEqual({ state: 'failed', failure: 'governance_stale' });
  });

  it('valid final approval applies exactly once; the same approval again is idempotent', async () => {
    const { cn, cs, id } = await filed();
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await named('ماجد')).toBe(1);
    expect((await q(`select id from change_set where kind = 'relative.add_son'`)).length).toBe(1);
    expect((await q(`select id from inbox_item where kind = 'gov_result'`)).length).toBe(1);
  });

  it('recovers a committed approval after interruption before the executor claim, only once', async () => {
    const { cn, cs, id } = await filed();
    const gov = ctx.app.get(GovernanceService) as unknown as { execute(id: string): Promise<string> };
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });

    const interruption = vi.spyOn(gov, 'execute').mockRejectedValueOnce(new Error('interrupted before acquiring execution claim'));
    try {
      expect((await vote(cs, id, 'yes')).status).toBe(500);
      expect((await q<{ execution_queued: boolean }>('select execution_queued from gov_request where id = $1', [id]))[0]?.execution_queued).toBe(true);
      expect(await named('ماجد')).toBe(0);
    } finally {
      interruption.mockRestore();
    }

    const restarted = await startApp();
    try {
      await expect.poll(() => states(id)).toEqual({ state: 'applied', failure: null });
    } finally {
      await restarted.app.close();
    }
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await named('ماجد')).toBe(1);
    expect((await q("select id from inbox_item where kind = 'gov_result'")).length).toBe(1);
  });

  it('leaves a legacy or already-claimed executing request untouched', async () => {
    const { cs, id } = await filed();
    await ctx.pool.query("update gov_request set state = 'executing' where id = $1", [id]);
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'executing' });
    expect(await named('ماجد')).toBe(0);
  });

  it.each(['before-effect', 'inside-domain-transaction', 'after-effect', 'after-receipt'] as const)(
    'handles interruption %s without replaying the governed mutation',
    async boundary => {
      const { cf, cn, cs, id } = await filed();
      const gov = ctx.app.get(GovernanceService) as unknown as {
        executors: Map<string, (author: string, args: unknown[]) => Promise<unknown>>;
        recordExecution(id: string, failure: string | null): Promise<void>;
        settleExecution(id: string): Promise<string>;
      };
      expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
      const op = 'relatives.add';
      const realExecutor = gov.executors.get(op);
      if (!realExecutor) throw new Error('missing real lineage executor');
      const interruption = new Error('simulated interruption at the execution boundary');
      let restore = () => { gov.executors.set(op, realExecutor); };
      if (boundary === 'before-effect') {
        gov.executors.set(op, async () => { throw interruption; });
      } else if (boundary === 'inside-domain-transaction') {
        const spy = vi.spyOn(ctx.app.get(GovernanceService), 'recordDomainEffect').mockRejectedValueOnce(interruption);
        restore = () => spy.mockRestore();
      } else {
        const spy = boundary === 'after-effect'
          ? vi.spyOn(gov, 'recordExecution').mockRejectedValueOnce(interruption)
          : vi.spyOn(gov, 'settleExecution').mockRejectedValueOnce(interruption);
        restore = () => spy.mockRestore();
      }
      try {
        const result = await vote(cs, id, 'yes');
        expect(result.status).toBe(boundary === 'before-effect' || boundary === 'inside-domain-transaction' ? 200 : 500);
      } finally {
        restore();
      }

      const effects = boundary === 'before-effect' || boundary === 'inside-domain-transaction' ? 0 : 1;
      expect(await named('ماجد')).toBe(effects);
      const restarted = await startApp();
      try {
        if (effects) {
          await expect.poll(() => states(id)).toEqual({ state: 'applied', failure: null });
        } else {
          const res = await restarted.http().get('/api/governance/requests/mine').set('cookie', cf);
          expect(res.body).toEqual(expect.arrayContaining([
            expect.objectContaining({ id, state: 'executing', failure: 'execution_outcome_unconfirmed' }),
          ]));
          expect(await states(id)).toEqual({ state: 'executing', failure: 'execution_outcome_unconfirmed' });
        }
        const duplicateVotes = await Promise.all([vote(cs, id, 'yes'), vote(cn, id, 'yes')]);
        const expected = effects ? 'applied' : 'executing';
        for (const duplicate of duplicateVotes) expect(duplicate.body).toEqual({ state: expected });
        expect(await named('ماجد')).toBe(effects);
        expect((await q("select id from change_set where kind = 'relative.add_son'")).length).toBe(effects);
        expect((await q("select id from inbox_item where kind = 'gov_result'")).length).toBe(effects);
      } finally {
        await restarted.app.close();
      }
    },
  );

  /**
   * Final execution through the real GovernanceService with a test-only registered operation: its executor re-enters
   * gate() (as every governed write does) and, only if gate lets it through, writes one audit_log marker.
   * The request is filed directly under a pinned policy version and claimed as 'executing', then execute() runs it.
   */
  const OP = 'test.final_execution_175';
  const marks = async () => (await q(`select id from audit_log where action = $1`, [OP])).length;
  const runFinal = async (o: { rule: { scope: string; approval: string }; filedApproval: string; effect: (fam: string) => Effect; target: string }) => {
    const gov = ctx.app.get(GovernanceService);
    const fam = await family();
    await verified(ctx, 'fahd'); // seedDemo() binds only khalid; this binds Fahd's account before it is read
    const acct = (await q<{ account_id: string | null }>('select account_id from person where id = $1', [P().fahd]))[0]?.account_id;
    expect(acct).toBeTruthy();
    if (!acct) throw new Error('fahd has no account');
    await ctx.pool.query('delete from family_policy where family_id = $1', [fam]);
    await ctx.pool.query(`insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'custom', $2)`, [fam, JSON.stringify({ add_paternal: o.rule })]);
    const effect = o.effect(fam);
    gov.register(OP, async (author, args) => {
      if (await gov.gate(author, OP, args, [effect], {})) return;
      await ctx.pool.query(`insert into audit_log (actor_account_id, action) values ($1, $2)`, [author, OP]);
    });
    const need = JSON.stringify([{ family: fam, version: 1, approval: o.filedApproval, category: 'add_paternal', scope: o.rule.scope }]);
    const rid = (await q(
      `insert into gov_request (family_id, policy_version, families, category, approval, op, args, target_person_id, summary, author_account_id, idempotency_key, state, execution_queued)
       values ($1, 1, $2, 'add_paternal', $3, $4, '[]', $5, '{}', $6, 'k-final-175', 'executing', true) returning id`,
      [fam, need, o.filedApproval, OP, o.target, acct]))[0]!.id;
    const state = await (gov as unknown as { execute(id: string): Promise<string> }).execute(rid);
    return { gov, fam, rid, state };
  };

  it('final execution: an effect for the same family that needs a stricter approval than filed is refused as governance_stale, with no write', async () => {
    // Filed under TWO_RELATIVES; the pinned policy version now asks MODERATOR_APPROVAL for this category; the author is no moderator.
    const { rid, state } = await runFinal({
      rule: { scope: 'ALL', approval: 'MODERATOR_APPROVAL' }, filedApproval: 'TWO_RELATIVES', target: P().fahd!,
      effect: fam => ({ category: 'add_paternal', target: P().fahd!, family: fam }),
    });
    expect(state).toBe('failed');
    expect(await states(rid)).toEqual({ state: 'failed', failure: 'governance_stale' });
    expect(await marks()).toBe(0);
  });

  it('final execution: an effect target with no resolved family falls back to the author\'s family (stricter approval is found there)', async () => {
    const orphan = (await q(`insert into person (gender) values ('m') returning id`))[0]!.id;
    const gov = ctx.app.get(GovernanceService);
    expect(await gov.familiesOf(ctx.pool, orphan)).toEqual([]); // the target itself resolves to no family
    const fam = await family();
    expect(await gov.familiesOf(ctx.pool, P().fahd!)).toContain(fam); // the author's family is where the fallback lands
    // Without the fallback, no family would be checked and the write would run (state 'applied', one marker).
    const { rid, state } = await runFinal({
      rule: { scope: 'ALL', approval: 'MODERATOR_APPROVAL' }, filedApproval: 'TWO_RELATIVES', target: orphan,
      effect: () => ({ category: 'add_paternal', target: orphan }),
    });
    expect(state).toBe('failed');
    expect(await states(rid)).toEqual({ state: 'failed', failure: 'governance_stale' });
    expect(await marks()).toBe(0);
  });
});

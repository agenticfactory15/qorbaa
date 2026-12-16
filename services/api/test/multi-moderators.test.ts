import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionsService } from '../src/identity/sessions.service';
import { MAX_MODERATORS } from '../src/moderation/moderators.service';
import { addRelative, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-295 (5), D-299 (defaults pending owner confirmation): a family may have several moderators, at most five; a moderator
// adds a verified member of the family, removes a co-moderator or steps down, never leaving the family without one; the
// super admin adds and may remove the last; the first decision on a report or a request wins. Synthetic family (D-057):
// إبراهيم → سعد → خالد → سلمان; إبراهيم → عبدالله → فهد, نورة.
describe.skipIf(!testUrl)('several moderators per family (D-299)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const accOf = async (k: string) => (await q<{ account_id: string }>('select account_id from person where id = $1', [P()[k]]))[0]!.account_id;
  const family = async () => (await q<{ id: string }>(`select id from kin_group where name = 'الاصطناعي'`))[0]!.id;
  const khalid = async () => `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
  const founder = async () => ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [ctx.demo.inviterAccountId, await family()]);
  const active = async () => (await q<{ account_id: string }>(`select account_id from role_assignment where role = 'family_moderator' and ends is null and scope_id = $1 order by starts, id`, [await family()])).map(r => r.account_id);
  const base = async () => `/api/families/${await family()}/moderators`;
  const add = async (c: string, person: string) => http().post(await base()).set('cookie', c).send({ personId: person });
  const remove = async (c: string, person: string) => http().post(`${await base()}/${person}/remove`).set('cookie', c).send({});
  const stepDown = async (c: string) => http().post(`${await base()}/step-down`).set('cookie', c).send({});
  const inbox = async (account: string, kind: string) => (await q(`select 1 from inbox_item where account_id = $1 and kind = $2`, [account, kind])).length;
  /** Synthetic accounts holding the role, to reach the limit without more registered relatives. */
  const fillers = async (n: number) => {
    for (let i = 0; i < n; i++) {
      const a = (await q<{ id: string }>('insert into account default values returning id'))[0]!.id;
      await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [a, await family()]);
    }
  };

  it('the founder adds a second moderator: both act, one steps down; audited, and everyone concerned is told', async () => {
    const ck = await khalid();
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await founder();
    // a member sees who moderates; the second moderator gets an inbox item and sees the family's moderators
    expect((await http().get(await base()).set('cookie', cn).expect(200)).body).toMatchObject({ max: MAX_MODERATORS, canManage: false, moderators: [{ me: false }] });
    await add(ck, P().fahd!).then(r => expect(r.body).toEqual({ ok: true }));
    expect(await active()).toEqual([ctx.demo.inviterAccountId, await accOf('fahd')]);
    expect(await inbox(await accOf('fahd'), 'moderator_granted')).toBe(1);
    const inboxText = (await http().get('/api/inbox').set('cookie', cf)).body;
    expect(JSON.stringify(inboxText)).toContain('أصبحت أحد مشرفي عائلتك');
    const list = (await http().get(await base()).set('cookie', cf).expect(200)).body;
    expect(list.canManage).toBe(true);
    expect(list.moderators.map((m: { name: string; me: boolean }) => [m.name, m.me])).toEqual([['خالد الاصطناعي', false], ['فهد الاصطناعي', true]]);
    // both act: each sees the moderation queue, each may edit the family's rules
    expect((await http().get('/api/moderation').set('cookie', ck)).status).toBe(200);
    expect((await http().get('/api/moderation').set('cookie', cf)).status).toBe(200);
    expect((await http().get(`/api/governance/families/${await family()}`).set('cookie', cf)).body.canEdit).toBe(true);
    await http().put(`/api/governance/families/${await family()}`).set('cookie', ck).send({ mode: 'balanced', expectedVersion: 0 }).expect(200);
    await http().put(`/api/governance/families/${await family()}`).set('cookie', cf).send({ mode: 'conservative', expectedVersion: 1 }).expect(200);
    // the founder steps down; the other moderator is told; khalid loses every moderator power at once
    await stepDown(ck).then(r => expect(r.body).toEqual({ ok: true }));
    expect(await active()).toEqual([await accOf('fahd')]);
    expect(await inbox(await accOf('fahd'), 'moderators_changed')).toBe(1);
    expect((await http().get('/api/moderation').set('cookie', ck)).body).toEqual({ error: 'not_moderator' });
    expect((await http().get(`/api/governance/families/${await family()}`).set('cookie', ck)).body.canEdit).toBe(false);
    // the last one cannot step down
    await stepDown(cf).then(r => expect([r.status, r.body.error]).toEqual([409, 'last_moderator']));
    expect((await q<{ action: string }>(`select action from audit_log where action like 'moderator.%' order by id`)).map(r => r.action))
      .toEqual(['moderator.add', 'moderator.step_down']);
  });

  it('negative: who may add, whom, how many; who may remove; never the last', async () => {
    const ck = await khalid();
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await founder();
    // a member who does not moderate cannot add or remove
    await add(cf, P().noura!).then(r => expect([r.status, r.body.error]).toEqual([403, 'not_moderator']));
    await remove(cf, P().khalid!).then(r => expect([r.status, r.body.error]).toEqual([403, 'not_moderator']));
    // not a verified member: a person with no account, an unknown id, someone of another family
    await add(ck, P().saad!).then(r => expect([r.status, r.body.error]).toEqual([400, 'person_invalid']));
    await add(ck, '00000000-0000-4000-8000-000000000000').then(r => expect(r.status).toBe(400));
    const other = (await q<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'عائلة أخرى تجريبية') returning id`))[0]!.id;
    await ctx.pool.query(`update membership set group_id = $2 where person_id = $1 and basis = 'lineage'`, [P().salman, other]);
    await add(ck, P().salman!).then(r => expect([r.status, r.body.error]).toEqual([400, 'person_invalid']));
    // a moderator of another family cannot manage this one
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accOf('salman'), other]);
    await add(cs, P().fahd!).then(r => expect([r.status, r.body.error]).toEqual([403, 'not_moderator']));
    // a member under an edit restriction in this family is not made moderator
    const restriction = (await http().post('/api/moderation/restrictions').set('cookie', ck).send({ accountPersonId: P().noura, level: 'self', reason: 'سبب تجريبي' }).expect(200)).body.id as string;
    await add(ck, P().noura!).then(r => expect([r.status, r.body.error]).toEqual([409, 'person_restricted']));
    // twice is refused; the sixth is refused
    await add(ck, P().fahd!).then(r => expect(r.status).toBe(200));
    await add(ck, P().fahd!).then(r => expect([r.status, r.body.error]).toEqual([409, 'already_moderator']));
    await fillers(MAX_MODERATORS - 2);
    expect(await active()).toHaveLength(MAX_MODERATORS);
    await http().post(`/api/moderation/restrictions/${restriction}/lift`).set('cookie', ck).expect(200);
    await add(ck, P().noura!).then(r => expect([r.status, r.body.error]).toEqual([409, 'moderators_full']));
    // co-moderators never restrict each other (D-299 default)
    await http().post('/api/moderation/restrictions').set('cookie', ck).send({ accountPersonId: P().fahd, level: 'self', reason: 'سبب تجريبي' })
      .expect(403, { error: 'co_moderator' });
    // a moderator removes a co-moderator; he and the others are told; he then cannot act
    await remove(ck, P().fahd!).then(r => expect(r.body).toEqual({ ok: true }));
    expect(await inbox(await accOf('fahd'), 'moderator_removed')).toBe(1);
    expect((await http().get('/api/moderation').set('cookie', cf)).body).toEqual({ error: 'not_moderator' });
    await remove(ck, P().fahd!).then(r => expect(r.status).toBe(404)); // no longer a moderator
    // never the last: end the fillers, then neither removing nor stepping down leaves the family without one
    await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator' and account_id <> $1 and scope_id = $2`, [ctx.demo.inviterAccountId, await family()]);
    await remove(ck, P().khalid!).then(r => expect([r.status, r.body.error]).toEqual([409, 'last_moderator']));
    // an outsider does not see the list
    const outsider = (await q<{ id: string }>('insert into account default values returning id'))[0]!.id;
    const co = `qurba_session=${await ctx.app.get(SessionsService).create(outsider, 't')}`;
    await http().get(await base()).set('cookie', co).expect(404);
    expect(cn).toBeTruthy();
  });

  it('a removed moderator loses the family-link revoke right (ends is null), and the hand-over still works', async () => {
    const ck = await khalid();
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await founder();
    await http().post('/api/family/share').set('cookie', cf).send({ slug: 'SyntheticLink' }).expect(200);
    await add(ck, P().noura!).then(r => expect(r.status).toBe(200));
    await remove(ck, P().noura!).then(r => expect(r.status).toBe(200));
    await http().post('/api/family/share/revoke').set('cookie', cn).send({}).expect(403, { error: 'family_link_edit_forbidden' });
    expect((await http().get('/api/family/share').set('cookie', cn)).body.canRevoke).toBe(false);
    // D-085 hand-over: add + step down in one go
    await http().post('/api/moderation/handover').set('cookie', ck).send({ personId: P().fahd }).expect(200, { ok: true });
    expect(await active()).toEqual([await accOf('fahd')]);
    await http().post('/api/moderation/handover').set('cookie', cf).send({ personId: P().fahd }).expect(400);
  });

  it('concurrency: two step-downs leave one moderator; two adds at four reach exactly five', async () => {
    const ck = await khalid();
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await founder();
    await add(ck, P().fahd!);
    const downs = await Promise.all([stepDown(ck), stepDown(cf)]);
    expect(downs.map(r => r.status).sort()).toEqual([200, 409]);
    expect(downs.find(r => r.status === 409)!.body.error).toBe('last_moderator');
    expect(await active()).toHaveLength(1);
    // back to two moderators, plus two synthetic ones: four; two adds at once, only one fits
    const left = (await active())[0]!;
    const cl = left === ctx.demo.inviterAccountId ? ck : cf;
    if (left !== ctx.demo.inviterAccountId) await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [ctx.demo.inviterAccountId, await family()]);
    else await add(ck, P().fahd!);
    await fillers(MAX_MODERATORS - 3);
    expect(await active()).toHaveLength(MAX_MODERATORS - 1);
    const cs = await verified(ctx, 'salman', 'خالد');
    const adds = await Promise.all([add(cl, P().noura!), add(cl, P().salman!)]);
    expect(adds.map(r => r.status).sort()).toEqual([200, 409]);
    expect(adds.find(r => r.status === 409)!.body.error).toBe('moderators_full');
    expect(await active()).toHaveLength(MAX_MODERATORS);
    expect([cn, cs].length).toBe(2);
  });

  it('concurrency: two moderators act on one report: the first decision wins, the other is told; inbox cleared for both', async () => {
    const ck = await khalid();
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await founder();
    await add(ck, P().fahd!);
    const post = (await http().post('/api/posts').set('cookie', cf).send({ kind: 'text', body: 'نص تجريبي للبلاغ' })).body;
    await http().post('/api/reports').set('cookie', cn).send({ objectType: 'post', objectId: post.id, reason: 'سبب تجريبي للبلاغ' }).expect(200);
    expect(await inbox(ctx.demo.inviterAccountId, 'report') + await inbox(await accOf('fahd'), 'report')).toBe(2);
    const id = (await http().get('/api/moderation').set('cookie', ck)).body.reports[0].id as string;
    const acts = await Promise.all([
      http().post(`/api/moderation/reports/${id}`).set('cookie', ck).send({ action: 'hide' }),
      http().post(`/api/moderation/reports/${id}`).set('cookie', cf).send({ action: 'dismiss' }),
    ]);
    expect(acts.map(r => r.status).sort()).toEqual([200, 409]);
    expect(acts.find(r => r.status === 409)!.body.error).toBe('already_handled');
    const winner = acts.find(r => r.status === 200)!.body.state as string;
    expect((await q<{ state: string }>('select state from content_report where id = $1', [id]))[0]!.state).toBe(winner);
    expect((await q<{ state: string }>('select state from post where id = $1', [post.id]))[0]!.state).toBe(winner === 'hidden' ? 'hidden' : 'published');
    expect(await inbox(ctx.demo.inviterAccountId, 'report') + await inbox(await accOf('fahd'), 'report')).toBe(0);
    expect((await q(`select 1 from audit_log where action like 'moderator.report_%'`)).length).toBe(1);
  });

  it('concurrency: a request for «the moderator» is decided once by either of two; policy saves never overwrite each other', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2), ($3, 'family_moderator', 'group', $2)`,
      [await accOf('salman'), await family(), await accOf('noura')]);
    const gov = `/api/governance/families/${await family()}`;
    const saves = await Promise.all([http().put(gov).set('cookie', cs).send({ mode: 'conservative', expectedVersion: 0 }), http().put(gov).set('cookie', cn).send({ mode: 'balanced', expectedVersion: 0 })]);
    expect(saves.map(r => r.status).sort()).toEqual([200, 409]);
    expect(saves.find(r => r.status === 409)!.body.error).toBe('policy_changed');
    await http().put(gov).set('cookie', cs).send({ mode: 'conservative', expectedVersion: 1 });
    const r = await addRelative(http(), cf, `/api/persons/${P().fahd}/relatives`, { relation: 'son', name: { given: 'ماجد' }, alive: true, options: { sameNameOk: true } });
    expect(r.body.pending).toMatchObject({ approval: 'MODERATOR_APPROVAL' });
    const id = r.body.pending.id as string;
    expect((await q(`select 1 from inbox_item where kind = 'gov_request' and object_ref = $1`, [`gov:${id}`])).length).toBe(2); // both moderators are asked
    const votes = await Promise.all([
      http().post(`/api/governance/requests/${id}/vote`).set('cookie', cs).send({ answer: 'yes' }),
      http().post(`/api/governance/requests/${id}/vote`).set('cookie', cn).send({ answer: 'no' }),
    ]);
    expect(votes.map(v => v.status)).toEqual([200, 200]);
    const final = (await q<{ state: string }>('select state from gov_request where id = $1', [id]))[0]!.state;
    expect(['applied', 'rejected']).toContain(final);
    // the later voter is told the outcome (or that it is being applied), never a second, opposite decision
    expect(votes.every(v => v.body.state === final || (final === 'applied' && v.body.state === 'executing'))).toBe(true);
    expect((await q('select 1 from person_name where given = $1', ['ماجد'])).length).toBe(final === 'applied' ? 1 : 0);
    expect((await q(`select 1 from inbox_item where kind = 'gov_request' and object_ref = $1`, [`gov:${id}`])).length).toBe(0);
  });

  it('super admin: adds (no longer replaces) within the maximum, and may remove the last moderator', async () => {
    const cf = await verified(ctx, 'fahd');
    await verified(ctx, 'noura');
    await founder();
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf('fahd')]);
    await http().post('/api/auth/password').set('cookie', cf).send({ email: 'multi-mod-admin@example.test', password: 'admin password' });
    await http().post('/api/admin/step-up').set('cookie', cf).send({ password: 'admin password' }).expect(200);
    await http().post('/api/admin/moderators').set('cookie', cf).send({ groupId: await family(), personId: P().noura }).expect(200);
    expect(await active()).toEqual([ctx.demo.inviterAccountId, await accOf('noura')]);
    const fam = (await http().get('/api/admin/families').set('cookie', cf)).body[0];
    expect(fam.moderators.map((m: { name: string }) => m.name)).toEqual(['خالد', 'نورة']);
    expect(fam.moderator).toBe('خالد');
    await http().post('/api/admin/moderators').set('cookie', cf).send({ groupId: await family(), personId: P().noura }).expect(409, { error: 'already_moderator' });
    await http().post('/api/admin/moderators/remove').set('cookie', cf).send({ groupId: await family(), personId: P().noura }).expect(200);
    await http().post('/api/admin/moderators/remove').set('cookie', cf).send({ groupId: await family(), personId: P().khalid }).expect(200);
    expect(await active()).toEqual([]);
    expect((await q<{ action: string }>(`select action from audit_log where action like 'admin.moderator_%' order by id`)).map(r => r.action))
      .toEqual(['admin.moderator_add', 'admin.moderator_remove', 'admin.moderator_remove']);
  });

  it('the founder is recorded in the audit log (D-085, D-299)', async () => {
    const r = await http().post('/api/join/start').send({ family: 'التجربة المتعددة', noTribe: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } });
    expect(r.status).toBe(200);
    expect((await q(`select 1 from audit_log where action = 'moderator.founder'`)).length).toBe(1);
  });
});

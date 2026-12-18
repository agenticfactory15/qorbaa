import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizeName } from '@qurba/arabic';
import { refreshAll } from '../src/kinship/graph';
import { InvitesService } from '../src/invites/invites.service';
import { SessionsService } from '../src/identity/sessions.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Moderation (FR-025, FR-095, D-070, D-085), admin console (FR-090), feedback and data requests (FR-096, FR-075),
// two-person legal opening of a hidden donor (D-082).
describe.skipIf(!testUrl)('moderation and admin console', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const accOf = async (k: string) => (await ctx.pool.query('select account_id from person where id = $1', [P()[k]])).rows[0].account_id as string;
  async function makeAdmin(cookie: string, key: string, email: string) {
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf(key)]);
    await http().post('/api/auth/password').set('cookie', cookie).send({ email, password: 'admin password' });
    await http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' });
  }
  const group = async (c: string) => (await http().get('/api/groups/mine').set('cookie', c)).body.find((x: { kind: string }) => x.kind === 'family').id as string;

  it('renames, reassigns the tribe and archives a populated family from the stepped-up console', async () => {
    const member = await verified(ctx, 'noura');
    const admin = await verified(ctx, 'fahd');
    await makeAdmin(admin, 'fahd', 'family-admin@example.test');
    const account = await accOf('fahd');
    const id = await group(admin);
    const path = `/api/admin/families/${id}`;
    const list = () => http().get('/api/admin/families').set('cookie', admin).expect(200);
    const before = (await list()).body.find((f: { id: string }) => f.id === id);
    const values = { expectedName: before.name, expectedParentId: before.parentId, name: 'عائلة تجريبية جديدة', tribe: 'قبيلة تجريبية', reason: 'تصحيح بيانات الاختبار' };
    await http().put(path).set('cookie', member).send(values).expect(403);
    await http().post(`${path}/invite`).set('cookie', admin).send({ slug: 'TemporaryExample' }).expect(200);
    await http().put(path).set('cookie', admin).send(values).expect(200);
    await http().put(path).set('cookie', admin).send(values).expect(409, { error: 'family_changed' });
    const after = (await list()).body.find((f: { id: string }) => f.id === id);
    expect(after).toMatchObject({ name: values.name, tribe: values.tribe, members: before.members });
    const link = '/api/join/link/family:TemporaryExample';
    await http().get(link).expect(200);
    const other = (await ctx.pool.query("insert into kin_group(kind, name) values ('family', 'عائلة تجريبية أخرى') returning id")).rows[0].id;
    await ctx.pool.query("insert into membership(person_id, group_id, basis) values ($1, $2, 'lineage')", [P().noura, other]);
    const removal = { expectedName: after.name, expectedParentId: after.parentId, confirmName: after.name, reason: 'إزالة شجرة تجريبية غير صحيحة' };
    await http().post(`${path}/delete`).set('cookie', member).send(removal).expect(403);
    await http().post(`${path}/delete`).set('cookie', admin).send({ ...removal, confirmName: before.name }).expect(400, { error: 'family_confirmation' });
    await http().post(`${path}/delete`).set('cookie', admin).send(removal).expect(200, { ok: true, removedPeople: before.members - 1 });
    await http().get(link).expect(404);
    await http().get('/api/join/families').query({ name: after.name }).expect(200, []);
    expect((await list()).body.some((f: { id: string }) => f.id === id)).toBe(false);
    expect((await ctx.pool.query('select removed_at, account_id from person where id = $1', [P().fahd])).rows[0])
      .toMatchObject({ removed_at: expect.any(Date), account_id: null });
    expect((await ctx.pool.query('select removed_at from person where id = $1', [P().noura])).rows[0].removed_at).toBeNull();
    expect((await ctx.pool.query("select count(*)::int as n from credential where account_id = $1 and revoked_at is null", [account])).rows[0].n).toBe(1);
    await http().post('/api/auth/login').send({ email: 'family-admin@example.test', password: 'admin password' }).expect(200);
    expect((await ctx.pool.query('select previous_account_id from archived_family_membership where archive_group_id = $1 and group_id = $1 and person_id = $2', [id, P().fahd])).rows[0].previous_account_id).toBe(account);
    await expect(ctx.pool.query("insert into membership(person_id, group_id, basis) values ($1, $2, 'lineage')", [P().noura, id])).rejects.toMatchObject({ code: '23503' });
    await expect(ctx.pool.query("insert into membership(person_id, group_id, basis) values ($1, $2, 'lineage')", [P().fahd, other])).rejects.toMatchObject({ code: '23503' });
    await http().post('/api/join/start').send({
      family: after.name, tribe: after.tribe, newFamily: true, name: { given: 'زيد', father: 'عمرو' }, gender: 'm',
    }).expect(200);
    expect((await ctx.pool.query("select action from audit_log where object_ref = $1 and action in ('admin.family_edit', 'admin.family_archive') order by id", [`group:${id}`])).rows)
      .toEqual([{ action: 'admin.family_edit' }, { action: 'admin.family_archive' }]);
  });

  it('allows only a stepped-up platform admin to update a family biography and keeps its revisions', async () => {
    const member = await verified(ctx, 'fahd');
    const g = await group(member);
    const path = `/api/admin/families/${g}/about`;
    const values = { body: 'نبذة للعائلة الاصطناعية', reason: 'إضافة النبذة', revisionId: null };
    expect((await http().get(path).set('cookie', member)).status).toBe(403);
    expect((await http().put(path).set('cookie', member).send(values)).status).toBe(403);
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accOf('fahd'), g]);
    expect((await http().put(path).set('cookie', member).send(values)).body.error).toBe('not_admin');

    const admin = await verified(ctx, 'salman');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf('salman')]);
    expect((await http().get(path).set('cookie', admin)).body.error).toBe('step_up_required');
    await http().post('/api/auth/password').set('cookie', admin).send({ email: 'admin@example.test', password: 'admin password' }).expect(200);
    await http().post('/api/admin/step-up').set('cookie', admin).send({ password: 'admin password' }).expect(200);
    await http().get(path).set('cookie', admin).expect(200, { body: '', revisionId: null });
    const first = await http().put(path).set('cookie', admin).send(values).expect(200);
    const update = { ...values, body: 'نبذة محدثة للعائلة الاصطناعية' };
    expect((await http().put(path).set('cookie', admin).send(update)).body.error).toBe('revision_changed');
    await http().put(path).set('cookie', admin).send({ ...update, revisionId: first.body.revisionId }).expect(200);
    expect((await ctx.pool.query('select body from revision order by created_at')).rows.map(r => r.body)).toEqual([values.body, update.body]);
    expect((await ctx.pool.query("select count(*)::int as n from audit_log where action = 'admin.family_about'")).rows[0].n).toBe(2);
  });

  it('searches and corrects only the selected family, and protects parents and linked records from deletion', async () => {
    const member = await verified(ctx, 'noura');
    const admin = await verified(ctx, 'fahd');
    await makeAdmin(admin, 'fahd', 'admin@example.test');
    const g = await group(member);
    const base = `/api/admin/families/${g}/people`;
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'اختبار آخر') returning id")).rows[0].id;
    const wrong = `/api/admin/families/${other}/people/${P().noura}`;
    const facts = { life: 'alive', birth: { calendar: 'greg', year: 2000 }, names: { given: 'نور' }, phone: '+12025550123', reason: 'تصحيح بيانات الاختبار' };
    await http().get(base).query({ q: 'نورة عبدالله' }).set('cookie', member).expect(403);
    await http().put(`${base}/${P().noura}`).set('cookie', member).send(facts).expect(403);
    await http().post(`${base}/${P().noura}`).set('cookie', member).send({ action: 'reset_account', reason: facts.reason }).expect(403);
    const { body: found } = await http().get(base).query({ q: 'نُورة عبد الله' }).set('cookie', admin).expect(200);
    expect(found).toEqual([{ id: P().noura, name: 'نورة', father: 'عبدالله', gender: 'f', accountId: await accOf('noura'), fullName: 'نورة عبدالله إبراهيم الاصطناعي' }]);
    expect(found).toEqual([{ id: P().noura, name: 'نورة', father: 'عبدالله', gender: 'f', accountId: await accOf('noura') }]);
    // Owner, 2026-12-17: «بنت» or «بن» typed between the names finds the same person.
    expect((await http().get(base).query({ q: 'نورة بنت عبدالله' }).set('cookie', admin).expect(200)).body).toEqual(found);
    expect((await http().get(base).query({ q: 'نورة بن عبد الله' }).set('cookie', admin).expect(200)).body).toEqual(found);
    await http().get(wrong).set('cookie', admin).expect(404);
    await http().put(wrong).set('cookie', admin).send(facts).expect(404);
    await http().post(wrong).set('cookie', admin).send({ action: 'remove', reason: facts.reason }).expect(404);
    const { body: saved } = await http().put(`${base}/${P().noura}`).set('cookie', admin).send(facts).expect(200);
    expect(saved).toMatchObject({ birth: facts.birth, names: { given: 'نور' }, phone: facts.phone });
    const removal = { action: 'remove', reason: 'سجل اختباري مكرر' };
    await http().post(`${base}/${P().noura}`).set('cookie', admin).send(removal).expect(409, { error: 'registered' });
    await http().post(`${base}/${P().abdullah}`).set('cookie', admin).send(removal).expect(409, { error: 'has_children' });
    await http().post(`${base}/${P().salman}`).set('cookie', admin).send(removal).expect(200, { state: 'removed' });
    const { body: gone } = await http().get(base).query({ q: 'سلمان' }).set('cookie', admin).expect(200);
    expect(gone).toEqual([]);
    expect((await ctx.pool.query('select removed_at from person where id = $1', [P().salman])).rows[0].removed_at).not.toBeNull();
  });

  it('finds, corrects and removes people attached to a family although they belong to no family (outside=true)', async () => {
    const admin = await verified(ctx, 'fahd');
    await makeAdmin(admin, 'fahd', 'admin@example.test');
    const g = await group(admin);
    const base = `/api/admin/families/${g}/people`;
    // Synthetic outsiders: Noura's daughter Hessa is married to Mazen (no family); their daughter Reem belongs to no family.
    const newPerson = async (given: string, gender: 'm' | 'f') => {
      const id = (await ctx.pool.query("insert into person (gender, life_status) values ($1, 'alive') returning id", [gender])).rows[0].id as string;
      await ctx.pool.query('insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $4)', [id, given, 'آل مازن', normalizeName(given)]);
      const record = (await ctx.pool.query("insert into person_record (person_id, source) values ($1, 'user') returning id", [id])).rows[0].id as string;
      return { id, record };
    };
    const parentOf = (from: string, to: string) => ctx.pool.query("insert into relation (type, from_record, to_record) values ('PARENT_OF', $1, $2)", [from, to]);
    const nouraRecord = (await ctx.pool.query('select id from person_record where person_id = $1', [P().noura])).rows[0].id as string;
    const hessa = await newPerson('حصة', 'f');
    const mazen = await newPerson('مازن', 'm');
    const reem = await newPerson('ريم', 'f');
    const ghada = await newPerson('غادة', 'f'); // no relation: another component
    const haifa = await newPerson('هيفاء', 'f'); // a lineage member of another family
    await parentOf(nouraRecord, hessa.record);
    await parentOf(hessa.record, reem.record);
    await parentOf(mazen.record, reem.record);
    await parentOf(nouraRecord, haifa.record);
    const other = (await ctx.pool.query("insert into kin_group (kind, name) values ('family', 'عائلة أخرى') returning id")).rows[0].id as string;
    await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [haifa.id, other]);
    await refreshAll(ctx.pool);

    const { body: found } = await http().get(base).query({ q: 'ريم' }).set('cookie', admin).expect(200);
    expect(found).toEqual([{ id: reem.id, name: 'ريم', gender: 'f', father: 'مازن', accountId: null, outside: true, fullName: expect.any(String) }]);
    expect((await http().get(base).query({ q: 'حصة' }).set('cookie', admin)).body).toEqual([expect.objectContaining({ id: hessa.id, outside: true })]);
    expect((await http().get(base).query({ q: 'غادة' }).set('cookie', admin)).body).toEqual([]);
    // D-306: a daughter of a member kept in another family is found here, marked with her family, and managed there.
    expect((await http().get(base).query({ q: 'هيفاء' }).set('cookie', admin)).body)
      .toEqual([{ id: haifa.id, name: 'هيفاء', gender: 'f', father: null, accountId: null, outside: true, elsewhere: true, family: 'عائلة أخرى', fullName: expect.any(String) }]);
    const { body: member } = await http().get(base).query({ q: 'نورة' }).set('cookie', admin).expect(200);
    expect(member).toEqual([{ id: P().noura, name: 'نورة', father: 'عبدالله', gender: 'f', accountId: await accOf('noura'), fullName: 'نورة عبدالله إبراهيم الاصطناعي' }]);

    await http().get(`${base}/${reem.id}`).set('cookie', admin).expect(200);
    await http().get(`${base}/${ghada.id}`).set('cookie', admin).expect(404);
    await http().get(`${base}/${haifa.id}`).set('cookie', admin).expect(404);
    await http().post(`${base}/${hessa.id}`).set('cookie', admin).send({ action: 'remove', reason: 'سجل اختباري' }).expect(409, { error: 'has_children' });

    const account = (await ctx.pool.query("insert into account default values returning id")).rows[0].id as string;
    await ctx.pool.query('update person set account_id = $1 where id = $2', [account, hessa.id]);
    await http().post(`${base}/${hessa.id}`).set('cookie', admin).send({ action: 'reset_account', reason: 'إعادة تسجيل تجريبية', accountId: account }).expect(200, { state: 'account_reset' });
    expect((await ctx.pool.query('select account_id from person where id = $1', [hessa.id])).rows[0].account_id).toBeNull();

    await http().post(`${base}/${reem.id}`).set('cookie', admin).send({ action: 'remove', reason: 'سجل اختباري مكرر' }).expect(200, { state: 'removed' });
    expect((await http().get(base).query({ q: 'ريم' }).set('cookie', admin)).body).toEqual([]);
    await http().get(`${base}/${reem.id}`).set('cookie', admin).expect(404);
  });

  it('revokes an old account while keeping the same person, with a fresh invitation and reusable sign-in', async () => {
    const admin = await verified(ctx, 'fahd');
    await makeAdmin(admin, 'fahd', 'admin@example.test');
    const old = await verified(ctx, 'noura');
    const oldAccount = await accOf('noura');
    const previous = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, P().noura!, 'نورة');
    const password = { email: 'reset@example.test', password: 'synthetic password' };
    await http().post('/api/auth/password').set('cookie', old).send(password).expect(200);
    await ctx.pool.query("insert into credential (account_id, kind, provider_subject, verified_at) values ($1, 'google', 'synthetic-subject', now())", [oldAccount]);
    const g = await group(admin);
    const base = `/api/admin/families/${g}/people`;
    const reset = { action: 'reset_account', reason: 'إعادة تسجيل تجريبية', accountId: oldAccount };
    await http().post(`${base}/${P().fahd}`).set('cookie', admin).send({ ...reset, accountId: await accOf('fahd') }).expect(403, { error: 'protected_account' });
    await http().post(`${base}/${P().noura}`).set('cookie', admin).send(reset).expect(200, { state: 'account_reset' });
    expect(await accOf('noura')).toBeNull();
    expect((await ctx.pool.query("select count(*)::int as n from credential where account_id = $1 and revoked_at is null", [oldAccount])).rows[0].n).toBe(0);
    await http().get('/api/auth/me').set('cookie', old).expect(401);
    const fresh = await verified(ctx, 'noura');
    const newAccount = await accOf('noura');
    expect(newAccount).not.toBe(oldAccount);
    expect(await group(fresh)).toBe(g);
    await http().get(`/api/invites/${previous}`).expect(200).expect(r => expect(r.body.state).toBe('declined'));
    await http().post('/api/auth/password').set('cookie', fresh).send(password).expect(200);
    await ctx.pool.query("insert into credential (account_id, kind, provider_subject, verified_at) values ($1, 'google', 'synthetic-subject', now())", [newAccount]);
    await http().post(`${base}/${P().noura}`).set('cookie', admin).send(reset).expect(409, { error: 'account_changed' });
  });

  it('a report goes to the family moderator, who hides the post (reversibly, audited); the admin can restore it', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const khalid = `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [ctx.demo.inviterAccountId, await group(cf)]);
    expect((await http().get('/api/me/roles').set('cookie', khalid)).body).toEqual({ moderator: true, superAdmin: false });
    const post = (await http().post('/api/posts').set('cookie', cf).send({ kind: 'text', body: 'كلام فيه طعن في أحد الأقارب' })).body;
    expect((await http().post('/api/reports').set('cookie', cn).send({ objectType: 'post', objectId: post.id, reason: 'x' })).body).toEqual({ error: 'reason_invalid' });
    await http().post('/api/reports').set('cookie', cn).send({ objectType: 'post', objectId: post.id, reason: 'فيه طعن في أحد الأقارب' });
    expect((await http().get('/api/moderation').set('cookie', cn)).body).toEqual({ error: 'not_moderator' });
    const q = (await http().get('/api/moderation').set('cookie', khalid)).body;
    expect(q.reports).toEqual([expect.objectContaining({ objectType: 'post', reason: 'فيه طعن في أحد الأقارب', excerpt: 'كلام فيه طعن في أحد الأقارب', objectState: 'published' })]);
    expect(q.counts).toEqual({ open: 1, objections: 0, handled: 0, escalated: 0 }); // #88: the numbers match the lists
    expect((await http().post(`/api/moderation/reports/${q.reports[0].id}`).set('cookie', khalid).send({ action: 'hide' })).body).toEqual({ state: 'hidden' });
    const h = (await http().get('/api/moderation?view=handled').set('cookie', khalid)).body;
    expect(h.counts).toEqual({ open: 0, objections: 0, handled: 1, escalated: 0 });
    expect(h.reports).toHaveLength(h.counts.handled);
    expect(h.reports[0]).toMatchObject({ state: 'hidden', objectType: 'post' });
    // A second report, passed to the super admin, appears under «محالة».
    const post2 = (await http().post('/api/posts').set('cookie', cf).send({ kind: 'text', body: 'نص آخر للاختبار' })).body;
    await http().post('/api/reports').set('cookie', cn).send({ objectType: 'post', objectId: post2.id, reason: 'سبب آخر للبلاغ' });
    const q2 = (await http().get('/api/moderation').set('cookie', khalid)).body;
    await http().post(`/api/moderation/reports/${q2.reports[0].id}`).set('cookie', khalid).send({ action: 'escalate' });
    const e = (await http().get('/api/moderation?view=escalated').set('cookie', khalid)).body;
    expect(e.counts).toMatchObject({ open: 0, escalated: 1 });
    expect(e.reports.map((r: { state: string }) => r.state)).toEqual(['escalated']);
    expect((await http().get('/api/feed').set('cookie', cn)).body.map((x: { id: string }) => x.id)).not.toContain(post.id);
    expect((await ctx.pool.query('select state from post where id = $1', [post.id])).rows[0].state).toBe('hidden'); // hidden, not deleted
    await makeAdmin(cf, 'fahd', 'fahd@example.test');
    const ar = (await http().get('/api/admin/reports').set('cookie', cf)).body;
    const hiddenOne = ar.find((r: { state: string }) => r.state === 'hidden');
    expect(hiddenOne).toBeTruthy();
    expect((await http().post(`/api/admin/reports/${hiddenOne.id}`).set('cookie', cf).send({ action: 'restore' })).body.state).toBe('dismissed');
    expect((await http().get('/api/feed').set('cookie', cn)).body).toHaveLength(2);
    expect((await ctx.pool.query(`select action from audit_log where action like '%report%' order by id`)).rows.map(r => r.action)).toEqual(['moderator.report_hide', 'moderator.report_escalate', 'admin.report_restore']);
  });

  it('objected memories reach the moderator, who restores or hides them; handover keeps exactly one moderator', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const khalid = `qurba_session=${await ctx.app.get(SessionsService).create(ctx.demo.inviterAccountId, 't')}`;
    const g = await group(cf);
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [ctx.demo.inviterAccountId, g]);
    const m = (await http().post(`/api/persons/${P().saad}/memories`).set('cookie', cf).send({ body: 'كان كريمًا' })).body;
    await http().post(`/api/memories/${m.id}/objection`).set('cookie', cn).send({ reason: 'ليس صحيحًا' });
    const q = (await http().get('/api/moderation').set('cookie', khalid)).body;
    expect(q.objections).toEqual([{ id: m.id, excerpt: 'كان كريمًا', reasons: ['ليس صحيحًا'] }]);
    expect((await http().post(`/api/moderation/memories/${m.id}`).set('cookie', khalid).send({ decision: 'restore' })).body).toEqual({ state: 'published' });
    expect((await http().post('/api/moderation/handover').set('cookie', khalid).send({ personId: P().fahd })).body).toEqual({ ok: true });
    expect((await ctx.pool.query(`select count(*)::int as n from role_assignment where role = 'family_moderator' and ends is null`)).rows[0].n).toBe(1);
    expect((await http().get('/api/me/roles').set('cookie', cf)).body.moderator).toBe(true);
    expect((await http().get('/api/moderation').set('cookie', khalid)).body).toEqual({ error: 'not_moderator' });
  });

  it('the creator of a new family is its first moderator (D-085)', async () => {
    const r = await http().post('/api/join/start').send({ family: 'التجربة', noTribe: true, gender: 'm', name: { given: 'زيد', father: 'عمرو' } });
    const c = String(r.headers['set-cookie']).split(';')[0]!;
    expect((await http().get('/api/me/roles').set('cookie', c)).body.moderator).toBe(true);
  });

  it('admin: suspend ends sessions and blocks sign-in; set a moderator; paused claims decided', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await makeAdmin(cf, 'fahd', 'fahd@example.test');
    expect((await http().post('/api/admin/suspend').set('cookie', cf).send({ personId: P().noura, reason: 'إساءة متكررة' })).body).toEqual({ status: 'suspended' });
    expect((await http().get('/api/auth/me').set('cookie', cn)).status).toBe(401);
    await http().post('/api/admin/suspend').set('cookie', cf).send({ personId: P().noura, suspend: false });
    const fams = (await http().get('/api/admin/families').set('cookie', cf)).body;
    expect(fams).toEqual([expect.objectContaining({ name: 'الاصطناعي', moderator: null })]);
    await http().post('/api/admin/moderators').set('cookie', cf).send({ groupId: fams[0].id, personId: P().noura });
    expect((await http().get('/api/admin/families').set('cookie', cf)).body[0].moderator).toBe('نورة');
    // A case opened before family questions replaced inbox verification.
    const account = (await ctx.pool.query('insert into account default values returning id')).rows[0].id;
    const legacy = (await ctx.pool.query(
      `insert into verification_case (subject_account_id, method, target_person_id, state, claimed_name, expires_at)
       values ($1, 'public_match', $2, 'open', $3, now() + interval '1 day') returning id`,
      [account, P().salman, JSON.stringify({ given: 'سلمان', father: 'خالد' })])).rows[0].id;
    await ctx.pool.query('insert into verification_ask (case_id, account_id) select $1, account_id from person where id = $2', [legacy, P().fahd]);
    const { SessionsService } = await import('../src/identity/sessions.service');
    const visitor = `qurba_session=${await ctx.app.get(SessionsService).create(account, 'test')}`;
    await http().post(`/api/claims/${legacy}/vote`).set('cookie', cf).send({ answer: 'not_him' });
    const paused = (await http().get('/api/admin/claims').set('cookie', cf)).body;
    expect(paused).toEqual([expect.objectContaining({ claimed: 'سلمان بن خالد', target: 'سلمان', reason: 'not_him' })]);
    expect((await http().post(`/api/admin/claims/${paused[0].id}`).set('cookie', cf).send({ decision: 'verify' })).body).toEqual({ state: 'verified' });
    expect((await http().get('/api/tree/focus/me').set('cookie', visitor)).body.person.name).toBe('سلمان');
  });

  it('feedback and data requests reach the admin and get an answer in the inbox', async () => {
    const cn = await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    await makeAdmin(cf, 'fahd', 'fahd@example.test');
    expect((await http().post('/api/feedback').set('cookie', cn).send({ kind: 'data_request', text: 'أطلب نسخة من بياناتي' })).status).toBe(200);
    const list = (await http().get('/api/admin/feedback').set('cookie', cf)).body;
    expect(list).toEqual([expect.objectContaining({ kind: 'data_request', from: 'نورة', state: 'open' })]);
    await http().post(`/api/admin/feedback/${list[0].id}`).set('cookie', cf).send({ answer: 'أرسلنا لك نسخة عبر البريد المؤكد.' });
    expect((await http().get('/api/feedback/mine').set('cookie', cn)).body[0]).toMatchObject({ state: 'answered', answer: 'أرسلنا لك نسخة عبر البريد المؤكد.' });
    expect((await http().get('/api/inbox').set('cookie', cn)).body.items.map((i: { kind: string }) => i.kind)).toContain('feedback_answered');
  });

  it('a hidden donor is opened only by a second super admin, on a stated legal reason, audited', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    await makeAdmin(cf, 'fahd', 'fahd@example.test');
    await makeAdmin(cn, 'noura', 'noura@example.test');
    const f = await http().post('/api/admin/funds').set('cookie', cf).send({ groupId: await group(cf), legalName: 'صندوق عبدالله بن إبراهيم الاصطناعي', licenceNo: 'NCNP-TEST-9', treasurerPersonId: P().noura, accounts: [{ purpose: 'sadaqa', bank: 'بنك تجريبي', iban: 'SA0000000000000000000001' }] });
    await http().post(`/api/admin/funds/${f.body.id}/enable`).set('cookie', cf).send({});
    const req = (await http().post('/api/ihsan/requests').set('cookie', cn).send({ category: 'bills', amount: 1000, text: 'فاتورة كهرباء متأخرة جدًا', consent: true })).body;
    await http().post(`/api/fund/requests/${req.id}/state`).set('cookie', cn).send({ state: 'approved' });
    const caseId = (await http().post(`/api/fund/requests/${req.id}/case`).set('cookie', cn).send({ publicTitle: 'سداد فواتير', target: 1000 })).body.id;
    const code = (await http().post(`/api/ihsan/cases/${caseId}/contribute`).set('cookie', cf).send({ amount: 100, transferReference: 'TX-9', purpose: 'sadaqa', visibility: 'hidden' })).body.code;
    expect((await http().post('/api/admin/disclosures').set('cookie', cn).send({ code, reason: 'قصير' })).body).toEqual({ error: 'reason_invalid' });
    const d = (await http().post('/api/admin/disclosures').set('cookie', cn).send({ code, reason: 'طلب رسمي من جهة مختصة رقم تجريبي' })).body;
    expect((await http().post(`/api/admin/disclosures/${d.id}/approve`).set('cookie', cn)).body).toEqual({ error: 'second_person_required' });
    expect((await http().post(`/api/admin/disclosures/${d.id}/approve`).set('cookie', cf)).body).toMatchObject({ donor: 'فهد' });
    expect((await ctx.pool.query(`select action from audit_log where action like 'admin.disclosure%' order by id`)).rows.map(r => r.action)).toEqual(['admin.disclosure_request', 'admin.disclosure_opened']);
  });
});

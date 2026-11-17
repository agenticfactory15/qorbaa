import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-092: a person who has not saved his sign-in (email and password, or Google) counts as not joined for invitations: any
// relative may invite him again, and the invitation reopens the SAME account. Once saved, nobody can invite him and he
// recovers through his email only. Relatives' recovery links are gone. «هذا الحساب ليس له» goes to the super admin.
// Also the sessions list with «إنهاء» (FR-004).
describe.skipIf(!testUrl)('joining for good, re-invitation and account reports (D-092)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const accOf = async (k: string) => (await ctx.pool.query('select account_id from person where id = $1', [P()[k]])).rows[0].account_id as string | null;
  const invitable = async (c: string) => (await http().get('/api/persons/invitable').set('cookie', c)).body.map((x: { personId: string }) => x.personId) as string[];
  const savePassword = (c: string, email: string, password = 'long password') => http().post('/api/auth/password').set('cookie', c).send({ email, password });

  it('not saved: a relative invites her again; the invitation reopens the same account and ends the old device', async () => {
    const old = await verified(ctx, 'noura');
    const acc = await accOf('noura');
    const cf = await verified(ctx, 'fahd');
    expect(await invitable(cf)).toContain(P().noura); // offered again: she never saved her sign-in
    expect(await invitable(cf)).not.toContain(P().fahd); // never himself
    expect((await http().post(`/api/persons/${P().fahd}/invite`).set('cookie', cf)).body).toEqual({ error: 'not_for_self' });
    const node = (await http().get(`/api/tree/focus/${P().fahd}`).set('cookie', cf)).body;
    expect(JSON.stringify(node)).toContain('"saved":false');
    const inv = await http().post(`/api/persons/${P().noura}/invite`).set('cookie', cf);
    const token = inv.body.link.split('/').pop();
    expect((await http().get(`/api/invites/${token}`)).body).toMatchObject({ kind: 'personal', state: 'open', givenName: 'نورة' });
    expect((await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'سعد' })).body).toMatchObject({ verified: false, attemptsLeft: 2 });
    const ok = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'عبدالله' });
    expect(ok.body.verified).toBe(true);
    const fresh = String(ok.headers['set-cookie']).split(';')[0]!;
    expect((await http().get('/api/auth/me').set('cookie', fresh)).status).toBe(200);
    expect((await http().get('/api/auth/me').set('cookie', old)).status).toBe(401); // the old device is signed out
    expect(await accOf('noura')).toBe(acc); // the same account: her posts and notes stay
    expect((await http().get(`/api/invites/${token}`)).body).toMatchObject({ state: 'open', returning: true }); // still hers until she saves a sign-in
    expect((await http().get('/api/inbox').set('cookie', fresh)).body.items.map((i: { text: string }) => i.text))
      .toContain('دخلت إلى حسابك على هذا الجهاز بدعوة أرسلها أخوك فهد. احفظ دخولك بالبريد أو Google ليبقى حسابك لك وحدك، وتدخل من أي جهاز دون دعوة.');
  });

  it('owner’s review: her own link brings her back while she has not saved a sign-in, then closes for good', async () => {
    const cf = await verified(ctx, 'fahd');
    const link = (await http().post(`/api/persons/${P().noura}/invite`).set('cookie', cf)).body.link.split('/').pop();
    const first = await http().post(`/api/invites/${link}/verify`).send({ fatherName: 'عبدالله' });
    expect(first.body.verified).toBe(true);
    const acc = await accOf('noura');
    // She stopped before saving a sign-in and opens the same link again (another browser, for example).
    expect((await http().get(`/api/invites/${link}`)).body).toMatchObject({ state: 'open', returning: true });
    const again = await http().post(`/api/invites/${link}/verify`).send({ fatherName: 'عبدالله' });
    expect(again.body.verified).toBe(true);
    expect(await accOf('noura')).toBe(acc);
    const cn = String(again.headers['set-cookie']).split(';')[0]!;
    await savePassword(cn, 'noura@example.test');
    expect((await http().get(`/api/invites/${link}`)).body.state).toBe('used');
  });

  it('saved: nobody can invite her, open invitations close, and relatives’ recovery links no longer exist', async () => {
    const cn = await verified(ctx, 'noura');
    const cf = await verified(ctx, 'fahd');
    const early = (await http().post(`/api/persons/${P().noura}/invite`).set('cookie', cf)).body.link.split('/').pop();
    expect((await savePassword(cn, 'noura@example.test')).status).toBe(200);
    expect(await invitable(cf)).not.toContain(P().noura);
    expect((await http().post(`/api/persons/${P().noura}/invite`).set('cookie', cf)).body).toMatchObject({ error: 'already_joined' });
    expect((await http().get(`/api/invites/${early}`)).body.state).toBe('used');
    expect((await http().post(`/api/invites/${early}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(false);
    expect((await http().post(`/api/persons/${P().noura}/recovery`).set('cookie', cf)).status).toBe(404);
    // An old recovery link from before D-092 opens nothing, even for someone who has not saved his sign-in (فهد).
    const rec = (await ctx.pool.query('select id from person_record where person_id = $1 limit 1', [P().fahd])).rows[0].id;
    const { hashToken } = await import('../src/invites/tokens');
    await ctx.pool.query(`insert into invite (kind, person_record_id, inviter_account_id, invitee_display_name, token_hash, expires_at) values ('recovery', $1, $2, 'فهد', $3, now() + interval '1 day')`,
      [rec, await accOf('noura'), hashToken('A'.repeat(43))]);
    expect((await http().get(`/api/invites/${'A'.repeat(43)}`)).body.state).toBe('expired');
    expect((await http().post(`/api/invites/${'A'.repeat(43)}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(false);
  });

  it('changing a saved password needs the current one', async () => {
    const c = await verified(ctx, 'noura');
    await savePassword(c, 'noura@example.test', 'old long one');
    expect((await http().post('/api/auth/password/change').set('cookie', c).send({ password: 'a new long one' })).body).toEqual({ error: 'wrong_current_password' });
    expect((await http().post('/api/auth/password/change').set('cookie', c).send({ password: 'short', current: 'old long one' })).body).toEqual({ error: 'password_short' });
    expect((await http().post('/api/auth/password/change').set('cookie', c).send({ password: 'a new long one', current: 'old long one' })).body).toEqual({ ok: true });
    expect((await http().post('/api/auth/login').send({ email: 'noura@example.test', password: 'a new long one' })).status).toBe(200);
  });

  it('«هذا الحساب ليس له»: straight to the super admin, who detaches it; then the real person can be invited', async () => {
    const cn = await verified(ctx, 'noura'); // say someone else opened نورة's invitation and saved it with his own email
    await savePassword(cn, 'impostor@example.test');
    const acc = await accOf('noura');
    const cf = await verified(ctx, 'fahd');
    expect((await http().post('/api/reports').set('cookie', cf).send({ objectType: 'account', objectId: P().fahd, reason: 'ليس حسابي' })).body).toEqual({ error: 'object_invalid' });
    expect((await http().post('/api/reports').set('cookie', cf).send({ objectType: 'account', objectId: P().noura, reason: 'أختي لم تسجّل بعد' })).body).toEqual({ ok: true });
    // The family moderator never sees it (only the super admin can act on it).
    expect((await ctx.pool.query(`select state from content_report where object_type = 'account'`)).rows[0].state).toBe('escalated');
    const ca = await verified(ctx, 'salman', 'خالد');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf('salman')]);
    await savePassword(ca, 'admin@example.test', 'admin password');
    await http().post('/api/admin/step-up').set('cookie', ca).send({ password: 'admin password' });
    const list = (await http().get('/api/admin/reports').set('cookie', ca)).body;
    expect(list).toMatchObject([{ objectType: 'account', objectId: P().noura, excerpt: 'حساب: نورة', objectState: 'registered' }]);
    expect((await http().post(`/api/admin/reports/${list[0].id}`).set('cookie', ca).send({ action: 'hide' })).body).toEqual({ error: 'action_invalid' });
    expect((await http().post(`/api/admin/reports/${list[0].id}`).set('cookie', ca).send({ action: 'detach' })).body).toEqual({ state: 'hidden' });
    expect(await accOf('noura')).toBeNull();
    expect((await ctx.pool.query('select status from account where id = $1', [acc])).rows[0].status).toBe('suspended');
    expect((await http().get('/api/auth/me').set('cookie', cn)).status).toBe(401);
    expect((await http().post('/api/auth/login').send({ email: 'impostor@example.test', password: 'long password' })).status).toBe(401);
    expect(await invitable(cf)).toContain(P().noura); // the real نورة can now be invited
    expect((await ctx.pool.query(`select action from audit_log where action = 'admin.account_detach'`)).rowCount).toBe(1);
  });

  it('sessions are listed and can be ended, only his own', async () => {
    const a = await verified(ctx, 'fahd');
    await savePassword(a, 'fahd@example.test');
    const login = await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'long password' });
    const b = String(login.headers['set-cookie']).match(/qurba_session=[^;]+/)![0];
    const list = (await http().get('/api/auth/sessions').set('cookie', a)).body;
    expect(list).toHaveLength(2);
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    const other = list.find((s: { current: boolean }) => !s.current).id;
    const cn = await verified(ctx, 'noura');
    expect((await http().delete(`/api/auth/sessions/${other}`).set('cookie', cn)).status).toBe(404);
    expect((await http().delete(`/api/auth/sessions/${other}`).set('cookie', a)).status).toBe(200);
    expect((await http().get('/api/auth/me').set('cookie', b)).status).toBe(401);
    expect((await http().get('/api/auth/me').set('cookie', a)).status).toBe(200);
  });
});

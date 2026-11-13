import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Recovery link from a verified relative (D-080) and the sessions list with «إنهاء» (FR-004).
describe.skipIf(!testUrl)('recovery and sessions', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('a relative issues a recovery link; the father check reopens the SAME account and ends the lost sessions', async () => {
    const lost = await verified(ctx, 'noura');
    const acc = (await ctx.pool.query('select account_id from person where id = $1', [P().noura])).rows[0].account_id;
    const cf = await verified(ctx, 'fahd');
    expect((await http().post(`/api/persons/${P().abdullah}/recovery`).set('cookie', cf)).body).toEqual({ error: 'not_registered' });
    expect((await http().post(`/api/persons/${P().fahd}/recovery`).set('cookie', cf)).body).toEqual({ error: 'not_for_self' });
    const r = await http().post(`/api/persons/${P().noura}/recovery`).set('cookie', cf);
    expect(r.body.text).toContain('لاستعادة دخولك');
    const token = r.body.link.split('/').pop();
    expect((await http().get(`/api/invites/${token}`)).body).toMatchObject({ kind: 'recovery', state: 'open', givenName: 'نورة' });
    const wrong = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'سعد' });
    expect(wrong.body).toMatchObject({ verified: false, attemptsLeft: 2 });
    const ok = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'عبدالله' });
    expect(ok.body.verified).toBe(true);
    const fresh = String(ok.headers['set-cookie']).split(';')[0]!;
    expect((await http().get('/api/auth/me').set('cookie', fresh)).status).toBe(200);
    expect((await http().get('/api/auth/me').set('cookie', lost)).status).toBe(401); // the lost device is signed out
    expect((await ctx.pool.query('select count(*)::int as n from account')).rows[0].n).toBe(3); // no new account
    expect((await ctx.pool.query('select account_id from person where id = $1', [P().noura])).rows[0].account_id).toBe(acc);
    expect((await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'عبدالله' })).body.state).toBe('used');
    // he set a password before losing his phone: he chooses a new one now
    await ctx.pool.query(`insert into credential (account_id, kind, email, password_hash) values ($1, 'password', 'noura@example.test', 'x')`, [acc]);
    const { hash } = await import('@node-rs/argon2');
    await ctx.pool.query(`update credential set password_hash = $2 where account_id = $1`, [acc, await hash('old long one')]);
    expect((await http().post('/api/auth/password/change').set('cookie', fresh).send({ password: 'short', current: 'old long one' })).body).toEqual({ error: 'password_short' });
    expect((await http().post('/api/auth/password/change').set('cookie', fresh).send({ password: 'a new long one', current: 'old long one' })).body).toEqual({ ok: true });
    expect((await http().post('/api/auth/login').send({ email: 'noura@example.test', password: 'a new long one' })).status).toBe(200);
    // security review #1: a recovery session alone cannot replace the password
    expect((await http().post('/api/auth/password/change').set('cookie', fresh).send({ password: 'a new long one' })).body).toEqual({ error: 'wrong_current_password' });
    // she was told in her inbox who issued the link
    expect((await http().get('/api/inbox').set('cookie', fresh)).body.items.map((i: { text: string }) => i.text)).toContain('فُتح حسابك برابط استعادة أرسله فهد. إن لم تكن أنت فأنهِ الأجهزة الغريبة من حسابك وأبلغنا.');
  });

  it('a personal invitation never opens an existing account', async () => {
    await verified(ctx, 'noura');
    const t = await ctx.app.get((await import('../src/invites/invites.service')).InvitesService).createPersonal(ctx.demo.inviterAccountId, P().noura!, 'نورة');
    expect((await http().get(`/api/invites/${t}`)).body).toMatchObject({ kind: 'personal', state: 'used' });
  });

  it('sessions are listed and can be ended, only his own', async () => {
    const a = await verified(ctx, 'fahd');
    await http().post('/api/auth/password').set('cookie', a).send({ email: 'fahd@example.test', password: 'long password' });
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

  it('only a close relative may issue a recovery link (security review #1, interim)', async () => {
    await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد'); // degree 5 from فهد
    expect((await http().post(`/api/persons/${P().fahd}/recovery`).set('cookie', cs)).body).toEqual({ error: 'close_relatives_only' });
  });
});

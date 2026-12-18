import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { createPool, migrate, PG } from '../src/db/db';
import { seedDemo, type Demo } from '../src/dev/seed-demo';
import { InvitesService } from '../src/invites/invites.service';
import { MAIL_SENDER, type MailKind, type MailSender } from '../src/identity/mail';
import { GOOGLE_HTTP, type HttpPost } from '../src/identity/google.service';

// Sign-in after family verification (D-080, D-084, D-088, ADR-0021). Real PostgreSQL, synthetic data only (D-057).
// Mail: a capturing sender stands in for the provider (the real SMTP sender is tested in mail.test.ts). Google: a stand-in token endpoint;
// the real Google service is NOT exercised here (it needs the owner's OAuth client).
const url = process.env.TEST_DATABASE_URL;
if (!url) console.warn('TEST_DATABASE_URL not set: sign-in tests are SKIPPED (CI always sets it).');

class CapturingMail implements MailSender {
  enabled = true;
  sent: { to: string; kind: MailKind; link: string }[] = [];
  hold: Promise<void> | null = null; // a slow provider: send waits on this after recording the message
  async send(to: string, kind: MailKind, link: string) { if (!this.enabled) return false; this.sent.push({ to, kind, link }); if (this.hold) await this.hold; return true; }
  last(kind: MailKind) { return [...this.sent].reverse().find(m => m.kind === kind)!.link.split('/').pop()!; }
}

const jwt = (payload: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

describe.skipIf(!url)('sign-in after verification (D-084, D-088)', () => {
  let pool: Pool, app: INestApplication, demo: Demo, invites: InvitesService;
  const mail = new CapturingMail();
  let google: { sub: string; status: number; nonce?: string; nonceOverride?: string; aud?: string; lastForm?: Record<string, string> };
  const fakeGoogle: HttpPost = async (_url, form) => {
    google.lastForm = form;
    const nonce = google.nonceOverride ?? google.nonce; // Google echoes the nonce sent in the authorization request
    return { status: google.status, json: { id_token: jwt({ iss: 'https://accounts.google.com', aud: google.aud ?? 'test-client', sub: google.sub, nonce, exp: Date.now() / 1000 + 300 }) } };
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    if (!new URL(url!).pathname.endsWith('_test')) throw new Error('refusing to wipe a database whose name does not end in _test');
    process.env.GOOGLE_CLIENT_ID = 'test-client';
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    process.env.APP_ORIGIN = 'https://qurba.test';
    pool = createPool(url);
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PG).useValue(pool)
      .overrideProvider(MAIL_SENDER).useValue(mail)
      .overrideProvider(GOOGLE_HTTP).useValue(fakeGoogle)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['healthz'] });
    await app.init();
    invites = app.get(InvitesService);
  });
  afterAll(async () => {
    await app?.close();
    delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; delete process.env.APP_ORIGIN;
  });
  beforeEach(async () => {
    await pool.query('drop schema public cascade; create schema public;');
    await migrate(pool);
    demo = await seedDemo(pool);
    mail.sent = []; mail.enabled = true; mail.hold = null;
    google = { sub: 'google-sub-fahd', status: 200 };
  });

  /** Fahd passes the father's-name check and gets his first session (as built in PR #16). */
  async function verifiedFahd(): Promise<string> {
    const t = await invites.createPersonal(demo.inviterAccountId, demo.persons.fahd!, 'فهد');
    const r = await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' });
    return String(r.headers['set-cookie']).split(';')[0]!;
  }
  const cookieOf = (r: request.Response) => String(r.headers['set-cookie'] ?? '').match(/qurba_session=[^;]+/)?.[0];

  it('reports which methods work on this server', async () => {
    expect((await http().get('/api/auth/methods')).body).toEqual({ google: true, password: true, mail: true });
    expect((await http().get('/api/auth/methods?client=android')).body.googleAndroid).toBe(true);
  });

  it('links and signs in on Android through a one-time browser handoff tied to the app proof', async () => {
    const memberCookie = await verifiedFahd();
    const proof = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(proof).digest('base64url');

    async function openInBrowser(mode: 'link' | 'signin', cookie?: string) {
      const begin = http().post('/api/auth/google/android/start');
      if (cookie) begin.set('Cookie', cookie);
      const { body: { state } } = await begin.send({ mode, challenge }).expect(200);
      const redirect = await http().get('/api/auth/google/android/open').query({ state }).expect(302);
      google.nonce = new URL(redirect.headers.location!).searchParams.get('nonce')!;
      const browserCookie = String(redirect.headers['set-cookie']).split(';')[0]!;
      const callback = await http().get('/api/auth/google/callback').set('Cookie', browserCookie).query({ state, code: 'mock-code' }).expect(200);
      expect(callback.headers['cache-control']).toBe('no-store');
      expect(cookieOf(callback)).toBeUndefined();
      expect(callback.text).toContain('#Intent;scheme=qorbaa-preview;package=com.qorbaa.members.preview;end');
      return callback.text.match(/ticket=([A-Za-z0-9_-]{43})/)![1]!;
    }

    await http().post('/api/auth/google/android/start').send({ mode: 'link', challenge }).expect(401);
    const linkTicket = await openInBrowser('link', memberCookie);
    expect((await http().get('/api/auth/me').set('Cookie', memberCookie)).body.google).toBe(false);
    await http().post('/api/auth/google/android/redeem').send({ ticket: linkTicket, proof }).expect(400);
    await http().post('/api/auth/google/android/redeem').set('Cookie', memberCookie).send({ ticket: linkTicket, proof }).expect(200, { mode: 'link' });
    expect((await http().get('/api/auth/me').set('Cookie', memberCookie)).body.google).toBe(true);

    const signInTicket = await openInBrowser('signin');
    await http().post('/api/auth/google/android/redeem').send({ ticket: signInTicket, proof: randomBytes(32).toString('base64url') }).expect(400);
    const signIn = await http().post('/api/auth/google/android/redeem').send({ ticket: signInTicket, proof }).expect(200, { mode: 'signin' });
    const appCookie = cookieOf(signIn);
    expect(appCookie).toBeTruthy();
    expect((await http().get('/api/auth/me').set('Cookie', appCookie!)).body).toMatchObject({ signedIn: true, google: true });
    await http().post('/api/auth/google/android/redeem').send({ ticket: signInTicket, proof }).expect(400);
  });

  it('me needs a session', async () => {
    expect((await http().get('/api/auth/me')).status).toBe(401);
    const c = await verifiedFahd();
    expect((await http().get('/api/auth/me').set('cookie', c)).body).toEqual({ signedIn: true, password: null, google: false, analytics: expect.stringMatching(/^[0-9a-f]{32}$/) });
  });

  it('adding email and password needs a verified session (sign-in never replaces the family check)', async () => {
    const r = await http().post('/api/auth/password').send({ email: 'fahd@example.test', password: 'long enough pw' });
    expect(r.status).toBe(401);
    expect((await pool.query('select count(*)::int as n from credential')).rows[0].n).toBe(0);
  });

  it('email and password: add → Argon2id hash → verify link → sign in on a new device', async () => {
    const c = await verifiedFahd();
    const add = await http().post('/api/auth/password').set('cookie', c).send({ email: ' Fahd@Example.TEST ', password: 'كلمة سر طويلة' });
    expect(add.status).toBe(200);
    expect(add.body).toEqual({ email: 'fahd@example.test', emailSent: true });
    const row = (await pool.query(`select email, password_hash, email_verified_at from credential where kind = 'password'`)).rows[0];
    expect(row.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(row.password_hash).not.toContain('كلمة');
    expect(row.email_verified_at).toBeNull();
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.link).toMatch(/^https:\/\/qurba\.test\/verify-email\/[A-Za-z0-9_-]{43}$/);
    expect((await http().get('/api/auth/me').set('cookie', c)).body.password).toEqual({ email: 'fahd@example.test', emailVerified: false });

    const token = mail.last('verify');
    expect((await http().post('/api/auth/email/verify').send({ token })).status).toBe(200);
    expect((await http().post('/api/auth/email/verify').send({ token })).status).toBe(404); // single use
    expect((await http().get('/api/auth/me').set('cookie', c)).body.password.emailVerified).toBe(true);

    const login = await http().post('/api/auth/login').send({ email: 'FAHD@example.test', password: 'كلمة سر طويلة' });
    expect(login.status).toBe(200);
    const c2 = cookieOf(login)!;
    expect(c2).toMatch(/^qurba_session=[A-Za-z0-9_-]{43}$/);
    expect(String(login.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect((await http().get('/api/auth/me').set('cookie', c2)).status).toBe(200);
  });

  it('rejects bad input and a second password or a taken email', async () => {
    const c = await verifiedFahd();
    expect((await http().post('/api/auth/password').set('cookie', c).send({ email: 'not-an-email', password: '12345678' })).body).toEqual({ error: 'email_invalid' });
    expect((await http().post('/api/auth/password').set('cookie', c).send({ email: 'a@b.test', password: '1234567' })).body).toEqual({ error: 'password_short' });
    expect((await http().post('/api/auth/password').set('cookie', c).send({ email: 'a@b.test', password: 'x'.repeat(129) })).body).toEqual({ error: 'password_long' });
    expect((await http().post('/api/auth/password').set('cookie', c).send({ email: 'a@b.test', password: '12345678' })).status).toBe(200);
    expect((await http().post('/api/auth/password').set('cookie', c).send({ email: 'z@b.test', password: '12345678' })).body).toEqual({ error: 'already_set' });
    // Noura, another verified relative, cannot take the same address
    const t = await invites.createPersonal(demo.inviterAccountId, demo.persons.noura!, 'نورة');
    const cn = String((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })).headers['set-cookie']).split(';')[0]!;
    const taken = await http().post('/api/auth/password').set('cookie', cn).send({ email: 'A@B.test', password: '12345678' });
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual({ error: 'email_taken' });
  });

  it('a wrong password and an unknown address get the same answer; five failures lock the address for a while', async () => {
    const c = await verifiedFahd();
    await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'right password' });
    const unknown = await http().post('/api/auth/login').send({ email: 'nobody@example.test', password: 'right password' });
    const wrong = await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'wrong password' });
    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    for (let i = 0; i < 4; i++) await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'wrong password' });
    const locked = await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'right password' });
    expect(locked.status).toBe(429);
    expect(locked.body).toEqual({ error: 'too_many' });
    expect((await pool.query(`select count(*)::int as n from rate_event where key_hash like '%@%'`)).rows[0].n).toBe(0); // keys are hashed
  });

  it('forgot password: same answer for everyone, a link only to a verified address, one hour, single use, ends other sessions', async () => {
    const c = await verifiedFahd();
    await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'old password' });
    mail.sent = [];
    // not verified yet: no reset mail (a mistyped address must not receive one)
    expect((await http().post('/api/auth/password/forgot').send({ email: 'fahd@example.test' })).body).toEqual({ ok: true, mail: true });
    expect((await http().post('/api/auth/password/forgot').send({ email: 'nobody@example.test' })).body).toEqual({ ok: true, mail: true });
    expect(mail.sent).toHaveLength(0);

    await http().post('/api/auth/email/resend').set('cookie', c);
    await http().post('/api/auth/email/verify').send({ token: mail.last('verify') });
    await http().post('/api/auth/password/forgot').send({ email: 'fahd@example.test' });
    expect(mail.sent.filter(m => m.kind === 'reset')).toHaveLength(1);
    const reset = mail.last('reset');
    const exp = (await pool.query(`select extract(epoch from expires_at - created_at)::int as s from email_token where purpose = 'reset'`)).rows[0].s;
    expect(exp).toBe(3600);

    expect((await http().post('/api/auth/password/reset').send({ token: reset, password: 'short' })).body).toEqual({ error: 'password_short' });
    const done = await http().post('/api/auth/password/reset').send({ token: reset, password: 'new password' });
    expect(done.status).toBe(200);
    const c3 = cookieOf(done)!;
    expect((await http().get('/api/auth/me').set('cookie', c)).status).toBe(401); // the old session ended
    expect((await http().get('/api/auth/me').set('cookie', c3)).status).toBe(200);
    expect((await http().post('/api/auth/password/reset').send({ token: reset, password: 'another one' })).status).toBe(404);
    expect((await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'old password' })).status).toBe(401);
    expect((await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'new password' })).status).toBe(200);
  });

  it('an expired reset link does not work', async () => {
    const c = await verifiedFahd();
    await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'old password' });
    await http().post('/api/auth/email/verify').send({ token: mail.last('verify') });
    await http().post('/api/auth/password/forgot').send({ email: 'fahd@example.test' });
    await pool.query(`update email_token set expires_at = now() - interval '1 minute' where purpose = 'reset'`);
    expect((await http().post('/api/auth/password/reset').send({ token: mail.last('reset'), password: 'new password' })).status).toBe(404);
  });

  it('forgot password answers without waiting for the provider, so a slow send does not reveal the address (D-301)', async () => {
    const c = await verifiedFahd();
    await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'old password' });
    await http().post('/api/auth/email/verify').send({ token: mail.last('verify') });
    let release!: () => void;
    mail.hold = new Promise<void>(r => { release = r; });
    const r = await http().post('/api/auth/password/forgot').send({ email: 'fahd@example.test' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, mail: true });
    expect(mail.sent.filter(m => m.kind === 'reset')).toHaveLength(1); // handed to the provider, still in flight
    release();
    expect((await http().post('/api/auth/password/reset').send({ token: mail.last('reset'), password: 'new password' })).status).toBe(200);
  });

  it('without a mail provider nothing is sent and the API says so', async () => {
    mail.enabled = false;
    const c = await verifiedFahd();
    expect((await http().get('/api/auth/methods')).body.mail).toBe(false);
    const add = await http().post('/api/auth/password').set('cookie', c).send({ email: 'fahd@example.test', password: 'long password' });
    expect(add.body).toEqual({ email: 'fahd@example.test', emailSent: false });
    expect((await pool.query('select count(*)::int as n from email_token')).rows[0].n).toBe(0);
    // the password still signs him in
    expect((await http().post('/api/auth/login').send({ email: 'fahd@example.test', password: 'long password' })).status).toBe(200);
  });

  it('logout ends this session only', async () => {
    const c = await verifiedFahd();
    expect((await http().post('/api/auth/logout').set('cookie', c)).status).toBe(200);
    expect((await http().get('/api/auth/me').set('cookie', c)).status).toBe(401);
  });

  describe('Google (OpenID Connect + PKCE, stand-in token endpoint)', () => {
    async function run(mode: 'link' | 'signin', cookie?: string, returnTo?: string) {
      const start = http().get(`/api/auth/google/start?mode=${mode}${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ''}`);
      const s = await (cookie ? start.set('cookie', cookie) : start);
      expect(s.status).toBe(302);
      const to = new URL(String(s.headers.location));
      const oauth = ([] as string[]).concat(s.headers['set-cookie'] ?? [])
        .map(c => c.split(';')[0]!).filter(c => /^qurba_oauth(_return)?=./.test(c)).join('; ');
      google.nonce = to.searchParams.get('nonce')!;
      return { to, oauth, state: to.searchParams.get('state')! };
    }

    it('links Google to a verified account, then signs in with it on a new device', async () => {
      const c = await verifiedFahd();
      const { to, oauth, state } = await run('link', c);
      expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(to.searchParams.get('scope')).toBe('openid');
      expect(to.searchParams.get('code_challenge_method')).toBe('S256');
      expect(to.searchParams.get('redirect_uri')).toBe('https://qurba.test/api/auth/google/callback');
      const cb = await http().get(`/api/auth/google/callback?state=${state}&code=abc`).set('cookie', oauth);
      expect(cb.headers.location).toBe('/account?google=linked');
      expect(google.lastForm).toMatchObject({ code: 'abc', grant_type: 'authorization_code', client_id: 'test-client' });
      expect(google.lastForm!.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const cred = (await pool.query(`select provider_subject, email, password_hash from credential where kind = 'google'`)).rows;
      expect(cred).toEqual([{ provider_subject: 'google-sub-fahd', email: null, password_hash: null }]); // only sub is stored
      expect((await http().get('/api/auth/me').set('cookie', c)).body.google).toBe(true);

      const si = await run('signin');
      const back = await http().get(`/api/auth/google/callback?state=${si.state}&code=def`).set('cookie', si.oauth);
      expect(back.headers.location).toBe('/'); // D-305: a sign-in opens the app, not «حسابي»
      expect((await http().get('/api/auth/me').set('cookie', cookieOf(back)!)).status).toBe(200);
    });

    it('a Google sign-in returns to the invitation it started from, and only to an invitation address (D-305)', async () => {
      const c = await verifiedFahd();
      const l = await run('link', c);
      await http().get(`/api/auth/google/callback?state=${l.state}&code=abc`).set('cookie', l.oauth);
      const si = await run('signin', undefined, '/i/synthetic-token');
      expect(si.oauth).toContain('qurba_oauth_return=');
      const back = await http().get(`/api/auth/google/callback?state=${si.state}&code=def`).set('cookie', si.oauth);
      expect(back.headers.location).toBe('/i/synthetic-token');
      for (const other of ['https://evil.test/i/x', '//evil.test/i/x', '/account', '/i/../admin']) {
        const o = await run('signin', undefined, other);
        expect(o.oauth).not.toContain('qurba_oauth_return=');
        expect((await http().get(`/api/auth/google/callback?state=${o.state}&code=def`).set('cookie', o.oauth)).headers.location).toBe('/');
      }
      // a forged return cookie is checked again at the callback
      const f = await run('signin');
      const forged = `${f.oauth}; qurba_oauth_return=${encodeURIComponent('https://evil.test/')}`;
      expect((await http().get(`/api/auth/google/callback?state=${f.state}&code=def`).set('cookie', forged)).headers.location).toBe('/');
    });

    it('linking Google from the founding steps returns to them, and only to that one address (D-308)', async () => {
      const c = await verifiedFahd();
      const cancelled = await run('link', c, '/family-app/start');
      expect(cancelled.oauth).toContain('qurba_oauth_return=');
      expect((await http().get(`/api/auth/google/callback?state=${cancelled.state}&error=access_denied`).set('cookie', cancelled.oauth)).headers.location)
        .toBe('/family-app/start?google=cancelled');
      const l = await run('link', c, '/family-app/start');
      const back = await http().get(`/api/auth/google/callback?state=${l.state}&code=abc`).set('cookie', l.oauth);
      expect(back.headers.location).toBe('/family-app/start?google=linked');
      expect((await http().get('/api/auth/me').set('cookie', c)).body.google).toBe(true);
      // any other address, or the founding address on a sign-in, keeps the earlier landings
      for (const other of ['/account', '/family-app/start/../admin', 'https://evil.test/family-app/start', '/i/synthetic-token']) {
        const o = await run('link', c, other);
        expect(o.oauth).not.toContain('qurba_oauth_return=');
      }
      const si = await run('signin', undefined, '/family-app/start');
      expect(si.oauth).not.toContain('qurba_oauth_return=');
      expect((await http().get(`/api/auth/google/callback?state=${si.state}&code=def`).set('cookie', si.oauth)).headers.location).toBe('/');
    });

    it('an unlinked Google account never creates an account', async () => {
      const { oauth, state } = await run('signin');
      const cb = await http().get(`/api/auth/google/callback?state=${state}&code=abc`).set('cookie', oauth);
      expect(cb.headers.location).toBe('/sign-in?google=not_linked');
      expect(cookieOf(cb)).toBeUndefined();
      const again = await run('signin', undefined, '/f/synthetic');
      const cb2 = await http().get(`/api/auth/google/callback?state=${again.state}&code=abc`).set('cookie', again.oauth);
      expect(cb2.headers.location).toBe('/sign-in?google=not_linked&returnTo=%2Ff%2Fsynthetic');
      expect((await pool.query('select count(*)::int as n from account')).rows[0].n).toBe(1); // only the seeded inviter
    });

    it('refuses a flow from another browser, a reused state, a wrong nonce or audience, and a Google account linked to someone else', async () => {
      const c = await verifiedFahd();
      const a = await run('link', c);
      expect((await http().get(`/api/auth/google/callback?state=${a.state}&code=x`)).headers.location).toBe('/sign-in?google=expired'); // not this browser
      expect((await http().get(`/api/auth/google/callback?state=${a.state}&error=access_denied`).set('cookie', a.oauth)).headers.location).toBe('/account?google=cancelled');
      expect((await http().get(`/api/auth/google/callback?state=${a.state}&code=x`).set('cookie', a.oauth)).headers.location).toBe('/sign-in?google=expired'); // flow consumed
      const b = await run('link', c);
      google.nonceOverride = 'other';
      expect((await http().get(`/api/auth/google/callback?state=${b.state}&code=x`).set('cookie', b.oauth)).headers.location).toBe('/account?google=failed');
      google.nonceOverride = undefined; google.aud = 'someone-else';
      const d = await run('link', c);
      expect((await http().get(`/api/auth/google/callback?state=${d.state}&code=x`).set('cookie', d.oauth)).headers.location).toBe('/account?google=failed');
      google.aud = undefined;
      await pool.query(`update oauth_flow set expires_at = now()`); // nothing left behind; now an expired flow:
      const e = await run('link', c);
      await pool.query(`update oauth_flow set expires_at = now() - interval '1 second'`);
      expect((await http().get(`/api/auth/google/callback?state=${e.state}&code=x`).set('cookie', e.oauth)).headers.location).toBe('/account?google=expired');
      expect((await pool.query(`select count(*)::int as n from credential`)).rows[0].n).toBe(0);
      // linked to Fahd; Noura cannot link the same Google account
      const f = await run('link', c);
      await http().get(`/api/auth/google/callback?state=${f.state}&code=x`).set('cookie', f.oauth);
      const t = await invites.createPersonal(demo.inviterAccountId, demo.persons.noura!, 'نورة');
      const cn = String((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })).headers['set-cookie']).split(';')[0]!;
      const g = await run('link', cn);
      expect((await http().get(`/api/auth/google/callback?state=${g.state}&code=x`).set('cookie', g.oauth)).headers.location).toBe('/account?google=taken');
    });

    it('link without a session goes to sign-in; a server without a Google client says so', async () => {
      expect((await http().get('/api/auth/google/start?mode=link')).headers.location).toBe('/sign-in');
      delete process.env.GOOGLE_CLIENT_ID;
      try {
        expect((await http().get('/api/auth/methods')).body.google).toBe(false);
        expect((await http().get('/api/auth/google/start?mode=signin')).headers.location).toBe('/sign-in?google=off');
      } finally { process.env.GOOGLE_CLIENT_ID = 'test-client'; }
    });
  });
});

describe.skipIf(!url)('rate limits under parallel requests (security review #5)', () => {
  it('twenty parallel wrong passwords: at most five are even checked', async () => {
    const { startApp, resetDb, verified } = await import('./helpers');
    const ctx = await startApp() as Parameters<typeof verified>[0];
    ctx.demo = await resetDb(ctx.pool);
    const c = await verified(ctx, 'fahd');
    await ctx.http().post('/api/auth/password').set('cookie', c).send({ email: 'p@example.test', password: 'right password' });
    const all = await Promise.all(Array.from({ length: 20 }, () => ctx.http().post('/api/auth/login').send({ email: 'p@example.test', password: 'wrong password' })));
    expect(all.filter(r => r.status === 401).length).toBe(5);
    expect(all.filter(r => r.status === 429).length).toBe(15);
    await ctx.app.close();
  });
});

import { ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { track } from '../analytics/analytics';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { hashToken, looksLikeToken, newToken } from '../invites/tokens';
import { appOrigin, MAIL_SENDER, type MailSender } from './mail';
import { LIMITS, RateLimiter } from './rate-limit';
import { SessionsService } from './sessions.service';

// Email with password (D-084, ADR-0021): Argon2id, verification link, reset link, rate limits.
// OWASP 2024 minimum for Argon2id: m = 19 MiB, t = 2, p = 1.
const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const VERIFY_HOURS = 72;
export const RESET_MINUTES = 60;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export class BadInput extends HttpException {
  constructor(error: string) { super({ error }, HttpStatus.BAD_REQUEST); }
}

export const normalizeEmail = (e: unknown): string => (typeof e === 'string' ? e.trim().toLowerCase() : '');
export const isEmail = (e: string): boolean => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/** Length only (NIST SP 800-63B): no composition rules, no hints. Counted in characters, not bytes. */
export function checkPassword(p: unknown): string {
  if (typeof p !== 'string') throw new BadInput('password_short');
  const n = [...p].length;
  if (n < PASSWORD_MIN) throw new BadInput('password_short');
  if (n > PASSWORD_MAX) throw new BadInput('password_long');
  return p;
}

export interface PasswordCredentialView { email: string; emailVerified: boolean }

@Injectable()
export class PasswordsService {
  private dummyHash: Promise<string> | null = null;

  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  get mailEnabled(): boolean { return this.mail.enabled; }

  private async newEmailToken(credentialId: string, purpose: 'verify' | 'reset'): Promise<string> {
    const token = newToken();
    const life = purpose === 'verify' ? `${VERIFY_HOURS} hours` : `${RESET_MINUTES} minutes`;
    await this.pool.query(
      `insert into email_token (credential_id, purpose, token_hash, expires_at) values ($1, $2, $3, now() + $4::interval)`,
      [credentialId, purpose, hashToken(token), life],
    );
    return token;
  }

  private async sendVerify(credentialId: string, email: string): Promise<boolean> {
    if (!this.mail.enabled) return false;
    const token = await this.newEmailToken(credentialId, 'verify');
    return this.mail.send(email, 'verify', `${appOrigin()}/verify-email/${token}`);
  }

  /** Step 3d: a verified, signed-in member adds email and password as his sign-in method. */
  async add(accountId: string, emailIn: unknown, passwordIn: unknown, ip: string): Promise<{ email: string; emailSent: boolean }> {
    const email = normalizeEmail(emailIn);
    if (!isEmail(email)) throw new BadInput('email_invalid');
    const password = checkPassword(passwordIn);
    await this.limits.consume(LIMITS.mailPerIp, ip);
    const passwordHash = await hash(password, ARGON);
    const id = await tx(this.pool, async c => {
      const active = await c.query("select 1 from account where id = $1 and status = 'active' for update", [accountId]);
      if (!active.rowCount) throw new ConflictException({ error: 'account_changed' });
      const mine = await c.query(`select 1 from credential where account_id = $1 and kind = 'password' and revoked_at is null`, [accountId]);
      if (mine.rowCount) throw new ConflictException({ error: 'already_set' });
      const taken = await c.query(`select 1 from credential where kind = 'password' and lower(email) = $1 and revoked_at is null`, [email]);
      if (taken.rowCount) throw new ConflictException({ error: 'email_taken' });
      const r = await c.query<{ id: string }>(
        `insert into credential (account_id, kind, email, password_hash) values ($1, 'password', $2, $3) returning id`,
        [accountId, email, passwordHash],
      );
      return r.rows[0]!.id;
    });
    track(accountId, 'signin_saved', { method: 'password' });
    return { email, emailSent: await this.sendVerify(id, email) };
  }

  /** Sends a fresh verification link for the member's unverified address. */
  async resendVerify(accountId: string, ip: string): Promise<{ emailSent: boolean }> {
    const r = await this.pool.query<{ id: string; email: string; email_verified_at: Date | null }>(
      `select id, email, email_verified_at from credential where account_id = $1 and kind = 'password' and revoked_at is null`,
      [accountId],
    );
    const c = r.rows[0];
    if (!c || c.email_verified_at) return { emailSent: false };
    await this.limits.consume(LIMITS.mailPerIp, ip);
    await this.limits.consume(LIMITS.mailPerEmail, c.email);
    return { emailSent: await this.sendVerify(c.id, c.email) };
  }

  /** Opens the verification link. Returns false for unknown, used or expired links. */
  async verifyEmail(token: string): Promise<boolean> {
    if (!looksLikeToken(token)) return false;
    return tx(this.pool, async c => {
      const r = await c.query<{ id: string; credential_id: string }>(
        `select t.id, t.credential_id from email_token t join credential cr on cr.id = t.credential_id
          where t.token_hash = $1 and t.purpose = 'verify' and t.used_at is null and t.expires_at > now() and cr.revoked_at is null
          for update of t`,
        [hashToken(token)],
      );
      const t = r.rows[0];
      if (!t) return false;
      await c.query('update email_token set used_at = now() where id = $1', [t.id]);
      await c.query('update credential set email_verified_at = coalesce(email_verified_at, now()), verified_at = coalesce(verified_at, now()) where id = $1', [t.credential_id]);
      return true;
    });
  }

  /** Email and password sign-in. Same answer and similar time whether the address is unknown or the password wrong. */
  async login(emailIn: unknown, passwordIn: unknown, ip: string, label: string | null): Promise<{ sessionToken: string } | null> {
    const email = normalizeEmail(emailIn);
    const password = typeof passwordIn === 'string' ? passwordIn.slice(0, 1024) : '';
    // Every attempt is counted before the password is checked (atomic), so parallel guesses cannot pass the limit;
    // a successful sign-in clears the address's count.
    await this.limits.consume(LIMITS.loginPerIp, ip);
    if (email) await this.limits.consume(LIMITS.loginPerEmail, email);
    const r = await this.pool.query<{ id: string; account_id: string; password_hash: string }>(
      `select c.id, c.account_id, c.password_hash from credential c join account a on a.id = c.account_id
        where c.kind = 'password' and lower(c.email) = $1 and c.revoked_at is null and a.status = 'active'`,
      [email],
    );
    const c = r.rows[0];
    this.dummyHash ??= hash('qurba-dummy-password', ARGON);
    const ok = await verify(c?.password_hash ?? (await this.dummyHash), password).catch(() => false);
    if (!c || !ok) {
      return null;
    }
    await this.limits.clear(LIMITS.loginPerEmail, email);
    await this.pool.query('update credential set last_used_at = now() where id = $1', [c.id]);
    return { sessionToken: await this.sessions.create(c.account_id, label) };
  }

  /** «نسيت كلمة المرور». Always the same answer; a link goes only to a verified address (a typo'd address must not get a reset). */
  async forgot(emailIn: unknown, ip: string): Promise<void> {
    const email = normalizeEmail(emailIn);
    if (!isEmail(email)) throw new BadInput('email_invalid');
    await this.limits.consume(LIMITS.mailPerIp, ip);
    const r = await this.pool.query<{ id: string }>(
      `select c.id from credential c join account a on a.id = c.account_id
        where c.kind = 'password' and lower(c.email) = $1 and c.revoked_at is null and c.email_verified_at is not null and a.status = 'active'`,
      [email],
    );
    const c = r.rows[0];
    if (!c || !this.mail.enabled) return;
    try { await this.limits.consume(LIMITS.mailPerEmail, email); } catch { return; } // silent: the answer must not reveal that the address exists
    const token = await this.newEmailToken(c.id, 'reset');
    // Not awaited: the answer must not take longer when the address exists (the provider's round trip would show it).
    // A failure is logged by the sender without the address; the member can ask again.
    void this.mail.send(email, 'reset', `${appOrigin()}/reset/${token}`).catch(() => undefined);
  }

  /** Sets a new password from a reset link: every other session ends, the link and older reset links stop working. */
  async reset(token: string, passwordIn: unknown, ip: string, label: string | null): Promise<{ sessionToken: string } | null> {
    const password = checkPassword(passwordIn);
    if (!looksLikeToken(token)) return null;
    await this.limits.consume(LIMITS.resetPerIp, ip);
    const passwordHash = await hash(password, ARGON);
    return tx(this.pool, async c => {
      const r = await c.query<{ id: string; credential_id: string; account_id: string }>(
        `select t.id, t.credential_id, cr.account_id from email_token t join credential cr on cr.id = t.credential_id
          where t.token_hash = $1 and t.purpose = 'reset' and t.used_at is null and t.expires_at > now() and cr.revoked_at is null
          for update of t`,
        [hashToken(token)],
      );
      const t = r.rows[0];
      if (!t) return null;
      await c.query(`update email_token set used_at = now() where credential_id = $1 and purpose = 'reset' and used_at is null`, [t.credential_id]);
      await c.query('update credential set password_hash = $2, last_used_at = now() where id = $1', [t.credential_id, passwordHash]);
      await this.sessions.revokeAll(t.account_id, c);
      return { sessionToken: await this.sessions.create(t.account_id, label, c) };
    });
  }

  /** A signed-in member sets a new password. Other sessions end. */
  async change(accountId: string, currentSessionId: string, passwordIn: unknown, currentIn: unknown): Promise<void> {
    const password = checkPassword(passwordIn);
    const r = await this.pool.query<{ id: string; password_hash: string }>(`select id, password_hash from credential where account_id = $1 and kind = 'password' and revoked_at is null`, [accountId]);
    if (!r.rows[0]) throw new NotFoundException({ error: 'no_password' });
    // The current password is required (security review #1): a session alone, e.g. one opened by a new invitation
    // link, cannot replace the password. A member who forgot it uses «نسيت كلمة المرور» on his verified address.
    await this.limits.consume(LIMITS.loginPerEmail, `change:${accountId}`);
    const ok = typeof currentIn === 'string' && (await verify(r.rows[0].password_hash, currentIn).catch(() => false));
    if (!ok) throw new HttpException({ error: 'wrong_current_password' }, HttpStatus.FORBIDDEN);
    await this.limits.clear(LIMITS.loginPerEmail, `change:${accountId}`);
    const passwordHash = await hash(password, ARGON);
    await tx(this.pool, async c => {
      await c.query('update credential set password_hash = $2 where id = $1', [r.rows[0]!.id, passwordHash]);
      await c.query('update session set revoked_at = now() where account_id = $1 and id <> $2 and revoked_at is null', [accountId, currentSessionId]);
    });
  }

  async view(accountId: string): Promise<PasswordCredentialView | null> {
    const r = await this.pool.query<{ email: string; email_verified_at: Date | null }>(
      `select email, email_verified_at from credential where account_id = $1 and kind = 'password' and revoked_at is null`,
      [accountId],
    );
    const c = r.rows[0];
    return c ? { email: c.email, emailVerified: !!c.email_verified_at } : null;
  }
}

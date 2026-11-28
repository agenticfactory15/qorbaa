import { Inject, Injectable } from '@nestjs/common';
import { track } from '../analytics/analytics';
import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { hashToken, looksLikeToken } from '../invites/tokens';
import { appOrigin } from './mail';
import { SessionsService } from './sessions.service';

// Google sign-in (D-069, D-080, ADR-0021): OpenID Connect, authorization code with PKCE, server side.
// Scope "openid" only: Google returns the subject id (sub) and nothing else about the member; only sub is stored.
// A Google account never creates a Qurba account: accounts come only from the family check (D-051).
// Not tested against the real Google service here: it needs the owner's OAuth client (docs/HANDOFF.md §3).

export const GOOGLE_HTTP = Symbol('GOOGLE_HTTP');
export type HttpPost = (url: string, form: Record<string, string>) => Promise<{ status: number; json: unknown }>;

export const realHttpPost: HttpPost = async (url, form) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const FLOW_MINUTES = 10;

export type GoogleMode = 'link' | 'signin';
export type GoogleOutcome =
  | { kind: 'linked'; accountId: string }
  | { kind: 'signed_in'; sessionToken: string }
  | { kind: 'android'; ticket: string }
  | { kind: 'error'; reason: 'not_linked' | 'taken' | 'already_set' | 'failed' | 'expired' | 'cancelled' };

type GoogleFailure = Extract<GoogleOutcome, { kind: 'error' }>['reason'];
type AndroidResult = { mode: GoogleMode; account_id: string | null; google_subject: string | null; error: GoogleFailure | null };
const b64url = (b: Buffer) => b.toString('base64url');

export function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const part = jwt.split('.')[1];
  if (!part) return null;
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>; } catch { return null; }
}

@Injectable()
export class GoogleService {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(GOOGLE_HTTP) private readonly post: HttpPost,
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  private get clientId() { return process.env.GOOGLE_CLIENT_ID ?? ''; }
  private get clientSecret() { return process.env.GOOGLE_CLIENT_SECRET ?? ''; }
  get enabled(): boolean { return !!this.clientId && !!this.clientSecret; }
  get redirectUri(): string { return `${appOrigin()}/api/auth/google/callback`; }

  /** Starts a flow. Returns the Google URL and the state, which the controller also binds to this browser in a cookie. */
  async start(mode: GoogleMode, accountId: string | null, androidChallenge: string | null = null): Promise<{ url: string; state: string }> {
    const state = b64url(randomBytes(32));
    const nonce = b64url(randomBytes(16));
    const verifier = b64url(randomBytes(32));
    await this.pool.query(`delete from oauth_flow where expires_at < now()`);
    await this.pool.query(
      `insert into oauth_flow (state_hash, provider, mode, account_id, nonce, code_verifier, expires_at, android_challenge)
       values ($1, 'google', $2, $3, $4, $5, now() + make_interval(mins => $6), $7)`,
      [hashToken(state), mode, accountId, nonce, verifier, FLOW_MINUTES, androidChallenge],
    );
    return { url: this.authorizationUrl(state, nonce, verifier), state };
  }

  private authorizationUrl(state: string, nonce: string, verifier: string): string {
    const challenge = b64url(createHash('sha256').update(verifier).digest());
    const q = new URLSearchParams({
      client_id: this.clientId, redirect_uri: this.redirectUri, response_type: 'code', scope: 'openid',
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    });
    return `${AUTH_URL}?${q}`;
  }

  async openAndroid(state: string): Promise<string | null> {
    if (!looksLikeToken(state)) return null;
    const r = await this.pool.query<{ nonce: string; code_verifier: string }>(
      'select nonce, code_verifier from oauth_flow where state_hash = $1 and android_challenge is not null and expires_at > now()',
      [hashToken(state)],
    );
    const flow = r.rows[0];
    return flow ? this.authorizationUrl(state, flow.nonce, flow.code_verifier) : null;
  }

  /** Finishes a flow. `cookieState` must equal `state` (the flow belongs to this browser). */
  async finish(q: { state?: unknown; code?: unknown; error?: unknown }, cookieState: string | null, label: string | null): Promise<{ mode: GoogleMode | null; outcome: GoogleOutcome }> {
    const state = typeof q.state === 'string' ? q.state : '';
    if (!looksLikeToken(state) || cookieState !== state) return { mode: null, outcome: { kind: 'error', reason: 'expired' } };
    const f = await this.pool.query<{ mode: GoogleMode; account_id: string | null; nonce: string; code_verifier: string; android_challenge: string | null; expired: boolean }>(
      `delete from oauth_flow where state_hash = $1 returning mode, account_id, nonce, code_verifier, android_challenge, expires_at < now() as expired`,
      [hashToken(state)],
    );
    const flow = f.rows[0];
    if (!flow || flow.expired) return { mode: flow?.mode ?? null, outcome: { kind: 'error', reason: 'expired' } };
    const mode = flow.mode;
    const cancelled = typeof q.error === 'string' || typeof q.code !== 'string';
    const sub = !cancelled && typeof q.code === 'string' ? await this.exchange(q.code, flow.code_verifier, flow.nonce) : null;
    const error = sub ? null : cancelled ? 'cancelled' : 'failed';
    if (flow.android_challenge) {
      const ticket = b64url(randomBytes(32));
      await this.pool.query('delete from oauth_android_result where expires_at <= now()');
      await this.pool.query(
        `insert into oauth_android_result (ticket_hash, challenge, mode, account_id, google_subject, error, expires_at)
         values ($1, $2, $3, $4, $5, $6, now() + interval '5 minutes')`,
        [hashToken(ticket), flow.android_challenge, mode, flow.account_id, sub, error],
      );
      return { mode, outcome: { kind: 'android', ticket } };
    }
    if (!sub) return { mode, outcome: { kind: 'error', reason: error ?? 'failed' } };
    return { mode, outcome: await this.useSubject(mode, flow.account_id, sub, label) };
  }

  async redeemAndroid(ticket: string, proof: string, accountId: string | null, label: string | null): Promise<GoogleOutcome> {
    if (!looksLikeToken(ticket) || !looksLikeToken(proof)) return { kind: 'error', reason: 'expired' };
    const challenge = b64url(createHash('sha256').update(proof).digest());
    const r = await this.pool.query<AndroidResult>(
      `delete from oauth_android_result
       where ticket_hash = $1 and challenge = $2 and expires_at > now() and (mode = 'signin' or account_id = $3)
       returning mode, account_id, google_subject, error`,
      [hashToken(ticket), challenge, accountId],
    );
    const result = r.rows[0];
    if (!result?.google_subject) return { kind: 'error', reason: result?.error ?? 'expired' };
    return this.useSubject(result.mode, result.account_id, result.google_subject, label);
  }

  private async useSubject(mode: GoogleMode, accountId: string | null, sub: string, label: string | null): Promise<GoogleOutcome> {
    if (mode === 'link') {
      if (!accountId) return { kind: 'error', reason: 'failed' };
      return this.link(accountId, sub);
    }
    const r = await this.pool.query<{ id: string; account_id: string }>(
      `select c.id, c.account_id from credential c join account a on a.id = c.account_id
        where c.kind = 'google' and c.provider_subject = $1 and c.revoked_at is null and a.status = 'active'`,
      [sub],
    );
    const c = r.rows[0];
    if (!c) return { kind: 'error', reason: 'not_linked' };
    await this.pool.query('update credential set last_used_at = now() where id = $1', [c.id]);
    return { kind: 'signed_in', sessionToken: await this.sessions.create(c.account_id, label) };
  }

  async isLinked(accountId: string): Promise<boolean> {
    const r = await this.pool.query(`select 1 from credential where account_id = $1 and kind = 'google' and revoked_at is null`, [accountId]);
    return !!r.rowCount;
  }

  private async link(accountId: string, sub: string): Promise<GoogleOutcome> {
    return tx(this.pool, async c => {
      const active = await c.query("select 1 from account where id = $1 and status = 'active' for update", [accountId]);
      if (!active.rowCount) return { kind: 'error', reason: 'failed' };
      const other = await c.query<{ account_id: string }>(
        `select account_id from credential where kind = 'google' and provider_subject = $1 and revoked_at is null`, [sub],
      );
      if (other.rows[0]) return other.rows[0].account_id === accountId ? { kind: 'linked', accountId } : { kind: 'error', reason: 'taken' };
      const mine = await c.query(`select 1 from credential where account_id = $1 and kind = 'google' and revoked_at is null`, [accountId]);
      if (mine.rowCount) return { kind: 'error', reason: 'already_set' };
      await c.query(
        `insert into credential (account_id, kind, provider_subject, verified_at, last_used_at) values ($1, 'google', $2, now(), now())`,
        [accountId, sub],
      );
      track(accountId, 'signin_saved', { method: 'google' });
      return { kind: 'linked', accountId };
    });
  }

  /**
   * Code → ID token at Google's token endpoint. The ID token comes straight from Google over TLS, so per
   * OpenID Connect Core §3.1.3.7 (6) TLS validates the issuer; we still check iss, aud, exp and nonce.
   */
  private async exchange(code: string, verifier: string, nonce: string): Promise<string | null> {
    let res: { status: number; json: unknown };
    try {
      res = await this.post(TOKEN_URL, {
        code, code_verifier: verifier, client_id: this.clientId, client_secret: this.clientSecret,
        redirect_uri: this.redirectUri, grant_type: 'authorization_code',
      });
    } catch { return null; }
    const idToken = (res.json as { id_token?: unknown } | null)?.id_token;
    if (res.status !== 200 || typeof idToken !== 'string') return null;
    const p = decodeJwtPayload(idToken);
    if (!p) return null;
    const now = Date.now() / 1000;
    const audOk = p.aud === this.clientId || (Array.isArray(p.aud) && p.aud.includes(this.clientId));
    if (!ISSUERS.includes(String(p.iss)) || !audOk || typeof p.exp !== 'number' || p.exp < now - 60 || p.nonce !== nonce) return null;
    return typeof p.sub === 'string' && p.sub.length > 0 && p.sub.length <= 255 ? p.sub : null;
  }
}

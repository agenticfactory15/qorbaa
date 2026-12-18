import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { newToken } from '../invites/tokens';
import { publishedHost, requestOrigin } from '../family-apps/host';
import { analyticsId } from '../analytics/analytics';
import type { Request, Response } from 'express';
import { GoogleService, type GoogleMode } from './google.service';
import { appOrigin } from './mail';
import { RateLimiter } from './rate-limit';
import { PasswordsService } from './passwords.service';
import { clearSessionCookie, deviceLabel, readCookie, setSessionCookie } from './session';
import { SessionsService } from './sessions.service';

const OAUTH_COOKIE = 'qurba_oauth';
// D-305: where a signed-in member lands after Google, carried beside the state cookie (same path, same lifetime).
const OAUTH_RETURN_COOKIE = 'qurba_oauth_return';
export const FAMILY_GOOGLE_PROOF = 'qurba_family_google';
export const FAMILY_GOOGLE_REDEEM_PATH = '/api/auth/google/family/redeem';

function familyReturnPath(raw: unknown): string | null {
  if (typeof raw === 'string' && /^\/(?:i|f)\/[a-z0-9_-]{1,150}$/i.test(raw)) return raw;
  return null;
}
// D-308: linking Google from the founding steps returns to them, not to «حسابي». Only this one fixed address is accepted.
export const FOUNDING_RETURN_PATH = '/family-app/start';
function linkReturnPath(raw: unknown): string | null {
  return raw === FOUNDING_RETURN_PATH ? raw : null;
}
const ip = (req: Request) => req.ip ?? 'unknown';
const androidGoogleStart = { bucket: 'google:android:start', max: 60, windowMinutes: 15 };

function setOAuthCookie(res: Response, state: string, returnPath: string | null = null) {
  const options = {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/auth/google', maxAge: 10 * 60 * 1000,
  } as const;
  res.cookie(OAUTH_COOKIE, state, options);
  if (returnPath) res.cookie(OAUTH_RETURN_COOKIE, returnPath, options);
  else res.clearCookie(OAUTH_RETURN_COOKIE, { path: '/api/auth/google' });
}

// Sign-in after family verification (D-080, D-084, D-088, ADR-0021). Errors are { error: code }; the app words them in Arabic.
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(PasswordsService) private readonly passwords: PasswordsService,
    @Inject(GoogleService) private readonly google: GoogleService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(PG) private readonly pool: Pool,
  ) {}

  /** Which methods actually work on this server, so the app shows only working controls (D-027). */
  @Get('methods')
  methods(@Query('client') client?: string) {
    return { google: this.google.enabled, password: true, mail: this.passwords.mailEnabled,
      ...(client === 'android' ? { googleAndroid: this.google.enabled } : {}) };
  }

  @Get('me')
  async me(@Req() req: Request) {
    const s = await this.sessions.require(req);
    const pw = await this.passwords.view(s.accountId);
    // D-098: the app's analytics id is a keyed hash, never the account id.
    return { signedIn: true, password: pw, google: await this.google.isLinked(s.accountId), analytics: analyticsId(s.accountId) };
  }

  @Get('sessions')
  async sessions_(@Req() req: Request) {
    const s = await this.sessions.require(req);
    return this.sessions.list(s.accountId, s.sessionId);
  }

  @Delete('sessions/:id')
  async endSession(@Req() req: Request, @Param('id') id: string) {
    const s = await this.sessions.require(req);
    if (!(await this.sessions.revokeOwn(s.accountId, id))) throw new NotFoundException({ error: 'not_found' });
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const s = await this.sessions.current(req);
    if (s) await this.sessions.revoke(s.sessionId);
    clearSessionCookie(res);
    return { ok: true };
  }

  @Post('password')
  @HttpCode(200)
  async addPassword(@Req() req: Request, @Body() body: { email?: unknown; password?: unknown }) {
    const s = await this.sessions.require(req);
    return this.passwords.add(s.accountId, body?.email, body?.password, ip(req));
  }

  @Post('password/change')
  @HttpCode(200)
  async changePassword(@Req() req: Request, @Body() body: { password?: unknown; current?: unknown }) {
    const s = await this.sessions.require(req);
    await this.passwords.change(s.accountId, s.sessionId, body?.password, body?.current);
    return { ok: true };
  }

  @Post('email/resend')
  @HttpCode(200)
  async resend(@Req() req: Request) {
    const s = await this.sessions.require(req);
    return this.passwords.resendVerify(s.accountId, ip(req));
  }

  @Post('email/verify')
  @HttpCode(200)
  async verifyEmail(@Body() body: { token?: unknown }) {
    if (!(await this.passwords.verifyEmail(typeof body?.token === 'string' ? body.token : ''))) throw new NotFoundException({ error: 'link_invalid' });
    return { ok: true };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Req() req: Request, @Body() body: { email?: unknown; password?: unknown }, @Res({ passthrough: true }) res: Response) {
    const r = await this.passwords.login(body?.email, body?.password, ip(req), deviceLabel(req));
    if (!r) throw new UnauthorizedException({ error: 'wrong_credentials' });
    setSessionCookie(res, r.sessionToken);
    return { ok: true };
  }

  @Post('password/forgot')
  @HttpCode(200)
  async forgot(@Req() req: Request, @Body() body: { email?: unknown }) {
    await this.passwords.forgot(body?.email, ip(req));
    return { ok: true, mail: this.passwords.mailEnabled };
  }

  @Post('password/reset')
  @HttpCode(200)
  async reset(@Req() req: Request, @Body() body: { token?: unknown; password?: unknown }, @Res({ passthrough: true }) res: Response) {
    const r = await this.passwords.reset(typeof body?.token === 'string' ? body.token : '', body?.password, ip(req), deviceLabel(req));
    if (!r) throw new NotFoundException({ error: 'link_invalid' });
    setSessionCookie(res, r.sessionToken);
    return { ok: true };
  }

  /** Browser navigation (not fetch): /api/auth/google/start?mode=link|signin → Google. */
  @Get('google/start')
  async googleStart(@Req() req: Request, @Res() res: Response, @Query('mode') modeQ?: string, @Query('returnTo') returnTo?: string) {
    const mode: GoogleMode = modeQ === 'link' ? 'link' : 'signin';
    if (!this.google.enabled) return res.redirect(302, mode === 'link' ? '/account?google=off' : '/sign-in?google=off');
    const origin = requestOrigin(req);
    const source = mode === 'link' ? await this.sessions.current(req) : null;
    if (mode === 'link' && !source) return res.redirect(302, '/sign-in');
    const family = await publishedHost(this.pool, origin);
    if (family && origin) {
      await this.limits.consume({ bucket: 'google:family:start', max: 30, windowMinutes: 10 }, ip(req));
      const proof = newToken();
      const challenge = createHash('sha256').update(proof).digest('base64url');
      const { state } = await this.google.start(mode, source?.accountId ?? null, challenge, {
        origin, returnPath: familyReturnPath(returnTo), sourceSession: source?.sessionId ?? null,
      });
      res.cookie(FAMILY_GOOGLE_PROOF, proof, {
        httpOnly: true, sameSite: 'lax', secure: req.secure, path: FAMILY_GOOGLE_REDEEM_PATH, maxAge: 15 * 60 * 1000,
      });
      return res.set('Referrer-Policy', 'no-referrer').redirect(302, `${appOrigin()}/api/auth/google/family/open?state=${state}`);
    }
    const { url, state } = await this.google.start(mode, source?.accountId ?? null);
    setOAuthCookie(res, state, mode === 'signin' ? familyReturnPath(returnTo) : linkReturnPath(returnTo));
    return res.redirect(302, url);
  }

  @Get('google/family/open')
  async googleFamilyOpen(@Req() req: Request, @Res() res: Response, @Query('state') state?: string) {
    if (requestOrigin(req) !== appOrigin() || !this.google.enabled || !state) throw new NotFoundException({ error: 'expired' });
    const target = await this.google.openFamily(state, await this.sessions.current(req));
    if (!target) return res.redirect(302, '/sign-in?google=expired');
    setOAuthCookie(res, state);
    return res.set('Referrer-Policy', 'no-referrer').redirect(302, target);
  }

  @Post('google/android/start')
  @HttpCode(200)
  async googleAndroidStart(@Req() req: Request, @Body() body: { mode?: unknown; challenge?: unknown }) {
    if (!this.google.enabled) throw new NotFoundException({ error: 'off' });
    const { mode, challenge } = body ?? {};
    if ((mode !== 'signin' && mode !== 'link') || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
      throw new BadRequestException({ error: 'failed' });
    }
    await this.limits.consume(androidGoogleStart, ip(req));
    const accountId = mode === 'link' ? (await this.sessions.require(req)).accountId : null;
    const { state } = await this.google.start(mode, accountId, challenge);
    return { state };
  }

  @Get('google/android/open')
  async googleAndroidOpen(@Res() res: Response, @Query('state') state?: string) {
    const url = this.google.enabled && typeof state === 'string' ? await this.google.openAndroid(state) : null;
    if (!url || !state) throw new NotFoundException({ error: 'expired' });
    setOAuthCookie(res, state);
    return res.set('Cache-Control', 'no-store').redirect(302, url);
  }

  @Post('google/android/redeem')
  @HttpCode(200)
  async googleAndroidRedeem(@Req() req: Request, @Body() body: { ticket?: unknown; proof?: unknown }, @Res({ passthrough: true }) res: Response) {
    const { ticket, proof } = body ?? {};
    if (typeof ticket !== 'string' || typeof proof !== 'string') throw new BadRequestException({ error: 'expired' });
    const session = await this.sessions.current(req);
    const outcome = await this.google.redeemAndroid(ticket, proof, session?.accountId ?? null, deviceLabel(req));
    if (outcome.kind === 'signed_in') {
      setSessionCookie(res, outcome.sessionToken);
      return { mode: 'signin' };
    }
    if (outcome.kind === 'linked') return { mode: 'link' };
    throw new BadRequestException({ error: outcome.kind === 'error' ? outcome.reason : 'failed' });
  }

  @Get('google/callback')
  async googleCallback(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, unknown>) {
    if (await publishedHost(this.pool, requestOrigin(req))) throw new NotFoundException({ error: 'expired' });
    const { mode, outcome } = await this.google.finish(q, readCookie(req, OAUTH_COOKIE), deviceLabel(req));
    const returnCookie = readCookie(req, OAUTH_RETURN_COOKIE);
    const returnPath = familyReturnPath(returnCookie);
    const linkReturn = mode === 'link' ? linkReturnPath(returnCookie) : null;
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    res.clearCookie(OAUTH_RETURN_COOKIE, { path: '/api/auth/google' });
    // D-305 (owner report 2026-12-17): a sign-in opens the app (or the invitation it started from), not «حسابي».
    if (outcome.kind === 'signed_in') { setSessionCookie(res, outcome.sessionToken); return res.redirect(302, returnPath ?? '/'); }
    if (outcome.kind === 'linked') return res.redirect(302, `${linkReturn ?? '/account'}?google=linked`);
    if (outcome.kind === 'family') {
      if (!await publishedHost(this.pool, outcome.origin)) return res.redirect(302, '/sign-in?google=expired');
      return res.set('Referrer-Policy', 'no-referrer').redirect(302, `${outcome.origin}/auth/family-return#${outcome.ticket}`);
    }
    if (outcome.kind === 'android') {
      const production = appOrigin() === 'https://qorbaa.com';
      const scheme = production ? 'qorbaa' : 'qorbaa-preview';
      const packageName = production ? 'com.qorbaa' : 'com.qorbaa.members.preview';
      const link = `intent://auth/google?ticket=${outcome.ticket}#Intent;scheme=${scheme};package=${packageName};end`;
      return res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).type('html').send(
        `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>العودة إلى قُربى</title><main><h1>تابع في قُربى</h1><a href="${link}">افتح تطبيق قُربى</a></main></html>`,
      );
    }
    if (mode !== 'link' && returnPath) return res.redirect(302, `/sign-in?google=${outcome.reason}&returnTo=${encodeURIComponent(returnPath)}`);
    return res.redirect(302, `${mode === 'link' ? linkReturn ?? '/account' : '/sign-in'}?google=${outcome.reason}`);
  }
}

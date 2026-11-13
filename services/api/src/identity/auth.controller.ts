import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { analyticsId } from '../analytics/analytics';
import type { Request, Response } from 'express';
import { GoogleService, type GoogleMode } from './google.service';
import { PasswordsService } from './passwords.service';
import { clearSessionCookie, deviceLabel, readCookie, setSessionCookie } from './session';
import { SessionsService } from './sessions.service';

const OAUTH_COOKIE = 'qurba_oauth';
const ip = (req: Request) => req.ip ?? 'unknown';

// Sign-in after family verification (D-080, D-084, D-088, ADR-0021). Errors are { error: code }; the app words them in Arabic.
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(PasswordsService) private readonly passwords: PasswordsService,
    @Inject(GoogleService) private readonly google: GoogleService,
    @Inject(PG) private readonly pool: Pool,
  ) {}

  /** Which methods actually work on this server, so the app shows only working controls (D-027). */
  @Get('methods')
  methods() {
    return { google: this.google.enabled, password: true, mail: this.passwords.mailEnabled };
  }

  @Get('me')
  async me(@Req() req: Request) {
    const s = await this.sessions.require(req);
    const pw = await this.passwords.view(s.accountId);
    const o = (await this.pool.query<{ o: boolean }>('select analytics_opt_out as o from account where id = $1', [s.accountId])).rows[0]?.o ?? false;
    // D-098: the app's analytics id is a keyed hash, never the account id.
    return { signedIn: true, password: pw, google: await this.google.isLinked(s.accountId), analytics: o ? null : analyticsId(s.accountId) };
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
  async googleStart(@Req() req: Request, @Res() res: Response, @Query('mode') modeQ?: string) {
    const mode: GoogleMode = modeQ === 'link' ? 'link' : 'signin';
    if (!this.google.enabled) return res.redirect(302, mode === 'link' ? '/account?google=off' : '/sign-in?google=off');
    let accountId: string | null = null;
    if (mode === 'link') {
      const s = await this.sessions.current(req);
      if (!s) return res.redirect(302, '/sign-in');
      accountId = s.accountId;
    }
    const { url, state } = await this.google.start(mode, accountId);
    res.cookie(OAUTH_COOKIE, state, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/api/auth/google', maxAge: 10 * 60 * 1000,
    });
    return res.redirect(302, url);
  }

  @Get('google/callback')
  async googleCallback(@Req() req: Request, @Res() res: Response, @Query() q: Record<string, unknown>) {
    const { mode, outcome } = await this.google.finish(q, readCookie(req, OAUTH_COOKIE), deviceLabel(req));
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    if (outcome.kind === 'signed_in') { setSessionCookie(res, outcome.sessionToken); return res.redirect(302, '/account'); }
    if (outcome.kind === 'linked') return res.redirect(302, '/account?google=linked');
    return res.redirect(302, `${mode === 'link' ? '/account' : '/sign-in'}?google=${outcome.reason}`);
  }
}

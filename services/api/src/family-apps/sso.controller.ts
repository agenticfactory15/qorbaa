import { BadRequestException, Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { GoogleService } from '../identity/google.service';
import { FAMILY_GOOGLE_PROOF, FAMILY_GOOGLE_REDEEM_PATH } from '../identity/auth.controller';
import { deviceLabel, readCookie, setSessionCookie } from '../identity/session';
import { appOrigin } from '../identity/mail';
import { requestOrigin } from './host';
import { SessionsService } from '../identity/sessions.service';
import { FamilyAppsService } from './family-apps.service';

@Controller('auth')
export class SsoController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(FamilyAppsService) private readonly apps: FamilyAppsService,
    @Inject(GoogleService) private readonly google: GoogleService,
  ) {}

  @Post('google/family/redeem')
  @HttpCode(200)
  async googleFamilyRedeem(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body?: { ticket?: unknown }) {
    const origin = requestOrigin(req);
    const proof = readCookie(req, FAMILY_GOOGLE_PROOF);
    if (!origin || req.get('origin') !== origin || !proof || typeof body?.ticket !== 'string') {
      throw new BadRequestException({ error: 'expired' });
    }
    const outcome = await this.google.redeemFamily(body.ticket, proof, origin, await this.sessions.current(req), deviceLabel(req),
      async (accountId, appId) => {
        const { apps } = await this.apps.eligibility(accountId);
        if (!apps.some(app => app.id === appId)) return false;
        await this.apps.recordSignal(appId, accountId, 'member_exposure');
        return true;
      });
    res.clearCookie(FAMILY_GOOGLE_PROOF, { path: FAMILY_GOOGLE_REDEEM_PATH, secure: req.secure, httpOnly: true, sameSite: 'lax' });
    if (outcome.sessionToken) setSessionCookie(res, outcome.sessionToken);
    return { returnPath: outcome.returnPath, ...(outcome.fallbackToGeneral ? { generalOrigin: appOrigin() } : {}) };
  }

  @Post('handoff')
  @HttpCode(200)
  async issue(@Req() req: Request, @Body() body: Record<string, unknown> | undefined) {
    const s = await this.sessions.require(req);
    return this.apps.issueHandoff(req, s.accountId, body ?? {});
  }

  @Post('handoff/redeem')
  @HttpCode(200)
  async redeem(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: Record<string, unknown> | undefined) {
    return this.apps.redeemHandoff(req, res, body ?? {});
  }
}

import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { FamilyAppsService } from './family-apps.service';

@Controller('auth')
export class SsoController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(FamilyAppsService) private readonly apps: FamilyAppsService,
  ) {}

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

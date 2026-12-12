import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { GovernanceService } from './governance.service';

@Controller('governance')
export class GovernanceController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(GovernanceService) private readonly gov: GovernanceService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('families/:id') async settings(@Req() req: Request, @Param('id') id: string) { return this.gov.settings(await this.acc(req), id); }
  @Put('families/:id') async save(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.gov.saveSettings(await this.acc(req), id, b ?? {}); }
  /** «طلباتي». */
  @Get('requests/mine') async mine(@Req() req: Request) { return this.gov.mine(await this.acc(req)); }
  /** «الموافقات». */
  @Get('requests/approvals') async approvals(@Req() req: Request) { return this.gov.toApprove(await this.acc(req)); }
  @Post('requests/:id/vote') @HttpCode(200) async vote(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) { return this.gov.vote(await this.acc(req), id, b?.answer); }
  @Post('requests/:id/withdraw') @HttpCode(200) async withdraw(@Req() req: Request, @Param('id') id: string) { return this.gov.withdraw(await this.acc(req), id); }
}

/** Short alias of «طلباتي» (`GET /api/requests/mine`), the path the relatives page reads for its pending count. */
@Controller('requests')
export class RequestsAliasController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(GovernanceService) private readonly gov: GovernanceService) {}
  @Get('mine') async mine(@Req() req: Request) { return this.gov.mine((await this.sessions.require(req)).accountId); }
}

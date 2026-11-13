import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { RolesService } from '../roles/roles.service';
import { IhsanService } from './ihsan.service';

type B = Record<string, unknown>;

@Controller()
export class IhsanController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(IhsanService) private readonly ihsan: IhsanService, @Inject(RolesService) private readonly roles: RolesService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  // members
  @Get('ihsan') async home(@Req() req: Request) { return this.ihsan.home(await this.acc(req)); }
  @Post('ihsan/requests') @HttpCode(200) async request(@Req() req: Request, @Body() b: B) { return this.ihsan.request(await this.acc(req), b ?? {}); }
  @Get('ihsan/requests/mine') async mine(@Req() req: Request) { return this.ihsan.myRequests(await this.acc(req)); }
  @Delete('ihsan/requests/:id') async withdraw(@Req() req: Request, @Param('id') id: string) { return this.ihsan.withdraw(await this.acc(req), id); }
  @Get('ihsan/referrals') async referrals(@Req() req: Request) { return this.ihsan.referralsForMe(await this.acc(req)); }
  @Post('ihsan/referrals/:id') @HttpCode(200) async referral(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.answerReferral(await this.acc(req), id, b?.answer); }
  @Get('ihsan/cases/:id') async caseView(@Req() req: Request, @Param('id') id: string) { return this.ihsan.caseView(await this.acc(req), id); }
  @Post('ihsan/cases/:id/contribute') @HttpCode(200) async contribute(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.contribute(await this.acc(req), id, b ?? {}); }
  @Get('ihsan/cases/:id/messages') async thread(@Req() req: Request, @Param('id') id: string) { return this.ihsan.helperThread(await this.acc(req), id); }
  @Post('ihsan/cases/:id/messages') @HttpCode(200) async send(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.helperSend(await this.acc(req), id, b?.body); }
  @Get('ihsan/cases/:id/threads') async threads(@Req() req: Request, @Param('id') id: string) { return this.ihsan.ownerThreads(await this.acc(req), id); }
  @Post('ihsan/threads/:id/reply') @HttpCode(200) async reply(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.ownerReply(await this.acc(req), id, b?.body); }

  // treasurer
  @Get('fund/requests') async tReq(@Req() req: Request) { return this.ihsan.tRequests(await this.acc(req)); }
  @Post('fund/requests/:id/state') @HttpCode(200) async tState(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.tSetState(await this.acc(req), id, b?.state); }
  @Post('fund/requests/:id/case') @HttpCode(200) async tCase(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.tOpenCase(await this.acc(req), id, b ?? {}); }
  @Get('fund/contributions') async tContrib(@Req() req: Request) { return this.ihsan.tContributions(await this.acc(req)); }
  @Post('fund/contributions/:id') @HttpCode(200) async tMatch(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.tMatch(await this.acc(req), id, b?.state); }
  @Post('fund/cases/:id/disburse') @HttpCode(200) async tDisb(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.tDisburse(await this.acc(req), id, b ?? {}); }
  @Get('fund/ledger') async tLedger(@Req() req: Request) { return this.ihsan.tLedger(await this.acc(req)); }
  @Get('fund/cases/:id/threads') async tThreads(@Req() req: Request, @Param('id') id: string) { return this.ihsan.tThreads(await this.acc(req), id); }

  // super admin (step-up required)
  @Post('admin/step-up') @HttpCode(200) async stepUp(@Req() req: Request, @Body() b: B) { await this.roles.stepUp(req, b?.password); return { ok: true }; }
  @Get('admin/funds') async aList(@Req() req: Request) { await this.roles.requireAdmin(req); return this.ihsan.adminList(); }
  @Post('admin/funds') @HttpCode(200) async aCreate(@Req() req: Request, @Body() b: B) { return this.ihsan.adminCreateFund(await this.roles.requireAdmin(req), b ?? {}); }
  @Post('admin/funds/:id/enable') @HttpCode(200) async aEnable(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.ihsan.adminSetStatus(await this.roles.requireAdmin(req), id, 'enabled', b?.licenceNo); }
  @Post('admin/funds/:id/suspend') @HttpCode(200) async aSuspend(@Req() req: Request, @Param('id') id: string) { return this.ihsan.adminSetStatus(await this.roles.requireAdmin(req), id, 'suspended'); }
}

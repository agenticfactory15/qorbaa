import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { RolesService } from '../roles/roles.service';
import { IhsanService } from './ihsan.service';
import { TreasurerService } from './treasurer.service';
import { DirectHelpService } from './direct-help.service';

type B = Record<string, unknown>;

@Controller()
export class IhsanController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(IhsanService) private readonly ihsan: IhsanService, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(TreasurerService) private readonly treasurer: TreasurerService, @Inject(DirectHelpService) private readonly direct: DirectHelpService) {}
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

  // #31: enabling an existing fund through its treasurer
  @Get('ihsan/fund-status') async fundStatus(@Req() req: Request) { return this.treasurer.status(await this.acc(req)); }
  @Post('ihsan/nominations') @HttpCode(200) async nominate(@Req() req: Request, @Body() b: B) { return this.treasurer.nominate(await this.acc(req), b?.personId); }
  @Post('ihsan/nominations/:id/vote') @HttpCode(200) async vote(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.treasurer.vote(await this.acc(req), id, b?.answer); }
  @Delete('ihsan/nominations/:id/vote') async unvote(@Req() req: Request, @Param('id') id: string) { return this.treasurer.unvote(await this.acc(req), id); }
  @Post('ihsan/nominations/:id/answer') @HttpCode(200) async answer(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.treasurer.answer(await this.acc(req), id, b?.accept); }
  @Post('fund/activate') @HttpCode(200) async activate(@Req() req: Request, @Body() b: B) { return this.treasurer.activate(await this.acc(req), b ?? {}); }
  @Post('fund/figures') @HttpCode(200) async figures(@Req() req: Request, @Body() b: B) { return this.treasurer.setFigures(await this.acc(req), b ?? {}); }
  @Post('fund/treasurers') @HttpCode(200) async addTreasurer(@Req() req: Request, @Body() b: B) { return this.treasurer.addTreasurer(await this.acc(req), b?.personId); }

  @Get('ihsan/direct/household') async directHousehold(@Req() req: Request) { return this.direct.household(await this.acc(req)); }
  @Get('ihsan/direct') async directList(@Req() req: Request) { return this.direct.list(await this.acc(req)); }
  @Post('ihsan/direct') @HttpCode(200) async directCreate(@Req() req: Request, @Body() b: B) { return this.direct.create(await this.acc(req), b ?? {}); }
  @Post('ihsan/direct/:id/pledge') @HttpCode(200) async directPledge(@Req() req: Request, @Param('id') id: string) { return this.direct.pledge(await this.acc(req), id); }
  @Post('ihsan/direct/:id/step') @HttpCode(200) async directStep(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.direct.step(await this.acc(req), id, b?.step, b ?? {}); }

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

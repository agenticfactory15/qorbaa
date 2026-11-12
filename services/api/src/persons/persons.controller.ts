import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { InviteSendService } from './invite-send.service';
import { RelativesService } from './relatives.service';

@Controller('persons')
export class PersonsController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RelativesService) private readonly relatives: RelativesService,
    @Inject(InviteSendService) private readonly send: InviteSendService,
  ) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('invitable') async invitable(@Req() req: Request) { return this.send.invitable(await this.acc(req)); }
  @Post('invite') @HttpCode(200) async inviteMany(@Req() req: Request, @Body() b: { personIds?: unknown }) { return this.send.prepare(await this.acc(req), b?.personIds); }
  @Post(':id/invite') @HttpCode(200) async invite(@Req() req: Request, @Param('id') id: string) { return (await this.send.prepare(await this.acc(req), [id]))[0]; }
  @Post(':id/recovery') @HttpCode(200) async recovery(@Req() req: Request, @Param('id') id: string) { return this.send.prepareRecovery(await this.acc(req), id); }
  @Post(':id/relatives') @HttpCode(200) async add(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.relatives.add(await this.acc(req), id, b?.relation, b?.name, b?.alive);
  }
}

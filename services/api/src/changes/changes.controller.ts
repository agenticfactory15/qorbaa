import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { ChangesService } from './changes.service';
import { FamilyLogService } from './family-log.service';

@Controller('changes')
export class ChangesController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(ChangesService) private readonly changes: ChangesService, @Inject(FamilyLogService) private readonly log: FamilyLogService) {}
  /** «التعديلات» in «عائلتي»: what was executed in my family, newest first, read only. The family comes from my own membership. */
  @Get('family') async family(@Req() req: Request, @Query('cursor') cursor?: string, @Query('family') family?: string) { return this.log.list((await this.sessions.require(req)).accountId, { cursor, family }); }
  /** #86: «تعديلاتي»: my own changes to the tree, read only. */
  @Get('mine') async mine(@Req() req: Request) { return this.changes.mine((await this.sessions.require(req)).accountId); }
  @Get('pending') async pending(@Req() req: Request) { return this.changes.pendingFor((await this.sessions.require(req)).accountId); }
  @Post(':id/answer') @HttpCode(200) async answer(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) {
    return this.changes.answer((await this.sessions.require(req)).accountId, id, b?.answer);
  }
}

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { ChangesService } from './changes.service';

@Controller('changes')
export class ChangesController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(ChangesService) private readonly changes: ChangesService) {}
  @Get('pending') async pending(@Req() req: Request) { return this.changes.pendingFor((await this.sessions.require(req)).accountId); }
  @Post(':id/answer') @HttpCode(200) async answer(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) {
    return this.changes.answer((await this.sessions.require(req)).accountId, id, b?.answer);
  }
}

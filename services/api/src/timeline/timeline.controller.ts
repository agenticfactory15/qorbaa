import { Body, Controller, Delete, Get, Inject, Param, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { TimelineService } from './timeline.service';

@Controller('timeline')
export class TimelineController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(TimelineService) private readonly timeline: TimelineService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('shares') async cards(@Req() req: Request, @Query('before') before?: string) { return this.timeline.cards(await this.acc(req), before); }
  @Put('shares/:id') async audience(@Req() req: Request, @Param('id') id: string, @Body() b: { audience?: unknown }) { return this.timeline.setAudience(await this.acc(req), id, b?.audience); }
  @Delete('shares/:id') async withdraw(@Req() req: Request, @Param('id') id: string) { return this.timeline.withdraw(await this.acc(req), id); }
}

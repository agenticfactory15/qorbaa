import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { PushService } from './push.service';

@Controller()
export class PushController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(PushService) private readonly push: PushService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }
  @Get('push/config') config() { return this.push.config(); }
  @Post('push/subscribe') @HttpCode(200) async sub(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.push.subscribe(await this.acc(req), b ?? {}); }
  @Delete('push/subscribe') async unsub(@Req() req: Request, @Body() b: { endpoint?: unknown }) { return this.push.unsubscribe(await this.acc(req), b?.endpoint); }
  @Get('notifications/prefs') async prefs(@Req() req: Request) { return this.push.prefs(await this.acc(req)); }
  @Put('notifications/prefs') async setPref(@Req() req: Request, @Body() b: { category?: unknown; push?: unknown }) { return this.push.setPref(await this.acc(req), b?.category, b?.push); }
}

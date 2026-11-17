import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { MessagesService } from './messages.service';

type B = Record<string, unknown>;

/** D-124: conversations about one subject, and general needs. */
@Controller()
export class MessagesController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(MessagesService) private readonly m: MessagesService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('needs') async needs(@Req() req: Request) { return this.m.needs(await this.acc(req)); }
  @Post('needs') @HttpCode(200) async createNeed(@Req() req: Request, @Body() b: B) { return this.m.createNeed(await this.acc(req), b ?? {}); }
  @Post('needs/:id/close') @HttpCode(200) async closeNeed(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.m.closeNeed(await this.acc(req), id, b?.state); }

  @Get('threads') async list(@Req() req: Request) { return this.m.list(await this.acc(req)); }
  @Get('threads/unread') async unread(@Req() req: Request) { return this.m.unread(await this.acc(req)); }
  @Post('threads') @HttpCode(200) async open(@Req() req: Request, @Body() b: B) { return this.m.open(await this.acc(req), b ?? {}); }
  @Get('threads/:id') async messages(@Req() req: Request, @Param('id') id: string) { return this.m.messages(await this.acc(req), id); }
  @Post('threads/:id/messages') @HttpCode(200) async send(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.m.send(await this.acc(req), id, b?.body); }
  @Post('threads/:id/reveal') @HttpCode(200) async reveal(@Req() req: Request, @Param('id') id: string) { return this.m.reveal(await this.acc(req), id); }
}

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { InboxService } from '../inbox/inbox.service';
import { FeedService } from './feed.service';

@Controller()
export class FeedController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(FeedService) private readonly feed: FeedService, @Inject(InboxService) private readonly inbox: InboxService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('feed') async list(@Req() req: Request, @Query('tab') tab?: string, @Query('before') before?: string, @Query('scope') scope?: string) { return this.feed.feed(await this.acc(req), tab, before, scope); }
  @Get('feed/scopes') async scopes(@Req() req: Request) { return this.feed.scopes(await this.acc(req)); }
  @Get('posts/reach') async reach(@Req() req: Request) { return this.feed.reach(await this.acc(req)); }
  @Get('posts/consents') async consents(@Req() req: Request) { return this.feed.consentsFor(await this.acc(req)); }
  @Post('posts') @HttpCode(200) async create(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.feed.create(await this.acc(req), b ?? {}); }
  @Get('posts/:id') async get(@Req() req: Request, @Param('id') id: string) { return this.feed.get(await this.acc(req), id); }
  @Delete('posts/:id') async remove(@Req() req: Request, @Param('id') id: string) { await this.feed.remove(await this.acc(req), id); return { ok: true }; }
  @Post('posts/:id/consent') @HttpCode(200) async consent(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) { return this.feed.consent(await this.acc(req), id, b?.answer); }
  @Post('posts/:id/comments') @HttpCode(200) async comment(@Req() req: Request, @Param('id') id: string, @Body() b: { body?: unknown }) { return this.feed.comment(await this.acc(req), id, b?.body); }
  @Delete('comments/:id') async delComment(@Req() req: Request, @Param('id') id: string) { await this.feed.deleteComment(await this.acc(req), id); return { ok: true }; }
  @Post('posts/:id/like') @HttpCode(200) async like(@Req() req: Request, @Param('id') id: string) { return this.feed.toggle(await this.acc(req), id, 'like', true); }
  @Delete('posts/:id/like') async unlike(@Req() req: Request, @Param('id') id: string) { return this.feed.toggle(await this.acc(req), id, 'like', false); }
  @Post('posts/:id/save') @HttpCode(200) async save(@Req() req: Request, @Param('id') id: string) { return this.feed.toggle(await this.acc(req), id, 'save', true); }
  @Delete('posts/:id/save') async unsave(@Req() req: Request, @Param('id') id: string) { return this.feed.toggle(await this.acc(req), id, 'save', false); }

  @Get('inbox') async inboxList(@Req() req: Request) { return this.inbox.list(await this.acc(req)); }
  @Post('inbox/read') @HttpCode(200) async inboxRead(@Req() req: Request) { await this.inbox.markAllRead(await this.acc(req)); return { ok: true }; }
}

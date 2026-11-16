import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { PagesService } from './pages.service';

@Controller()
export class PagesController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(PagesService) private readonly pages: PagesService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('persons/:id/notes') async notes(@Req() req: Request, @Param('id') id: string) { return this.pages.notes(await this.acc(req), id); }
  @Post('persons/:id/notes') @HttpCode(200) async addNote(@Req() req: Request, @Param('id') id: string, @Body() b: { text?: unknown; sensitive?: unknown }) { return this.pages.addNote(await this.acc(req), id, b?.text, b?.sensitive); }
  @Delete('notes/:id') async delNote(@Req() req: Request, @Param('id') id: string) { await this.pages.deleteNote(await this.acc(req), id); return { ok: true }; }

  @Get('persons/:id/wafa') async wafa(@Req() req: Request, @Param('id') id: string) { return this.pages.wafa(await this.acc(req), id); }
  @Post('persons/:id/memories') @HttpCode(200) async addMemory(@Req() req: Request, @Param('id') id: string, @Body() b: { body?: unknown; share?: unknown }) { return this.pages.addMemory(await this.acc(req), id, b?.body, b?.share); }
  @Post('memories/:id/objection') @HttpCode(200) async object(@Req() req: Request, @Param('id') id: string, @Body() b: { reason?: unknown }) { return this.pages.object(await this.acc(req), id, b?.reason); }
  @Delete('memories/:id') async delMemory(@Req() req: Request, @Param('id') id: string) { await this.pages.removeMemory(await this.acc(req), id); return { ok: true }; }

  @Get('elders') async elders(@Req() req: Request, @Query('min') min?: string) { return this.pages.elders(await this.acc(req), min); }
  @Get('persons/:id/lineage-card') async card(@Req() req: Request, @Param('id') id: string) { return this.pages.lineageCard(await this.acc(req), id); }

  @Get('groups/mine') async mine(@Req() req: Request) { return this.pages.myGroups(await this.acc(req)); }
  @Get('groups/:id') async group(@Req() req: Request, @Param('id') id: string) { return this.pages.familyPage(await this.acc(req), id); }
  @Put('groups/:id/tribe') async tribe(@Req() req: Request, @Param('id') id: string, @Body() b: { name?: unknown }) { return this.pages.setTribe(await this.acc(req), id, b?.name); }
  @Get('groups/:id/history') async history(@Req() req: Request, @Param('id') id: string) { return this.pages.history(await this.acc(req), id); }
  @Get('groups/:id/revisions/:rev') async revision(@Req() req: Request, @Param('id') id: string, @Param('rev') rev: string) { return this.pages.revision(await this.acc(req), id, rev); }
  @Post('groups/:id/revert') @HttpCode(200) async revert(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.pages.revert(await this.acc(req), id, b?.revisionId, b?.reason); }
  @Get('sources') async sources(@Req() req: Request) { await this.acc(req); return this.pages.sources(); }
  @Put('groups/:id/about') async about(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.pages.editAbout(await this.acc(req), id, b ?? {}); }
}

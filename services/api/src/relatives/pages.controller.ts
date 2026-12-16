import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { PagesService } from './pages.service';
import { FamilyHistoryService } from './history.service';

@Controller()
export class PagesController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(PagesService) private readonly pages: PagesService, @Inject(FamilyHistoryService) private readonly famHistory: FamilyHistoryService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('persons/:id/notes') async notes(@Req() req: Request, @Param('id') id: string) { return this.pages.notes(await this.acc(req), id); }
  @Post('persons/:id/notes') @HttpCode(200) async addNote(@Req() req: Request, @Param('id') id: string, @Body() b: { text?: unknown; sensitive?: unknown }) { return this.pages.addNote(await this.acc(req), id, b?.text, b?.sensitive); }
  @Delete('notes/:id') async delNote(@Req() req: Request, @Param('id') id: string) { await this.pages.deleteNote(await this.acc(req), id); return { ok: true }; }

  @Get('persons/:id/wafa') async wafa(@Req() req: Request, @Param('id') id: string) { return this.pages.wafa(await this.acc(req), id); }
  @Post('persons/:id/memories') @HttpCode(200) async addMemory(@Req() req: Request, @Param('id') id: string, @Body() b: { body?: unknown; share?: unknown }) { return this.pages.addMemory(await this.acc(req), id, b?.body, b?.share); }
  @Post('memories/:id/objection') @HttpCode(200) async object(@Req() req: Request, @Param('id') id: string, @Body() b: { reason?: unknown }) { return this.pages.object(await this.acc(req), id, b?.reason); }
  @Delete('memories/:id') async delMemory(@Req() req: Request, @Param('id') id: string) { await this.pages.removeMemory(await this.acc(req), id); return { ok: true }; }

  @Get('elders') async elders(@Req() req: Request, @Query('min') min?: string) { return this.pages.elders(await this.acc(req), min); }
  @Post('persons/:id/lineage-card/link') @HttpCode(200) async shareCard(@Req() req: Request, @Param('id') id: string) { return this.pages.shareCard(await this.acc(req), id); }
  // Public, no sign-in: the card's QR code and shared link (owner's note 2026-11-24).
  @Get('public/cards/:token') async publicCard(@Param('token') token: string) { return this.pages.publicCard(token); }
  @Get('persons/:id/lineage-card') async card(@Req() req: Request, @Param('id') id: string) { return this.pages.lineageCard(await this.acc(req), id); }

  @Get('groups/mine') async mine(@Req() req: Request) { return this.pages.myGroups(await this.acc(req)); }
  @Get('relatives/close') async close(@Req() req: Request) { return this.pages.closeRelatives(await this.acc(req)); }
  @Get('persons/:id/bio') async bio(@Req() req: Request, @Param('id') id: string) { return this.pages.bio(await this.acc(req), id); }
  @Put('persons/:id/bio') async editBio(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.pages.editBio(await this.acc(req), id, b ?? {}); }
  @Get('persons/:id/bio/history') async bioHistory(@Req() req: Request, @Param('id') id: string) { return this.pages.bioHistory(await this.acc(req), id); }
  @Get('persons/:id/descendants') async desc(@Req() req: Request, @Param('id') id: string) { return this.pages.descendantStats(await this.acc(req), id); }
  @Get('groups/:id/chat') async chat(@Req() req: Request, @Param('id') id: string) { return this.pages.chatLinks(await this.acc(req), id); }
  @Put('groups/:id/chat') async setChat(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.pages.setChatLink(await this.acc(req), id, b ?? {}); }
  @Get('groups/:id/bios') async bios(@Req() req: Request, @Param('id') id: string) { return this.pages.familyBios(await this.acc(req), id); }
  @Get('groups/:id/in-laws') async inLaws(@Req() req: Request, @Param('id') id: string) { return this.pages.inLaws(await this.acc(req), id); }
  @Get('groups/:id/stats') async stats(@Req() req: Request, @Param('id') id: string) { return this.pages.familyStats(await this.acc(req), id); }
  @Get('groups/:id') async group(@Req() req: Request, @Param('id') id: string) { return this.pages.familyPage(await this.acc(req), id); }
  @Put('groups/:id/tribe') async tribe(@Req() req: Request, @Param('id') id: string, @Body() b: { name?: unknown }) { return this.pages.setTribe(await this.acc(req), id, b?.name); }
  // D-118 §5: family history events.
  @Get('groups/:id/events') async events(@Req() req: Request, @Param('id') id: string) { return this.famHistory.list(await this.acc(req), id); }
  @Post('groups/:id/events') @HttpCode(200) async addEvent(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.famHistory.add(await this.acc(req), id, b ?? {}); }
  @Put('groups/:id/events/:ev') async editEvent(@Req() req: Request, @Param('id') id: string, @Param('ev') ev: string, @Body() b: Record<string, unknown>) { return this.famHistory.edit(await this.acc(req), id, ev, b ?? {}); }
  @Get('groups/:id/events/:ev/versions') async eventVersions(@Req() req: Request, @Param('id') id: string, @Param('ev') ev: string) { return this.famHistory.versions(await this.acc(req), id, ev); }
  @Post('groups/:id/events/:ev/remove') @HttpCode(200) async removeEvent(@Req() req: Request, @Param('id') id: string, @Param('ev') ev: string, @Body() b: Record<string, unknown>) { return this.famHistory.remove(await this.acc(req), id, ev, b?.reason); }
  @Get('groups/:id/history') async history(@Req() req: Request, @Param('id') id: string) { return this.pages.history(await this.acc(req), id); }
  @Get('groups/:id/revisions/:rev') async revision(@Req() req: Request, @Param('id') id: string, @Param('rev') rev: string) { return this.pages.revision(await this.acc(req), id, rev); }
  @Post('groups/:id/revert') @HttpCode(200) async revert(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.pages.revert(await this.acc(req), id, b?.revisionId, b?.reason); }
  @Get('sources') async sources(@Req() req: Request) { await this.acc(req); return this.pages.sources(); }
  @Put('groups/:id/about') async about(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.pages.editAbout(await this.acc(req), id, b ?? {}); }
}

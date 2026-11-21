import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { GamesService } from './games.service';

@Controller('games')
export class GamesController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(GamesService) private readonly games: GamesService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get() async summary(@Req() req: Request) { return this.games.summary(await this.acc(req)); }
  @Get('abilities') async abilities(@Req() req: Request) { return this.games.abilities(await this.acc(req)); }
  @Get('champions') async champions(@Req() req: Request) { return this.games.champions(await this.acc(req)); }
  @Get('relatives') async relatives(@Req() req: Request) { return this.games.relatives(await this.acc(req)); }
  @Post('relatives/search') @HttpCode(200) async searchRelatives(@Req() req: Request, @Body() b: { query?: unknown }) {
    return this.games.relatives(await this.acc(req), b?.query);
  }
  @Post('rounds') @HttpCode(200) async submit(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.games.submit(await this.acc(req), b ?? {}); }
  @Put('settings') async settings(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.games.updateSettings(await this.acc(req), b ?? {}); }
  @Post('challenges') @HttpCode(200) async challenge(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.games.challenge(await this.acc(req), b ?? {}); }
  @Post('challenges/:id/start') @HttpCode(200) async startChallenge(@Req() req: Request, @Param('id') id: string) { return this.games.startChallenge(await this.acc(req), id); }
  @Get('challenges/:id') async challengeView(@Req() req: Request, @Param('id') id: string) { return this.games.challengeView(await this.acc(req), id); }
  @Post('congrats') @HttpCode(200) async congrats(@Req() req: Request, @Body() b: { personId?: unknown }) { return this.games.congrats(await this.acc(req), b?.personId); }

  // Guest play from a WhatsApp challenge: no session (D-117). The token is the challenge's own link.
  @Get('guest/:token') async guest(@Param('token') t: string) { return this.games.guestView(t); }
  @Post('guest/:token/round') @HttpCode(200) async guestRound(@Param('token') t: string, @Body() b: Record<string, unknown>, @Req() req: Request) { return this.games.guestRound(t, b ?? {}, req.ip ?? 'unknown'); }
  @Post('guest/:token/start') @HttpCode(200) async guestStart(@Param('token') t: string) { return this.games.startGuestChallenge(t); }
  @Post('guest/:token/invite') @HttpCode(200) async guestInvite(@Param('token') t: string) { return this.games.guestInvite(t); }
}

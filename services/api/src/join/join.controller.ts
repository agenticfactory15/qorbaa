import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { deviceLabel, setSessionCookie } from '../identity/session';
import { SessionsService } from '../identity/sessions.service';
import { JoinService } from './join.service';

const ip = (req: Request) => req.ip ?? 'unknown';

@Controller()
export class JoinController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(JoinService) private readonly join: JoinService) {}

  @Post('family/share') @HttpCode(200) async share(@Req() req: Request) { return this.join.share((await this.sessions.require(req)).accountId); }
  @Get('join/families') async families(@Req() req: Request, @Query('name') name: string) { return this.join.families(ip(req), name); }
  @Get('join/tribes') async tribes(@Req() req: Request, @Query('q') q: string) { return this.join.tribes(ip(req), q); }
  @Get('join/link/:token') async link(@Param('token') token: string) { return this.join.linkInfo(token); }
  @Post('join/match') @HttpCode(200) async match(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.join.match(ip(req), b ?? {}); }

  @Post('join/claim') @HttpCode(200)
  async claim(@Req() req: Request, @Body() b: Record<string, unknown>) {
    const s = await this.sessions.current(req);
    return this.join.beginClaim(s?.accountId ?? null, ip(req), b ?? {}, false);
  }

  @Post('join/claim-child') @HttpCode(200)
  async claimChild(@Req() req: Request, @Body() b: Record<string, unknown>) {
    const s = await this.sessions.current(req);
    return this.join.beginClaim(s?.accountId ?? null, ip(req), b ?? {}, true);
  }

  @Post('join/answer') @HttpCode(200)
  async answer(@Req() req: Request, @Body() b: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const s = await this.sessions.current(req);
    const r = await this.join.answerClaim(s?.accountId ?? null, ip(req), deviceLabel(req), b ?? {});
    if (r.sessionToken) setSessionCookie(res, r.sessionToken);
    return r.result;
  }

  @Post('join/start') @HttpCode(200)
  async start(@Req() req: Request, @Body() b: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const s = await this.sessions.current(req);
    const r = await this.join.start(s?.accountId ?? null, ip(req), deviceLabel(req), b ?? {});
    if (r.sessionToken) setSessionCookie(res, r.sessionToken);
    return { ok: true };
  }

  @Get('join/merge-hint') async mergeHint(@Req() req: Request) { return this.join.mergeHint((await this.sessions.require(req)).accountId); }
  @Get('join/status') async status(@Req() req: Request) { return this.join.status((await this.sessions.require(req)).accountId); }
  @Get('claims/pending') async pending(@Req() req: Request) { return this.join.pending((await this.sessions.require(req)).accountId); }
  @Post('claims/:id/vote') @HttpCode(200) async vote(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) {
    return this.join.vote((await this.sessions.require(req)).accountId, id, b?.answer);
  }
}

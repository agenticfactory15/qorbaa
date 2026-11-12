import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { InvitesService } from './invites.service';

export const SESSION_COOKIE = 'qurba_session';

@Controller('invites')
export class InvitesController {
  // Explicit @Inject: the test runner (esbuild) does not emit decorator metadata.
  constructor(@Inject(InvitesService) private readonly invites: InvitesService) {}

  @Get(':token')
  async get(@Param('token') token: string) {
    const v = await this.invites.get(token);
    if (!v) throw new NotFoundException();
    return v;
  }

  @Post(':token/verify')
  @HttpCode(200)
  async verify(@Param('token') token: string, @Body() body: { fatherName?: unknown }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const fatherName = typeof body?.fatherName === 'string' ? body.fatherName.slice(0, 80) : '';
    const r = await this.invites.verify(token, fatherName, req.get('user-agent')?.slice(0, 120) ?? null);
    if (!r) throw new NotFoundException();
    if (r.verified) {
      res.cookie(SESSION_COOKIE, r.sessionToken, {
        httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 400 * 24 * 3600 * 1000,
      });
    }
    return { verified: r.verified, ...r.view };
  }

  @Post(':token/not-me')
  @HttpCode(200)
  async notMe(@Param('token') token: string) {
    const v = await this.invites.notMe(token);
    if (!v) throw new NotFoundException();
    return v;
  }
}

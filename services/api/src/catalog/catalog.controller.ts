import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { CatalogService } from './catalog.service';

@Controller('catalog')
export class CatalogController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(CatalogService) private readonly catalog: CatalogService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('tribes') async tribes(@Req() req: Request) { return this.catalog.tribes(await this.acc(req)); }
  @Get('entities/:id') async entity(@Req() req: Request, @Param('id') id: string) { return this.catalog.entity(await this.acc(req), id); }
  @Post('assertions/:id/review') @HttpCode(200) async review(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.catalog.review(await this.acc(req), id, b ?? {}); }
  @Post('entities/:id/link') @HttpCode(200) async link(@Req() req: Request, @Param('id') id: string, @Body() b: { groupId?: unknown }) { return this.catalog.link(await this.acc(req), id, b?.groupId); }
}

import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { TreeService } from './tree.service';

@Controller('tree')
export class TreeController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(TreeService) private readonly tree: TreeService) {}
  @Get('recent') async recent(@Req() req: Request) { return this.tree.recent((await this.sessions.require(req)).accountId); }
  @Get('search') async search(@Req() req: Request, @Query('q') q: string, @Query('gender') gender?: string) { return this.tree.search((await this.sessions.require(req)).accountId, q, gender); }
  @Get('branch/:id') async branch(@Req() req: Request, @Param('id') id: string, @Query('up') up?: string) { return this.tree.branch((await this.sessions.require(req)).accountId, id, up); }
  @Get('print/:id') async print(@Req() req: Request, @Param('id') id: string, @Query('gens') gens?: string, @Query('women') women?: string) { return this.tree.printData((await this.sessions.require(req)).accountId, id, gens, women); }
  @Get('kin/:id') async kinOf(@Req() req: Request, @Param('id') id: string) { return this.tree.relativesOf((await this.sessions.require(req)).accountId, id); }
  @Get('family-focus/:id') async linkedFocus(@Req() req: Request, @Param('id') id: string) {
    return this.tree.linkedFocus((await this.sessions.require(req)).accountId, id);
  }
  @Get('focus/:id') async focus(@Req() req: Request, @Param('id') id: string) { return this.tree.focus((await this.sessions.require(req)).accountId, id); }
}

import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { GatheringsService } from './gatherings.service';

type B = Record<string, unknown>;

/** Family gatherings (#30, D-118 §2). */
@Controller('gatherings')
export class GatheringsController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(GatheringsService) private readonly g: GatheringsService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get() async list(@Req() req: Request) { return this.g.list(await this.acc(req)); }
  @Get('summary') async summary(@Req() req: Request) { return this.g.summary(await this.acc(req)); }
  @Post('options') @HttpCode(200) async options(@Req() req: Request, @Body() b: B) { return this.g.options(await this.acc(req), b ?? {}); }
  @Get('common/:personId') async common(@Req() req: Request, @Param('personId') p: string) { return this.g.commonGrandfather(await this.acc(req), p); }
  @Post() @HttpCode(200) async create(@Req() req: Request, @Body() b: B) { return this.g.create(await this.acc(req), b ?? {}); }
  @Get(':id') async view(@Req() req: Request, @Param('id') id: string) { return this.g.view(await this.acc(req), id); }
  @Put(':id/answers') async answer(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.g.answer(await this.acc(req), id, b ?? {}); }
  @Delete(':id/answers') async withdraw(@Req() req: Request, @Param('id') id: string) { return this.g.withdraw(await this.acc(req), id); }
  @Post(':id/confirm') @HttpCode(200) async confirm(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.g.confirm(await this.acc(req), id, b ?? {}); }
  @Post(':id/cancel') @HttpCode(200) async cancel(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.g.cancel(await this.acc(req), id, b?.reason); }
  @Post(':id/done') @HttpCode(200) async done(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.g.done(await this.acc(req), id, b ?? {}); }
}

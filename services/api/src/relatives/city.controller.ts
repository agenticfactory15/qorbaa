import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { CityService } from './city.service';

/** «أقاربي في مدينة» (D-118 §6). */
@Controller('relatives')
export class CityController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(CityService) private readonly city: CityService) {}
  @Get('cities') async cities(@Req() req: Request) { return this.city.cities((await this.sessions.require(req)).accountId); }
  @Get('city') async inCity(@Req() req: Request, @Query('name') name: string) { return this.city.inCity((await this.sessions.require(req)).accountId, name); }
}

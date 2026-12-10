import { Body, Controller, Get, HttpCode, Inject, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { listCountries, searchCities } from '../locations/catalog';
import { ProfileService } from './profile.service';

type B = Record<string, unknown> | undefined;

@Controller('profile')
export class ProfileController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(ProfileService) private readonly profile: ProfileService) {}

  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get() async get(@Req() req: Request) { return this.profile.view(await this.acc(req)); }
  @Put('name-details') async nameDetails(@Req() req: Request, @Body() b: B) { return this.profile.setNameDetails(await this.acc(req), b?.nickname, b?.kunya); }
  @Put('birth') async birth(@Req() req: Request, @Body() b: B) { return this.profile.setBirth(await this.acc(req), b?.calendar, b?.year); }
  @Put('city') async city(@Req() req: Request, @Body() b: B) { return this.profile.setCity(await this.acc(req), b?.cityId, b?.city, b?.audience); }
  @Get('locations/countries') async countries(@Req() req: Request) {
    await this.acc(req);
    return listCountries();
  }
  @Get('locations/cities') async cities(@Req() req: Request, @Query('country') country: string, @Query('q') q: string) {
    await this.acc(req);
    return searchCities(country, q);
  }
  @Put('phone') async phone(@Req() req: Request, @Body() b: B) { return this.profile.setPhone(await this.acc(req), b?.phone, b?.audience); }
  @Put('audience') async audience(@Req() req: Request, @Body() b: B) { return this.profile.setAudience(await this.acc(req), b?.field, b?.audience); }
  @Put('declarations') async declare(@Req() req: Request, @Body() b: B) { return this.profile.declare(await this.acc(req), b?.category, b?.state); }
  @Post('kin/preview') @HttpCode(200) async previewKin(@Req() req: Request, @Body() b: B) { return this.profile.previewKin(await this.acc(req), b?.kind, b?.name, b?.alive); }
  @Post('kin') @HttpCode(200) async kin(@Req() req: Request, @Body() b: B) { return this.profile.saveKin(await this.acc(req), b ?? {}); }
}

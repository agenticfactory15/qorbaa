import { Body, Controller, Get, Inject, Param, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { ProfileService } from './profile.service';

@Controller('reminders')
export class RemindersController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(ProfileService) private readonly profile: ProfileService,
  ) {}

  @Get()
  async list(@Req() req: Request) {
    return this.profile.reminders((await this.sessions.require(req)).accountId);
  }

  @Put(':key')
  async setState(@Req() req: Request, @Param('key') key: string, @Body() body: Record<string, unknown> | undefined) {
    return this.profile.setReminderState((await this.sessions.require(req)).accountId, key, body?.state);
  }
}

import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { ProfileService } from './profile.service';

/** «مراجعة حالة الأقارب»: GET /api/persons/life-review. Answers are saved through PUT /api/persons/:id/facts. */
@Controller('persons')
export class LifeReviewController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(ProfileService) private readonly profile: ProfileService,
  ) {}

  @Get('life-review')
  async list(@Req() req: Request) {
    return this.profile.lifeReview((await this.sessions.require(req)).accountId);
  }
}

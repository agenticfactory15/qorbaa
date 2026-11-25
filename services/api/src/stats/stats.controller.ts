import { Controller, Get, Inject } from '@nestjs/common';
import { StatsService } from './stats.service';

@Controller()
export class StatsController {
  constructor(@Inject(StatsService) private readonly stats: StatsService) {}

  // Public, no sign-in (like the public card): a single number, cached for ten minutes.
  @Get('public/stats') async people() { return this.stats.people(); }
}

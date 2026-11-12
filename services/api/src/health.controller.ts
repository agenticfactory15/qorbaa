import { Controller, Get } from '@nestjs/common';

// Liveness for the baseline operations layer (AGENT-OPS.md §2). Carries no personal data.
@Controller()
export class HealthController {
  @Get('healthz')
  health() {
    return { status: 'ok', service: 'qurba-api', time: new Date().toISOString() };
  }
}

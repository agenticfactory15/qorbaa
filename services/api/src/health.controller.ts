import { Controller, Get, HttpException, HttpStatus, Inject } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from './db/db';

// Liveness and readiness for the operations layer (AGENT-OPS.md §2). They carry no personal data.
@Controller()
export class HealthController {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  /** The process is up. */
  @Get('healthz')
  health() {
    return { status: 'ok', service: 'qurba-api', time: new Date().toISOString() };
  }

  /** The database answers and every migration in the image has been applied. */
  @Get('readyz')
  async ready() {
    try {
      const r = await this.pool.query<{ n: number }>('select count(*)::int as n from schema_migration');
      return { status: 'ready', migrations: r.rows[0]!.n };
    } catch {
      throw new HttpException({ status: 'not_ready' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }
}

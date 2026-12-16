import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import type { Pool } from 'pg';
import { createPool, PG } from './db';
import { startAnalytics, stopAnalytics } from '../analytics/analytics';
import { flushLogs } from '../observability/log';

@Global()
@Module({ providers: [{ provide: PG, useFactory: () => createPool() }], exports: [PG] })
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(PG) private readonly pool: Pool) { startAnalytics(pool); }
  async onApplicationShutdown() { await flushLogs(); await stopAnalytics(); await this.pool.end(); }
}

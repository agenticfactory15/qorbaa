import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import type { Pool } from 'pg';
import { createPool, PG } from './db';

@Global()
@Module({ providers: [{ provide: PG, useFactory: () => createPool() }], exports: [PG] })
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(PG) private readonly pool: Pool) {}
  async onApplicationShutdown() { await this.pool.end(); }
}

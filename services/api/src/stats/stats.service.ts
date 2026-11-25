import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG } from '../db/db';

/** The cache lifetime of the public count (ten minutes): it is a headline number, not a live report. */
export const PEOPLE_TTL_MS = 10 * 60_000;

// «في قُربى اليوم N فردًا» on public pages (owner's request). Only a count: no names, no ids, no tree is read.
@Injectable()
export class StatsService {
  private cache: { value: number; at: number } | null = null;

  constructor(@Inject(PG) private readonly pool: Pool) {}

  /** Every person not removed, across all trees, cached in memory for ten minutes per API process. */
  async people(): Promise<{ people: number }> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < PEOPLE_TTL_MS) return { people: this.cache.value };
    const r = await this.pool.query<{ n: number }>('select count(*)::int as n from person where removed_at is null');
    const value = r.rows[0]!.n;
    this.cache = { value, at: now };
    return { people: value };
  }
}

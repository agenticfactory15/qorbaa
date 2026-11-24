import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { GedcomRefused } from '@qurba/gedcom';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { RateLimiter, type Limit } from '../identity/rate-limit';
import { readFamilySlug } from '../join/family';
import { readFamilyPrivacy } from '../policy/family-privacy';
import { RolesService } from '../roles/roles.service';
import { foundingImport, foundingPlan, foundingStage, foundingStaged, foundingStageDiscard, FoundingStageError, foundingStageImport, foundingStagePeople } from './founding';
import { readBody } from './imports.controller';
import { TableRefused } from './table';

const LIMIT: Limit = { bucket: 'imports:founding', max: 12, windowMinutes: 60 };

function metadata(value: string | undefined, commit: boolean) {
  let data: { family?: unknown; tribe?: unknown; noTribe?: unknown; fileName?: unknown; encodingConfirmed?: unknown; sha256?: unknown; privacy?: unknown; inviteSlug?: unknown };
  try {
    data = JSON.parse(decodeURIComponent(value ?? ''));
    if (!data || typeof data !== 'object') throw new Error();
  } catch {
    throw new BadRequestException({ error: 'import_details_invalid' });
  }
  const name = (x: unknown) => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
  const family = name(data.family), tribe = name(data.tribe);
  if (!family || (!tribe && data.noTribe !== true)) throw new BadRequestException({ error: 'import_details_invalid' });
  if (commit && (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256))) {
    throw new BadRequestException({ error: 'preview_required' });
  }
  return { family, tribe: tribe || null, inviteSlug: data.inviteSlug === undefined ? undefined : readFamilySlug(data.inviteSlug), privacy: data.privacy === undefined ? undefined : readFamilyPrivacy(data.privacy), fileName: typeof data.fileName === 'string' ? data.fileName.slice(0, 120) : null,
    encodingConfirmed: data.encodingConfirmed === true, expectedHash: commit ? data.sha256 as string : undefined };
}

@Controller('imports/founding/family')
export class FoundingController {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(RolesService) private readonly roles: RolesService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  @Post(':operation') @HttpCode(200)
  async importFamily(@Req() req: Request, @Param('operation') operation: string) {
    const adminId = await this.roles.requireAdmin(req);
    if (operation !== 'preview' && operation !== 'commit') throw new BadRequestException({ error: 'import_operation_invalid' });
    const commit = operation === 'commit';
    const { family, privacy, inviteSlug, ...options } = metadata(req.get('x-qorbaa-import'), commit);
    await this.limits.consume(LIMIT, adminId);
    try {
      return await foundingImport(this.pool, await readBody(req), {
        ...options, family: { name: family, adminId, privacy, inviteSlug }, mode: commit ? 'commit' : 'trial',
      });
    } catch (e) {
      if (e instanceof GedcomRefused) throw new BadRequestException({ error: `gedcom_${e.code}`, message: e.message });
      if (e instanceof TableRefused) throw new BadRequestException({ error: e.code, message: e.message, problems: e.problems });
      throw e;
    }
  }
}

/**
 * Owner's note of 2026-11-24: the platform admin's import offers what a member's import offers. The file is kept while he
 * decides (one at a time), then tried and committed with his answers. Same admin check, step-up and hourly limit.
 */
@Controller('imports/founding/stage')
export class FoundingStageController {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(RolesService) private readonly roles: RolesService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e) {
      if (e instanceof FoundingStageError) throw e.code === 'not_found' ? new NotFoundException({ error: 'not_found' }) : new ConflictException({ error: e.code });
      if (e instanceof GedcomRefused) throw new BadRequestException({ error: `gedcom_${e.code}`, message: e.message });
      if (e instanceof TableRefused) throw new BadRequestException({ error: e.code, message: e.message, problems: e.problems });
      throw e;
    }
  }

  @Post() @HttpCode(200)
  async stage(@Req() req: Request) {
    const adminId = await this.roles.requireAdmin(req);
    await this.limits.consume(LIMIT, adminId);
    const name = typeof req.query.name === 'string' ? req.query.name.slice(0, 120) : null;
    return this.guard(async () => foundingStage(this.pool, adminId, await readBody(req), name));
  }
  @Get(':id') async get(@Req() req: Request, @Param('id') id: string) {
    const adminId = await this.roles.requireAdmin(req);
    return this.guard(() => foundingStaged(this.pool, adminId, id));
  }
  @Get(':id/people') async people(@Req() req: Request, @Param('id') id: string, @Query('q') q: string) {
    const adminId = await this.roles.requireAdmin(req);
    return this.guard(() => foundingStagePeople(this.pool, adminId, id, q));
  }
  @Post(':id/plan') @HttpCode(200) async plan(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const adminId = await this.roles.requireAdmin(req);
    return this.guard(() => foundingPlan(this.pool, adminId, id, b ?? {}));
  }
  /** `trial` writes, reconciles and rolls back; `commit` keeps it only on a 100 % match (as before). */
  @Post(':id/:operation') @HttpCode(200) async run(@Req() req: Request, @Param('id') id: string, @Param('operation') operation: string, @Body() b: Record<string, unknown>) {
    const adminId = await this.roles.requireAdmin(req);
    if (operation !== 'trial' && operation !== 'commit') throw new BadRequestException({ error: 'import_operation_invalid' });
    const { family, privacy, inviteSlug, tribe, encodingConfirmed } = metadata(encodeURIComponent(JSON.stringify(b ?? {})), false);
    await this.limits.consume(LIMIT, adminId);
    return this.guard(() => foundingStageImport(this.pool, adminId, id, b ?? {}, {
      mode: operation, encodingConfirmed, tribe, family: { name: family, adminId, privacy, inviteSlug },
    }));
  }
  @Delete(':id') async discard(@Req() req: Request, @Param('id') id: string) {
    const adminId = await this.roles.requireAdmin(req);
    return this.guard(() => foundingStageDiscard(this.pool, adminId, id));
  }
}

import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { RolesService } from '../roles/roles.service';
import { PushService } from './push.service';
import { backupStatus } from '../ops/ops';
import { PG } from '../db/db';
import type { Pool } from 'pg';
import { publishedHost, requestOrigin } from '../family-apps/host';

@Controller()
export class PushController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(PushService) private readonly push: PushService, @Inject(RolesService) private readonly roles: RolesService, @Inject(PG) private readonly pool: Pool) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }
  @Get('push/config') config() { return this.push.config(); }
  @Post('push/subscribe') @HttpCode(200)
  async sub(@Req() req: Request, @Body() body: Record<string, unknown>) {
    const session = await this.sessions.require(req);
    const host = await publishedHost(this.pool, requestOrigin(req));
    return this.push.subscribe(session.accountId, body ?? {}, { appId: host?.id ?? null, sessionId: session.sessionId });
  }
  @Post('push/onboarding-exception') @HttpCode(200) async onboardingException(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.push.recordOnboardingException(await this.acc(req), b ?? {}); }
  @Delete('push/subscribe') async unsub(@Req() req: Request, @Body() b: { endpoint?: unknown }) { return this.push.unsubscribe(await this.acc(req), b?.endpoint); }
  @Post('push/test') @HttpCode(200) async test(@Req() req: Request) {
    const accountId = await this.acc(req);
    const host = await publishedHost(this.pool, requestOrigin(req));
    return this.push.test(accountId, Date.now(), host?.id ?? null);
  }
  // #81: the platform admin's view of backups and restore tests, from what the jobs recorded.
  @Get('admin/backups') async backups(@Req() req: Request) { await this.roles.requireAdmin(req); return backupStatus(this.pool); }
  @Get('admin/push') async adoption(@Req() req: Request) { await this.roles.requireAdmin(req); return this.push.adoption(); }
  @Get('notifications/prefs') async prefs(@Req() req: Request) { return this.push.prefs(await this.acc(req)); }
  @Put('notifications/prefs') async setPref(@Req() req: Request, @Body() b: { category?: unknown; push?: unknown }) { return this.push.setPref(await this.acc(req), b?.category, b?.push); }
}

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { RolesService } from '../roles/roles.service';
import { FamilyAppsService } from './family-apps.service';

@Controller()
export class FamilyAppsController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RolesService) private readonly roles: RolesService,
    @Inject(FamilyAppsService) private readonly apps: FamilyAppsService,
  ) {}

  @Get('family-apps/by-host')
  async byHost(@Req() req: Request) {
    return this.apps.byHost(req);
  }

  @Get('family-apps/:id/icon/:spec')
  async icon(@Param('id') id: string, @Param('spec') spec: string, @Res() res: Response) {
    const icon = await this.apps.iconPng(id, spec);
    res.setHeader('content-type', icon.type);
    res.setHeader('cache-control', 'public, max-age=300');
    res.send(icon.buf);
  }

  @Post('family-apps/:id/signal')
  @HttpCode(200)
  async signal(@Req() req: Request, @Param('id') id: string, @Body() body: Record<string, unknown> | undefined) {
    const s = await this.sessions.require(req);
    return this.apps.recordSignal(id, s.accountId, body?.signal);
  }

  @Get('join/eligibility')
  async eligibility(@Req() req: Request) {
    const s = await this.sessions.require(req);
    return this.apps.eligibility(s.accountId);
  }

  @Put('account/selected-app')
  async selectedApp(@Req() req: Request, @Body() body: Record<string, unknown> | undefined) {
    const s = await this.sessions.require(req);
    return this.apps.selectPrimaryApp(s.accountId, body?.appId ?? null);
  }

  @Get('family-apps/:groupId/family')
  async appFamily(@Req() req: Request, @Param('groupId') groupId: string) {
    const s = await this.sessions.require(req);
    return this.apps.appFamily(s.accountId, groupId);
  }

  @Get('family-apps/:groupId/draft')
  async getDraft(@Req() req: Request, @Param('groupId') groupId: string, @Res() res: Response) {
    const s = await this.sessions.require(req);
    // Nest's default adapter sends a bare null as an empty response. Keep the
    // nullable JSON contract explicit for an authorized family's first app.
    return res.json(await this.apps.getDraft(s.accountId, groupId));
  }

  @Put('family-apps/:groupId/draft')
  async saveDraft(@Req() req: Request, @Param('groupId') groupId: string, @Body() body: Record<string, unknown> | undefined) {
    const s = await this.sessions.require(req);
    return this.apps.saveDraft(s.accountId, groupId, body ?? {});
  }

  @Post('family-apps/:groupId/publish')
  @HttpCode(200)
  async publish(@Req() req: Request, @Param('groupId') groupId: string) {
    const s = await this.sessions.require(req);
    return this.apps.publish(s.accountId, groupId);
  }

  @Get('family-apps/:groupId/revisions')
  async revisions(@Req() req: Request, @Param('groupId') groupId: string) {
    const s = await this.sessions.require(req);
    return this.apps.revisions(s.accountId, groupId);
  }

  @Post('family-apps/:groupId/rollback/:version')
  @HttpCode(200)
  async rollback(@Req() req: Request, @Param('groupId') groupId: string, @Param('version') version: string) {
    const s = await this.sessions.require(req);
    return this.apps.rollback(s.accountId, groupId, Number(version));
  }

  @Get('family-apps/:groupId/announcements')
  async listAnnouncements(@Req() req: Request, @Param('groupId') groupId: string) {
    const s = await this.sessions.require(req);
    return this.apps.listAnnouncements(s.accountId, groupId);
  }

  @Post('family-apps/:groupId/announcements')
  @HttpCode(201)
  async createAnnouncement(@Req() req: Request, @Param('groupId') groupId: string, @Body() body: Record<string, unknown> | undefined) {
    const s = await this.sessions.require(req);
    return this.apps.createAnnouncement(s.accountId, groupId, body?.body);
  }

  @Post('family-apps/:id/metric')
  @HttpCode(200)
  async recordMetric(@Req() req: Request, @Param('id') id: string, @Body() body: Record<string, unknown> | undefined) {
    return this.apps.recordMetric(req, id, body?.kind);
  }

  @Get('family-apps/:groupId/analytics')
  async analytics(@Req() req: Request, @Param('groupId') groupId: string) {
    const s = await this.sessions.require(req);
    return this.apps.getAnalytics(s.accountId, groupId);
  }

  @Put('admin/family-apps/:appId/entitlement')
  @HttpCode(200)
  async adminSetEntitlement(@Req() req: Request, @Param('appId') appId: string, @Body() body: Record<string, unknown> | undefined) {
    const adminAccountId = await this.roles.requireAdmin(req);
    return this.apps.adminSetEntitlement(adminAccountId, appId, body ?? {});
  }
}

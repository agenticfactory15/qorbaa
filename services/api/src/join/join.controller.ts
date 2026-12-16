import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { deviceLabel, setSessionCookie } from '../identity/session';
import { SessionsService } from '../identity/sessions.service';
import { JoinService } from './join.service';
import { previewHtml } from './link-preview';
import { requestOrigin } from '../family-apps/host';
import { RolesService } from '../roles/roles.service';

const ip = (req: Request) => req.ip ?? 'unknown';

@Controller()
export class JoinController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(JoinService) private readonly join: JoinService, @Inject(RolesService) private readonly roles: RolesService) {}

  @Post('family/share') @HttpCode(200)
  async share(@Req() req: Request, @Body() body?: { slug?: unknown; aboutRevision?: unknown }) {
    const { accountId } = await this.sessions.require(req);
    return this.join.saveFamilyInvite(accountId, body?.slug, body?.aboutRevision);
  }
  /** D-291: revoke the family link (all its names) and issue a new one. */
  @Post('family/share/revoke') @HttpCode(200)
  async revoke(@Req() req: Request) { return this.join.revokeFamilyInvite((await this.sessions.require(req)).accountId); }
  @Post('admin/families/:id/invite/revoke') @HttpCode(200)
  async adminRevoke(@Req() req: Request, @Param('id') id: string) { return this.join.revokeFamilyInvite(await this.roles.requireAdmin(req), id); }
  @Get('family/share') async familyInvite(@Req() req: Request) { return this.join.familyInvite((await this.sessions.require(req)).accountId); }
  @Post('family/share/availability') @HttpCode(200)
  async availability(@Req() req: Request, @Body() body?: { slug?: unknown }) {
    return this.join.familyInviteAvailability((await this.sessions.require(req)).accountId, body?.slug);
  }
  @Get('admin/families/:id/invite') async adminInvite(@Req() req: Request, @Param('id') id: string) {
    return this.join.familyInvite(await this.roles.requireAdmin(req), id);
  }
  @Post('admin/families/:id/invite') @HttpCode(200)
  async adminSaveInvite(@Req() req: Request, @Param('id') id: string, @Body() body?: { slug?: unknown; aboutRevision?: unknown }) {
    return this.join.saveFamilyInvite(await this.roles.requireAdmin(req), body?.slug, body?.aboutRevision, id);
  }
  @Post('admin/families/:id/invite/availability') @HttpCode(200)
  async adminAvailability(@Req() req: Request, @Param('id') id: string, @Body() body?: { slug?: unknown }) {
    return this.join.familyInviteAvailability(await this.roles.requireAdmin(req), body?.slug, id);
  }
  @Post('admin/families/invite-availability') @HttpCode(200)
  async newAvailability(@Req() req: Request, @Body() body?: { slug?: unknown }) {
    await this.roles.requireAdmin(req);
    return this.join.newFamilyInviteAvailability(body?.slug);
  }
  @Get('join/families') async families(@Req() req: Request, @Query('name') name: string, @Query('suggestTribe') suggestTribe?: string) {
    return this.join.families(ip(req), name, suggestTribe === '1');
  }
  @Get('join/tribes') async tribes(@Req() req: Request, @Query('q') q: string) { return this.join.tribes(ip(req), q); }
  @Get('join/link/:token') async link(@Param('token') token: string) { return this.join.linkInfo(token); }
  /** Owner decision 2026-12-13: the edge sends link-preview crawlers of a family app's own address here. */
  @Get('og/app') async appPreview(@Req() req: Request, @Res() res: Response) {
    const preview = await this.join.appPreview(requestOrigin(req));
    res.status(200).type('text/html; charset=utf-8').set('cache-control', 'public, max-age=300').send(previewHtml(preview));
  }
  /** D-290: the edge sends link-preview crawlers of /f/:slug here; people never see this page. */
  @Get('og/f/:slug') async linkPreview(@Req() req: Request, @Param('slug') slug: string, @Res() res: Response) {
    const preview = await this.join.linkPreview(slug, requestOrigin(req));
    res.status(200).type('text/html; charset=utf-8').set('cache-control', 'public, max-age=300').send(previewHtml(preview));
  }
  @Post('join/match') @HttpCode(200) async match(@Req() req: Request, @Body() b: Record<string, unknown>) { return this.join.match(ip(req), b ?? {}); }

  @Post('join/claim') @HttpCode(200)
  async claim(@Req() req: Request, @Body() b: Record<string, unknown>) {
    const s = await this.sessions.current(req);
    return this.join.beginClaim(s?.accountId ?? null, ip(req), b ?? {}, false);
  }

  @Post('join/claim-child') @HttpCode(200)
  async claimChild(@Req() req: Request, @Body() b: Record<string, unknown>) {
    const s = await this.sessions.current(req);
    return this.join.beginClaim(s?.accountId ?? null, ip(req), b ?? {}, true);
  }

  @Post('join/answer') @HttpCode(200)
  async answer(@Req() req: Request, @Body() b: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const s = await this.sessions.current(req);
    const r = await this.join.answerClaim(s?.accountId ?? null, ip(req), deviceLabel(req), b ?? {});
    if (r.sessionToken) setSessionCookie(res, r.sessionToken);
    return r.result;
  }

  @Post('join/start') @HttpCode(200)
  async start(@Req() req: Request, @Body() b: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const s = await this.sessions.current(req);
    const r = await this.join.start(s?.accountId ?? null, ip(req), deviceLabel(req), b ?? {});
    if (r.sessionToken) setSessionCookie(res, r.sessionToken);
    return { ok: true };
  }

  @Get('join/merge-hint') async mergeHint(@Req() req: Request) { return this.join.mergeHint((await this.sessions.require(req)).accountId); }
  @Get('join/status') async status(@Req() req: Request) { return this.join.status((await this.sessions.require(req)).accountId); }
  @Get('claims/pending') async pending(@Req() req: Request) { return this.join.pending((await this.sessions.require(req)).accountId); }
  @Get('claims/disputes') async disputes(@Req() req: Request) { return this.join.moderatorQueue((await this.sessions.require(req)).accountId, 'disputed'); }
  @Get('claims/unlinked') async unlinked(@Req() req: Request) { return this.join.moderatorQueue((await this.sessions.require(req)).accountId, 'expired_unlinked'); }

  /** F4-04: a personal invitation with no safe question; the relatives confirm instead (same state machine). */
  @Post('invites/:token/relatives-confirm') @HttpCode(200)
  async relativesConfirm(@Req() req: Request, @Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.join.relativesConfirm(token, deviceLabel(req));
    setSessionCookie(res, r.sessionToken);
    return { state: r.state };
  }
  /** D-296: the family's moderators see recent public joins and may answer «ليس هو» (moderators only, checked by the service). */
  @Get('claims/joined') async publicJoins(@Req() req: Request) { return this.join.publicJoins((await this.sessions.require(req)).accountId); }
  @Post('claims/:id/not-him') @HttpCode(200) async notHim(@Req() req: Request, @Param('id') id: string) {
    return this.join.notHim((await this.sessions.require(req)).accountId, id);
  }
  @Post('claims/:id/vote') @HttpCode(200) async vote(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) {
    return this.join.vote((await this.sessions.require(req)).accountId, id, b?.answer);
  }
}

import { Body, Controller, Query, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { RolesService } from '../roles/roles.service';
import { PagesService } from '../relatives/pages.service';
import { RelativesService } from '../persons/relatives.service';
import { ModerationService, requirePersonEditReason } from './moderation.service';
import { ModeratorsService } from './moderators.service';
import { AdminPeopleService } from './admin-people.service';
import { RelationFixService } from '../persons/relation-fix.service';

type B = Record<string, unknown>;

@Controller()
export class ModerationController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(ModerationService) private readonly mod: ModerationService, @Inject(RolesService) private readonly roles: RolesService,
    @Inject(PagesService) private readonly pages: PagesService, @Inject(RelativesService) private readonly relatives: RelativesService,
    @Inject(ModeratorsService) private readonly mods: ModeratorsService, @Inject(AdminPeopleService) private readonly people: AdminPeopleService,
    @Inject(RelationFixService) private readonly fix: RelationFixService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Post('reports') @HttpCode(200) async report(@Req() req: Request, @Body() b: B) { return this.mod.report(await this.acc(req), b ?? {}); }
  @Post('feedback') @HttpCode(200) async feedback(@Req() req: Request, @Body() b: B) { return this.mod.feedback(await this.acc(req), b ?? {}); }
  @Get('feedback/mine') async myFeedback(@Req() req: Request) { return this.mod.myFeedback(await this.acc(req)); }
  @Get('me/roles') async myRoles(@Req() req: Request) {
    const a = await this.acc(req);
    return { moderator: await this.mod.isModerator(a), superAdmin: await this.roles.has(a, 'super_admin') };
  }

  // family moderator
  @Get('moderation') async queue(@Req() req: Request, @Query('view') view?: string) { return this.mod.queue(await this.acc(req), view); }
  @Post('moderation/reports/:id') @HttpCode(200) async act(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.mod.act(await this.acc(req), id, b?.action); }
  @Post('moderation/memories/:id') @HttpCode(200) async memory(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.mod.memoryDecision(await this.acc(req), id, b?.decision); }
  @Post('moderation/handover') @HttpCode(200) async handover(@Req() req: Request, @Body() b: B) { return this.mods.handover(await this.acc(req), b?.personId, b?.familyId); }

  // «مشرفو العائلة» (D-295 (5), D-299): several moderators per family
  @Get('families/:family/moderators') async moderators(@Req() req: Request, @Param('family') family: string) { return this.mods.list(await this.acc(req), family); }
  @Post('families/:family/moderators') @HttpCode(200) async addModerator(@Req() req: Request, @Param('family') family: string, @Body() b: B) { return this.mods.add(await this.acc(req), family, b?.personId); }
  @Post('families/:family/moderators/step-down') @HttpCode(200) async stepDown(@Req() req: Request, @Param('family') family: string) { return this.mods.stepDown(await this.acc(req), family); }
  @Post('families/:family/moderators/:person/remove') @HttpCode(200) async removeModerator(@Req() req: Request, @Param('family') family: string, @Param('person') person: string) { return this.mods.remove(await this.acc(req), family, person); }

  @Get('moderation/restrictions') async restrictions(@Req() req: Request) { return this.mod.restrictions(await this.acc(req)); }
  @Post('moderation/restrictions') @HttpCode(200) async restrict(@Req() req: Request, @Body() b: B) { return this.mod.imposeRestriction(await this.acc(req), b ?? {}); }
  @Post('moderation/restrictions/:id/lift') @HttpCode(200) async lift(@Req() req: Request, @Param('id') id: string) { return this.mod.liftRestriction(await this.acc(req), id); }

  // super admin (step-up)
  @Get('admin/reports') async aReports(@Req() req: Request) { return this.mod.adminReports(await this.roles.requireAdmin(req)); }
  @Post('admin/reports/:id') @HttpCode(200) async aAct(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.mod.act(await this.roles.requireAdmin(req), id, b?.action, true); }
  @Post('admin/suspend') @HttpCode(200) async aSuspend(@Req() req: Request, @Body() b: B) { return this.mod.adminSuspend(await this.roles.requireAdmin(req), b?.personId, b?.suspend !== false, b?.reason); }
  @Get('admin/families') async aFamilies(@Req() req: Request) { await this.roles.requireAdmin(req); return this.people.decorateFamilies(await this.mod.adminFamilies()); }
  @Put('admin/families/:family') async editFamily(@Req() req: Request, @Param('family') family: string, @Body() b: B) {
    return this.mod.adminEditFamily(await this.roles.requireAdmin(req), family, b ?? {});
  }
  @Post('admin/families/:family/delete') @HttpCode(200)
  async deleteFamily(@Req() req: Request, @Param('family') family: string, @Body() b: B) {
    return this.mod.adminDeleteFamily(await this.roles.requireAdmin(req), family, b ?? {});
  }
  @Get('admin/families/:family/about') async adminAbout(@Req() req: Request, @Param('family') family: string) {
    await this.roles.requireAdmin(req);
    return this.pages.adminAbout(family);
  }
  @Put('admin/families/:family/about') async editAdminAbout(@Req() req: Request, @Param('family') family: string, @Body() b: B) {
    return this.pages.editAbout(await this.roles.requireAdmin(req), family, b ?? {}, true);
  }
  @Get('admin/families/:family/people') async searchFamily(@Req() req: Request, @Param('family') family: string, @Query('q') query: string) {
    await this.roles.requireAdmin(req);
    return this.people.decoratePeople(await this.mod.adminSearchFamily(family, query));
  }
  /** D-310: one person's details for the console; audited. */
  @Get('admin/families/:family/people/:person/details') async personDetails(@Req() req: Request, @Param('family') family: string, @Param('person') person: string) {
    return this.people.details(await this.roles.requireAdmin(req), family, person);
  }
  // D-313: the platform admin corrects a person's links from the console (he sees the whole family here, D-165).
  @Get('admin/families/:family/people/:person/relations') async adminRelations(@Req() req: Request, @Param('family') family: string, @Param('person') person: string) {
    await this.roles.requireAdmin(req); return this.fix.adminRelations(family, person);
  }
  @Post('admin/families/:family/people/:person/relations/:rel/remove') @HttpCode(200) async adminRemoveRelation(@Req() req: Request, @Param('family') family: string, @Param('person') person: string, @Param('rel') rel: string, @Body() b: B) {
    return this.fix.remove(await this.roles.requireAdmin(req), person, rel, b?.reason, family);
  }
  @Post('admin/families/:family/people/:person/relations/:rel/end') @HttpCode(200) async adminEndRelation(@Req() req: Request, @Param('family') family: string, @Param('person') person: string, @Param('rel') rel: string, @Body() b: B) {
    return this.fix.end(await this.roles.requireAdmin(req), person, rel, b?.reason, family);
  }
  @Get('admin/families/:family/people/:person') async personFacts(@Req() req: Request, @Param('family') family: string, @Param('person') person: string) {
    return this.relatives.getFacts(await this.roles.requireAdmin(req), person, family);
  }
  @Put('admin/families/:family/people/:person') async editPerson(@Req() req: Request, @Param('family') family: string, @Param('person') person: string, @Body() b: B) {
    const actor = await this.roles.requireAdmin(req);
    return this.relatives.setFacts(actor, person, { ...b, reason: requirePersonEditReason(b?.reason) }, family);
  }
  @Post('admin/families/:family/people/:person') @HttpCode(200)
  async managePerson(@Req() req: Request, @Param('family') family: string, @Param('person') person: string, @Body() b: B) {
    return this.mod.adminManagePerson(await this.roles.requireAdmin(req), family, person, b ?? {});
  }
  @Post('admin/moderators') @HttpCode(200) async aMod(@Req() req: Request, @Body() b: B) { return this.mods.adminAdd(await this.roles.requireAdmin(req), b?.groupId, b?.personId); }
  @Post('admin/moderators/remove') @HttpCode(200) async aModRemove(@Req() req: Request, @Body() b: B) { return this.mods.adminRemove(await this.roles.requireAdmin(req), b?.groupId, b?.personId); }
  @Get('admin/claims') async aClaims(@Req() req: Request) { await this.roles.requireAdmin(req); return this.mod.adminPausedClaims(); }
  @Post('admin/claims/:id') @HttpCode(200) async aClaim(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.mod.adminDecideClaim(await this.roles.requireAdmin(req), id, b?.decision); }
  @Get('admin/feedback') async aFeedback(@Req() req: Request) { await this.roles.requireAdmin(req); return this.mod.adminFeedback(); }
  @Post('admin/feedback/:id') @HttpCode(200) async aAnswer(@Req() req: Request, @Param('id') id: string, @Body() b: B) { return this.mod.adminAnswer(await this.roles.requireAdmin(req), id, b?.answer); }
  @Post('admin/disclosures') @HttpCode(200) async aDisc(@Req() req: Request, @Body() b: B) { return this.mod.requestDisclosure(await this.roles.requireAdmin(req), b ?? {}); }
  @Post('admin/disclosures/:id/approve') @HttpCode(200) async aDiscOk(@Req() req: Request, @Param('id') id: string) { return this.mod.approveDisclosure(await this.roles.requireAdmin(req), id); }
  @Get('admin/audit') async aAudit(@Req() req: Request) { await this.roles.requireAdmin(req); return this.mod.adminAudit(); }
}

import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { InviteSendService } from './invite-send.service';
import { RelativesService } from './relatives.service';
import { AddRelativesFlow } from './add-flow.service';
import { FamilyLinkRequests } from './family-link-requests';
import { RelationFixService } from './relation-fix.service';

@Controller('persons')
export class PersonsController {
  constructor(
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RelativesService) private readonly relatives: RelativesService,
    @Inject(InviteSendService) private readonly send: InviteSendService,
    @Inject(AddRelativesFlow) private readonly flow: AddRelativesFlow,
    @Inject(FamilyLinkRequests) private readonly links: FamilyLinkRequests,
    @Inject(RelationFixService) private readonly fix: RelationFixService,
  ) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('invitable') async invitable(@Req() req: Request) { return this.send.invitable(await this.acc(req)); }
  @Get('limited-relatives') async connections(@Req() req: Request) { return this.relatives.connections(await this.acc(req)); }
  @Post('limited-relatives/:id/undo') @HttpCode(200) async undoConnection(@Req() req: Request, @Param('id') id: string) {
    return this.relatives.undoConnection(await this.acc(req), id);
  }
  @Post('limited-relatives/:id/resolve') @HttpCode(200) async resolveConnection(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.relatives.resolveConnection(await this.acc(req), id, b ?? {});
  }
  @Post('link-suggestions/:id') @HttpCode(200) async answerSuggestion(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) {
    return this.relatives.answerSuggestion(await this.acc(req), id, b?.answer);
  }
  // D-293: link requests between two families: the other side accepts or declines; the asker sees his own.
  @Get('link-requests/to-verify') async linkRequestsToVerify(@Req() req: Request) { return this.links.toVerify(await this.acc(req)); }
  @Get('link-requests/mine') async myLinkRequests(@Req() req: Request) { return this.links.mine(await this.acc(req)); }
  @Post('link-requests/:id/answer') @HttpCode(200) async answerLinkRequest(@Req() req: Request, @Param('id') id: string, @Body() b: { answer?: unknown }) {
    return this.links.answer(await this.acc(req), id, b?.answer);
  }
  @Post('link-requests/:id/withdraw') @HttpCode(200) async withdrawLinkRequest(@Req() req: Request, @Param('id') id: string) {
    return this.links.withdraw(await this.acc(req), id);
  }
  @Post('invite') @HttpCode(200) async inviteMany(@Req() req: Request, @Body() b: { personIds?: unknown }) { return this.send.prepare(await this.acc(req), b?.personIds); }
  @Get(':id/facts') async facts(@Req() req: Request, @Param('id') id: string) { return this.relatives.getFacts(await this.acc(req), id); }
  @Put(':id/facts') async setFacts(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.relatives.setFacts(await this.acc(req), id, b ?? {}); }
  @Post(':id/family-connection') @HttpCode(200) async resolveEditedConnection(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.relatives.resolveEditedConnection(await this.acc(req), id, b ?? {});
  }
  @Post(':id/leave-family') @HttpCode(200) async leaveFamily(@Req() req: Request, @Param('id') id: string) {
    return this.relatives.leaveFamily(await this.acc(req), id);
  }
  @Post(':id/invite') @HttpCode(200) async invite(@Req() req: Request, @Param('id') id: string) { return (await this.send.prepare(await this.acc(req), [id]))[0]; }
  @Get(':id/mother-options') async motherOptions(@Req() req: Request, @Param('id') id: string) { return this.relatives.motherOptions(await this.acc(req), id); }
  @Get(':id/father-check') async fatherCheck(@Req() req: Request, @Param('id') id: string) { return this.relatives.fatherCheck(await this.acc(req), id); }
  @Get(':id/add-options') async addOptions(@Req() req: Request, @Param('id') id: string) { return this.relatives.addOptions(await this.acc(req), id); }
  @Post(':id/relative-families') @HttpCode(200) async relativeFamilies(@Req() req: Request, @Param('id') id: string, @Body() b: { name?: unknown }) {
    return this.relatives.familyOptions(await this.acc(req), id, b?.name);
  }
  @Get(':id/child-options') async childOptions(@Req() req: Request, @Param('id') id: string) { return this.relatives.childOptions(await this.acc(req), id); }
  @Put(':id/milk-mother') async linkMilkMother(@Req() req: Request, @Param('id') id: string, @Body() b: { personId?: unknown }) {
    return this.relatives.linkMilkMother(await this.acc(req), id, b?.personId);
  }
  // D-313: «علاقاته»: list a person's links, undo a wrong one, end a marriage.
  @Get(':id/relations') async relations(@Req() req: Request, @Param('id') id: string) { return this.fix.relations(await this.acc(req), id); }
  @Post(':id/relations/:rel/remove') @HttpCode(200) async removeRelation(@Req() req: Request, @Param('id') id: string, @Param('rel') rel: string, @Body() b: { reason?: unknown }) {
    return this.fix.remove(await this.acc(req), id, rel, b?.reason);
  }
  @Post(':id/relations/:rel/end') @HttpCode(200) async endRelation(@Req() req: Request, @Param('id') id: string, @Param('rel') rel: string, @Body() b: { reason?: unknown }) {
    return this.fix.end(await this.acc(req), id, rel, b?.reason);
  }
  @Put(':id/mother') async setMother(@Req() req: Request, @Param('id') id: string, @Body() b: { personId?: unknown }) { return this.relatives.setMother(await this.acc(req), id, b?.personId); }
  @Get(':id/removal') async removal(@Req() req: Request, @Param('id') id: string) {
    const { mode, blocked } = await this.relatives.removal(await this.acc(req), id);
    return { mode, blocked };
  }
  @Post(':id/remove') @HttpCode(200) async remove(@Req() req: Request, @Param('id') id: string, @Body() b: { reason?: unknown }) { return this.relatives.remove(await this.acc(req), id, b?.reason); }
  @Get(':id/merge-mode') async mergeMode(@Req() req: Request, @Param('id') id: string) { return this.relatives.mergeMode(await this.acc(req), id); }
  @Post(':id/same-as') @HttpCode(200) async sameAs(@Req() req: Request, @Param('id') id: string, @Body() b: { personId?: unknown }) { return this.relatives.sameAs(await this.acc(req), id, b?.personId); }
  // WP2 (contract C2): preview never writes; save needs confirm + the preview's fingerprint; batch splits outcomes per row.
  @Post(':id/relatives/preview') @HttpCode(200) async previewAdd(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.flow.preview(await this.acc(req), id, b ?? {});
  }
  @Post(':id/relatives/batch') @HttpCode(200) async batchAdd(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.flow.batch(await this.acc(req), id, b ?? {});
  }
  @Post(':id/relatives') @HttpCode(200) async add(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    return this.flow.save(await this.acc(req), id, b ?? {});
  }
}

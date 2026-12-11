import { Body, Controller, Delete, Get, HttpCode, Inject, Param, PayloadTooLargeException, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { templateXlsx } from './table';
import { MAX_BYTES } from '@qurba/gedcom';
import { SessionsService } from '../identity/sessions.service';
import { ImportsService } from './imports.service';

/** Reads the raw upload (application/octet-stream) up to 50 MB without keeping it anywhere. */
export async function readBody(req: Request): Promise<Uint8Array> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    n += chunk.length;
    if (n > MAX_BYTES) throw new PayloadTooLargeException({ error: 'gedcom_too_large' });
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

@Controller('imports')
export class ImportsController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(ImportsService) private readonly imports: ImportsService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  /** #82: the Excel template, with synthetic examples and how to fill it. */
  @Get('template.xlsx') async template(@Req() req: Request, @Res() res: Response) {
    await this.acc(req);
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('content-disposition', `attachment; filename="qurba-family.xlsx"; filename*=UTF-8''${encodeURIComponent('قالب-شجرة-قربى.xlsx')}`);
    res.end(Buffer.from(templateXlsx()));
  }
  @Get() async list(@Req() req: Request) { return this.imports.list(await this.acc(req)); }
  @Post() @HttpCode(200) async upload(@Req() req: Request) {
    const acc = await this.acc(req);
    await this.imports.canUpload(acc); // member, no running import, daily limit: before reading 50 MB (security review #8)
    const name = typeof req.query.name === 'string' ? req.query.name : null;
    return this.imports.preview(acc, await readBody(req), name);
  }
  /** GAP-R6: purge drafts past their 14 days (and staging past its 30 days); a member of a family (a person in the tree) may run it; it only removes what is past its time. */
  @Post('purge-expired') @HttpCode(200) async purge(@Req() req: Request) { return { purged: await this.imports.purgeExpiredFor(await this.acc(req)) }; }
  @Get(':id/rows') async rows(@Req() req: Request, @Param('id') id: string, @Query() q: Record<string, unknown>) { return this.imports.rows(await this.acc(req), id, q ?? {}); }
  @Post(':id/decisions') @HttpCode(200) async decide(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.imports.decide(await this.acc(req), id, b ?? {}, true); }
  @Post(':id/bulk-preview') @HttpCode(200) async bulkPreview(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.imports.decide(await this.acc(req), id, b ?? {}, false); }
  @Post(':id/decisions/:decisionId/undo') @HttpCode(200) async undo(@Req() req: Request, @Param('id') id: string, @Param('decisionId') d: string) { return this.imports.undoDecision(await this.acc(req), id, d); }
  @Get(':id/people') async people(@Req() req: Request, @Param('id') id: string, @Query('q') q: string) { return this.imports.people(await this.acc(req), id, q); }
  @Get(':id') async get(@Req() req: Request, @Param('id') id: string) { return this.imports.view(await this.acc(req), id); }
  @Post(':id/encoding') @HttpCode(200) async encoding(@Req() req: Request, @Param('id') id: string, @Body() b: { ok?: unknown }) { return this.imports.confirmEncoding(await this.acc(req), id, b?.ok); }
  @Post(':id/plan') @HttpCode(200) async plan(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.imports.plan(await this.acc(req), id, b ?? {}); }
  @Post(':id/commit') @HttpCode(200) async commit(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.imports.commit(await this.acc(req), id, b ?? {}); }
  @Post(':id/rollback/preview') @HttpCode(200) async rollbackPreview(@Req() req: Request, @Param('id') id: string) { return this.imports.rollbackPreview(await this.acc(req), id); }
  @Post(':id/rollback') @HttpCode(200) async rollback(@Req() req: Request, @Param('id') id: string, @Body() b: { confirm?: unknown; fingerprint?: unknown }) { return this.imports.rollback(await this.acc(req), id, b?.confirm, b?.fingerprint); }
  @Delete(':id') async discard(@Req() req: Request, @Param('id') id: string) { return this.imports.discard(await this.acc(req), id); }
}

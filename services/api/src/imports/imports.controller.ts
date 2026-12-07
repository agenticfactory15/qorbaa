import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, PayloadTooLargeException, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { templateXlsx } from './table';
import { MAX_BYTES } from '@qurba/gedcom';
import { SessionsService } from '../identity/sessions.service';
import { readCookie, SESSION_COOKIE } from '../identity/session';
import { ImportsService } from './imports.service';

/** Reads the raw upload (application/octet-stream) up to 50 MB without keeping it anywhere. */
export async function readBody(req: Request, maximum = MAX_BYTES): Promise<Uint8Array> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    n += chunk.length;
    if (n > maximum) throw new PayloadTooLargeException({ error: 'gedcom_too_large' });
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

const ANDROID_IMPORT_MAX_BYTES = 51_000_000; // QA edge ceiling, decimal bytes
const PROOF_LIFETIME_MS = 2 * 60 * 1000;
const PROOF_HEADER = 'x-qorbaa-import-proof';

function androidQaOnly(): void {
  if (process.env.NODE_ENV === 'production' || process.env.ANDROID_IMPORT_QA !== 'on') {
    throw new NotFoundException({ error: 'not_found' });
  }
}

function proofMac(token: string, issued: string): Buffer {
  return createHmac('sha256', token).update('qorbaa:android-import-proof:v1:').update(issued).digest();
}

function sessionProofValid(token: string, proof: string): boolean {
  const parsed = /^(\d{13})\.([0-9a-f]{64})$/.exec(proof);
  if (!parsed) return false;
  const age = Date.now() - Number(parsed[1]);
  return age >= 0 && age <= PROOF_LIFETIME_MS
    && timingSafeEqual(proofMac(token, parsed[1]!), Buffer.from(parsed[2]!, 'hex'));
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
  /** QA only: the short-lived proof binds the subsequent upload to this authenticated cookie, not an account input. */
  @Get('android/proof') async androidProof(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('cache-control', 'no-store');
    androidQaOnly();
    const accountId = await this.acc(req);
    await this.imports.canUpload(accountId);
    const token = readCookie(req, SESSION_COOKIE); // SessionsService already authenticated this exact cookie
    if (!token) throw new UnauthorizedException({ error: 'signed_out' });
    const issued = String(Date.now());
    return { proof: issued + '.' + proofMac(token, issued).toString('hex') };
  }

  @Post('android') @HttpCode(200)
  async uploadAndroid(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('cache-control', 'no-store');
    androidQaOnly();
    const session = await this.sessions.require(req);
    const token = readCookie(req, SESSION_COOKIE);
    if (!token || !sessionProofValid(token, req.get(PROOF_HEADER) ?? '')) throw new UnauthorizedException({ error: 'signed_out' });
    const declared = req.get('content-length') ?? '';
    const length = Number(declared);
    if (req.get('content-type') !== 'application/octet-stream' || req.get('content-encoding')
        || req.get('transfer-encoding') || !/^[1-9]\d{0,8}$/.test(declared)) {
      throw new BadRequestException({ error: 'android_import_length_required' });
    }
    if (length > ANDROID_IMPORT_MAX_BYTES) throw new PayloadTooLargeException({ error: 'gedcom_too_large' });
    await this.imports.canUpload(session.accountId);
    let bytes: Uint8Array;
    try {
      bytes = await readBody(req, length);
    } catch (e) {
      if (e instanceof PayloadTooLargeException) throw e;
      throw new BadRequestException({ error: 'android_import_incomplete' });
    }
    if (!req.complete || req.aborted || bytes.length !== length) {
      throw new BadRequestException({ error: 'android_import_incomplete' });
    }
    const name = typeof req.query.name === 'string' ? req.query.name : null;
    return this.imports.preview(session.accountId, bytes, name, session.sessionId);
  }

  @Get(':id/people') async people(@Req() req: Request, @Param('id') id: string, @Query('q') q: string) { return this.imports.people(await this.acc(req), id, q); }
  @Get(':id') async get(@Req() req: Request, @Param('id') id: string) { return this.imports.view(await this.acc(req), id); }
  @Post(':id/encoding') @HttpCode(200) async encoding(@Req() req: Request, @Param('id') id: string, @Body() b: { ok?: unknown }) { return this.imports.confirmEncoding(await this.acc(req), id, b?.ok); }
  @Post(':id/plan') @HttpCode(200) async plan(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.imports.plan(await this.acc(req), id, b ?? {}); }
  @Post(':id/commit') @HttpCode(200) async commit(@Req() req: Request, @Param('id') id: string, @Body() b: Record<string, unknown>) { return this.imports.commit(await this.acc(req), id, b ?? {}); }
  @Post(':id/rollback') @HttpCode(200) async rollback(@Req() req: Request, @Param('id') id: string, @Body() b: { confirm?: unknown }) { return this.imports.rollback(await this.acc(req), id, b?.confirm); }
  @Delete(':id') async discard(@Req() req: Request, @Param('id') id: string) { return this.imports.discard(await this.acc(req), id); }
}

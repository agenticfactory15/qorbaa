import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Param, PayloadTooLargeException, Post, Query, Req, Res, NotFoundException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { SessionsService } from '../identity/sessions.service';
import { RateLimiter } from '../identity/rate-limit';
import { RolesService } from '../roles/roles.service';
import { familyOfPerson } from '../changes/executed';

// #154 §3 «لدي صورة للشجرة»: the founder sends a clear photo of the family tree and an optional note to the platform's
// team, and follows its state. The content type is read from the bytes, never from the declared type (as profile photos,
// D-087). The image is read only by its sender and by the super admin after step-up; closing or withdrawing deletes it.
const MAX = 8 * 1024 * 1024;
const ID = /^[0-9a-f-]{36}$/;
const LIMIT = { bucket: 'help:tree_photo', max: 5, windowMinutes: 24 * 60 };
const STATES = ['in_progress', 'done', 'declined'] as const;
function sniff(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}
interface Row { id: string; note: string | null; state: string; answer: string | null; created_at: Date; updated_at: Date; has_image: boolean }
const view = (x: Row) => ({ id: x.id, note: x.note, state: x.state, answer: x.answer, createdAt: x.created_at.toISOString(), updatedAt: x.updated_at.toISOString(), image: x.has_image });

@Controller()
export class TreePhotoHelpController {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(RateLimiter) private readonly limits: RateLimiter, @Inject(RolesService) private readonly roles: RolesService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  /** The raw image is the body; the note comes in the query (short, optional). */
  @Post('help/tree-photo') @HttpCode(200)
  async create(@Req() req: Request, @Query('note') noteIn?: string) {
    const account = await this.acc(req);
    const note = typeof noteIn === 'string' && noteIn.trim() ? noteIn.trim().slice(0, 1000) : null;
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req as AsyncIterable<Buffer>) { n += c.length; if (n > MAX) throw new PayloadTooLargeException({ error: 'photo_too_large' }); chunks.push(c); }
    const bytes = Buffer.concat(chunks);
    const mime = sniff(bytes);
    if (!mime) throw new BadRequestException({ error: 'photo_invalid' });
    await this.limits.consume(LIMIT, account);
    const me = (await this.pool.query<{ id: string }>('select id from person where account_id = $1', [account])).rows[0]?.id;
    const family = me ? await familyOfPerson(this.pool, me) : null;
    const r = await this.pool.query<{ id: string }>('insert into tree_photo_help (account_id, family_id, note, mime, bytes) values ($1, $2, $3, $4, $5) returning id', [account, family, note, mime, bytes]);
    return { id: r.rows[0]!.id, state: 'open' };
  }

  /** My requests and their state. */
  @Get('help/tree-photo')
  async mine(@Req() req: Request) {
    const r = await this.pool.query<Row>(`select id, note, state, answer, created_at, updated_at, bytes is not null as has_image from tree_photo_help where account_id = $1 order by created_at desc limit 50`, [await this.acc(req)]);
    return r.rows.map(view);
  }

  @Get('help/tree-photo/:id/image')
  async image(@Req() req: Request, @Param('id') id: string, @Res() res: Response) {
    const account = await this.acc(req);
    if (!ID.test(id)) throw new NotFoundException();
    const p = (await this.pool.query<{ mime: string; bytes: Buffer }>('select mime, bytes from tree_photo_help where id = $1 and account_id = $2 and bytes is not null', [id, account])).rows[0];
    if (!p) throw new NotFoundException();
    res.setHeader('content-type', p.mime); res.setHeader('cache-control', 'private, no-store'); res.setHeader('x-content-type-options', 'nosniff');
    res.end(p.bytes);
  }

  /** Withdrawn by its sender while open: the image is deleted. */
  @Post('help/tree-photo/:id/withdraw') @HttpCode(200)
  async withdraw(@Req() req: Request, @Param('id') id: string) {
    const account = await this.acc(req);
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    const r = await this.pool.query(`update tree_photo_help set state = 'withdrawn', mime = null, bytes = null, updated_at = now() where id = $1 and account_id = $2 and state in ('open', 'in_progress')`, [id, account]);
    if (!r.rowCount) throw new NotFoundException({ error: 'not_found' });
    return { state: 'withdrawn' };
  }

  // ── The platform's team (super admin with a recent step-up) ──
  @Get('admin/tree-photo')
  async list(@Req() req: Request) {
    await this.roles.requireAdmin(req);
    const r = await this.pool.query<Row & { family: string | null }>(
      `select h.id, h.note, h.state, h.answer, h.created_at, h.updated_at, h.bytes is not null as has_image, g.name as family
         from tree_photo_help h left join kin_group g on g.id = h.family_id where h.state in ('open', 'in_progress') order by h.created_at limit 200`);
    return r.rows.map(x => ({ ...view(x), family: x.family }));
  }

  @Get('admin/tree-photo/:id/image')
  async adminImage(@Req() req: Request, @Param('id') id: string, @Res() res: Response) {
    const admin = await this.roles.requireAdmin(req);
    if (!ID.test(id)) throw new NotFoundException();
    const p = (await this.pool.query<{ mime: string; bytes: Buffer }>('select mime, bytes from tree_photo_help where id = $1 and bytes is not null', [id])).rows[0];
    if (!p) throw new NotFoundException();
    await this.roles.audit(this.pool, admin, 'admin.tree_photo_view', `tree_photo:${id}`);
    res.setHeader('content-type', p.mime); res.setHeader('cache-control', 'private, no-store'); res.setHeader('x-content-type-options', 'nosniff');
    res.end(p.bytes);
  }

  /** In progress, done or declined, with a short answer to the sender. Closing deletes the image. */
  @Post('admin/tree-photo/:id') @HttpCode(200)
  async decide(@Req() req: Request, @Param('id') id: string, @Body() b: { state?: unknown; answer?: unknown }) {
    const admin = await this.roles.requireAdmin(req);
    if (!ID.test(id)) throw new NotFoundException({ error: 'not_found' });
    if (!STATES.includes(b?.state as typeof STATES[number])) throw new BadRequestException({ error: 'state_invalid' });
    const answer = typeof b.answer === 'string' && b.answer.trim() ? b.answer.trim().slice(0, 1000) : null;
    const closing = b.state !== 'in_progress';
    const r = await this.pool.query<{ account_id: string }>(
      `update tree_photo_help set state = $2, answer = coalesce($3, answer), handled_by = $4, updated_at = now(),
              mime = case when $5 then null else mime end, bytes = case when $5 then null else bytes end
        where id = $1 and state in ('open', 'in_progress') returning account_id`, [id, b.state, answer, admin, closing]);
    if (!r.rows[0]) throw new NotFoundException({ error: 'not_found' });
    await this.roles.audit(this.pool, admin, 'admin.tree_photo', `tree_photo:${id}`, { state: b.state });
    await this.pool.query(`insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1, 'tree_photo', $2, $3) on conflict do nothing`,
      [r.rows[0].account_id, `tree_photo:${id}`, `tree_photo:${id}:${b.state}`]);
    return { state: b.state };
  }
}

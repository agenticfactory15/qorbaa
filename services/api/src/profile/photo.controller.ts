import { BadRequestException, Controller, Delete, Get, Inject, NotFoundException, Param, PayloadTooLargeException, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { PG } from '../db/db';
import { SessionsService } from '../identity/sessions.service';
import { personOfAccount } from '../persons/persons';
import { PolicyService } from '../policy/policy.service';

// Profile photo (D-087): one image up to 1 MB, served only through the policy (media audience, blocks, D-050).
const MAX = 1024 * 1024;
function sniff(b: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

@Controller()
export class PhotoController {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(SessionsService) private readonly sessions: SessionsService, @Inject(PolicyService) private readonly policy: PolicyService) {}

  @Put('profile/photo')
  async upload(@Req() req: Request) {
    const s = await this.sessions.require(req);
    const me = await personOfAccount(this.pool, s.accountId);
    if (!me) throw new NotFoundException({ error: 'no_person' });
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req as AsyncIterable<Buffer>) { n += c.length; if (n > MAX) throw new PayloadTooLargeException({ error: 'photo_too_large' }); chunks.push(c); }
    const bytes = Buffer.concat(chunks);
    const mime = sniff(bytes); // the content decides, never the declared type
    if (!mime) throw new BadRequestException({ error: 'photo_invalid' });
    await this.pool.query(`insert into person_photo (person_id, mime, bytes) values ($1, $2, $3) on conflict (person_id) do update set mime = excluded.mime, bytes = excluded.bytes, updated_at = now()`, [me.personId, mime, bytes]);
    return { ok: true };
  }

  @Delete('profile/photo')
  async remove(@Req() req: Request) {
    const s = await this.sessions.require(req);
    const me = await personOfAccount(this.pool, s.accountId);
    if (me) await this.pool.query('delete from person_photo where person_id = $1', [me.personId]);
    return { ok: true };
  }

  @Get('persons/:id/photo')
  async get(@Req() req: Request, @Param('id') id: string, @Res() res: Response) {
    const s = await this.sessions.require(req);
    const me = await personOfAccount(this.pool, s.accountId);
    if (!me || !/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException();
    const vis = await this.policy.visible(me.personId, id, ['media']);
    if (!vis.has('media')) throw new NotFoundException(); // same answer as "no photo": nothing is revealed
    const p = (await this.pool.query<{ mime: string; bytes: Buffer }>('select mime, bytes from person_photo where person_id = $1', [id])).rows[0];
    if (!p) throw new NotFoundException();
    res.setHeader('content-type', p.mime);
    res.setHeader('cache-control', 'private, max-age=300');
    res.setHeader('x-content-type-options', 'nosniff');
    res.send(p.bytes);
  }
}

import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { SessionsService } from '../identity/sessions.service';
import { TreeDataService } from './tree-data.service';

// Owner's notes of 2026-11-24: «جودة البيانات» and the tree's export (GEDCOM 5.5.1 or Excel), for the signed-in member only.
@Controller('tree')
export class TreeDataController {
  constructor(@Inject(SessionsService) private readonly sessions: SessionsService, @Inject(TreeDataService) private readonly data: TreeDataService) {}
  private async acc(req: Request) { return (await this.sessions.require(req)).accountId; }

  @Get('quality') async quality(@Req() req: Request) { return this.data.quality(await this.acc(req)); }

  @Get('export.ged') async gedcom(@Req() req: Request, @Res() res: Response) {
    const text = await this.data.gedcom(await this.acc(req));
    res.setHeader('content-type', 'text/vnd.familysearch.gedcom; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-disposition', `attachment; filename="qurba-tree.ged"; filename*=UTF-8''${encodeURIComponent('شجرة-قربى.ged')}`);
    res.end(Buffer.from(text, 'utf-8'));
  }

  @Get('export.xlsx') async xlsx(@Req() req: Request, @Res() res: Response) {
    const bytes = await this.data.xlsx(await this.acc(req));
    res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-disposition', `attachment; filename="qurba-tree.xlsx"; filename*=UTF-8''${encodeURIComponent('شجرة-قربى.xlsx')}`);
    res.end(Buffer.from(bytes));
  }
}

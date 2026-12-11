import { Controller, Get, Header, Inject, Req } from '@nestjs/common';
import type { Request } from 'express';
import { FamilyAppsService } from './family-apps.service';

@Controller()
export class ManifestController {
  constructor(@Inject(FamilyAppsService) private readonly apps: FamilyAppsService) {}

  @Get('manifest.webmanifest')
  @Header('content-type', 'application/manifest+json; charset=utf-8')
  async getManifest(@Req() req: Request) {
    return this.apps.manifest(req);
  }
}

import { Body, Controller, Get, Inject, Param, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { PG, tx } from '../db/db';
import { RolesService } from '../roles/roles.service';
import { familyPrivacyGroup, getFamilyPrivacy, readFamilyPrivacy, saveFamilyPrivacy } from './family-privacy';

@Controller('admin/families/:id/privacy-defaults')
export class FamilyPrivacyController {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(RolesService) private readonly roles: RolesService) {}

  @Get()
  async get(@Req() req: Request, @Param('id') id: string) {
    await this.roles.requireAdmin(req);
    return getFamilyPrivacy(this.pool, await familyPrivacyGroup(this.pool, id));
  }

  @Put()
  async save(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const actor = await this.roles.requireAdmin(req);
    const settings = readFamilyPrivacy(body);
    await tx(this.pool, async c => saveFamilyPrivacy(c, await familyPrivacyGroup(c, id, true), settings, actor));
    return settings;
  }
}

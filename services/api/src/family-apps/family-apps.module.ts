import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { RolesModule } from '../roles/roles.module';
import { FamilyAppsController } from './family-apps.controller';
import { FamilyAppsService } from './family-apps.service';
import { ManifestController } from './manifest.controller';
import { SsoController } from './sso.controller';

@Module({
  imports: [DbModule, AccessModule, IdentityModule, RolesModule],
  controllers: [ManifestController, FamilyAppsController, SsoController],
  providers: [FamilyAppsService],
  exports: [FamilyAppsService],
})
export class FamilyAppsModule {}

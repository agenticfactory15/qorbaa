import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { KinshipModule } from '../kinship/kinship.module';
import { PolicyModule } from '../policy/policy.module';
import { RolesModule } from '../roles/roles.module';
import { AccessService } from './access.service';

@Module({
  imports: [DbModule, KinshipModule, PolicyModule, RolesModule],
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}

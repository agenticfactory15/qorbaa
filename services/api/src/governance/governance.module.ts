import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';
import { TreePhotoHelpController } from '../help/tree-photo';

@Global()
@Module({ imports: [IdentityModule], controllers: [GovernanceController, TreePhotoHelpController], providers: [GovernanceService], exports: [GovernanceService] })
export class GovernanceModule {}

import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';

@Global()
@Module({ imports: [IdentityModule], controllers: [GovernanceController], providers: [GovernanceService], exports: [GovernanceService] })
export class GovernanceModule {}

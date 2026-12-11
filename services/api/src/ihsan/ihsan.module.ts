import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { IhsanController } from './ihsan.controller';
import { IhsanService } from './ihsan.service';
import { TreasurerService } from './treasurer.service';
import { DirectHelpService } from './direct-help.service';
import { FundGovernanceService } from './fund-governance.service';

@Module({ imports: [IdentityModule, AccessModule], controllers: [IhsanController], providers: [IhsanService, TreasurerService, DirectHelpService, FundGovernanceService] })
export class IhsanModule {}

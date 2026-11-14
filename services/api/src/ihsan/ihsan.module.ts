import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { IhsanController } from './ihsan.controller';
import { IhsanService } from './ihsan.service';
import { TreasurerService } from './treasurer.service';
import { DirectHelpService } from './direct-help.service';

@Module({ imports: [IdentityModule], controllers: [IhsanController], providers: [IhsanService, TreasurerService, DirectHelpService] })
export class IhsanModule {}

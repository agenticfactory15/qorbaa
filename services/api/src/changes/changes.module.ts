import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ChangesController } from './changes.controller';
import { ChangesService } from './changes.service';
import { FamilyLogService } from './family-log.service';

@Global()
@Module({ imports: [IdentityModule], controllers: [ChangesController], providers: [ChangesService, FamilyLogService], exports: [ChangesService, FamilyLogService] })
export class ChangesModule {}

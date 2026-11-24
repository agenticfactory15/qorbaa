import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ImportsController } from './imports.controller';
import { FoundingController, FoundingStageController } from './founding.controller';
import { ImportsService } from './imports.service';

@Module({ imports: [IdentityModule], controllers: [ImportsController, FoundingController, FoundingStageController], providers: [ImportsService] })
export class ImportsModule {}

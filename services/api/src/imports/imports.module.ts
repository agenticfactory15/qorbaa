import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ImportsController } from './imports.controller';
import { FoundingController } from './founding.controller';
import { ImportsService } from './imports.service';

@Module({ imports: [IdentityModule], controllers: [ImportsController, FoundingController], providers: [ImportsService] })
export class ImportsModule {}

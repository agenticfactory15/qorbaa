import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PersonsModule } from '../persons/persons.module';
import { PagesModule } from '../relatives/pages.module';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';

@Module({ imports: [IdentityModule, PersonsModule, PagesModule], controllers: [ModerationController], providers: [ModerationService] })
export class ModerationModule {}

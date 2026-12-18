import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { PersonsModule } from '../persons/persons.module';
import { PagesModule } from '../relatives/pages.module';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';
import { ModeratorsService } from './moderators.service';
import { AdminPeopleService } from './admin-people.service';

@Module({ imports: [IdentityModule, AccessModule, PersonsModule, PagesModule], controllers: [ModerationController], providers: [ModerationService, ModeratorsService, AdminPeopleService] })
export class ModerationModule {}

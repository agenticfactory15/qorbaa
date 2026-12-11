import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { InvitesModule } from '../invites/invites.module';
import { InviteSendService } from './invite-send.service';
import { PersonsController } from './persons.controller';
import { RelativesService } from './relatives.service';
import { AddRelativesFlow } from './add-flow.service';

@Module({ imports: [IdentityModule, InvitesModule], controllers: [PersonsController], providers: [RelativesService, InviteSendService, AddRelativesFlow], exports: [RelativesService, AddRelativesFlow] })
export class PersonsModule {}

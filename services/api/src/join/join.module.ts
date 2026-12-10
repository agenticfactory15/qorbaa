import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { JoinController } from './join.controller';
import { JoinService } from './join.service';
import { RolesModule } from '../roles/roles.module';
import { InvitesModule } from '../invites/invites.module';

@Module({ imports: [IdentityModule, RolesModule, InvitesModule], controllers: [JoinController], providers: [JoinService], exports: [JoinService] })
export class JoinModule {}

import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { InvitesModule } from '../invites/invites.module';
import { GamesController } from './games.controller';
import { GamesService } from './games.service';

@Module({ imports: [IdentityModule, InvitesModule], controllers: [GamesController], providers: [GamesService] })
export class GamesModule {}

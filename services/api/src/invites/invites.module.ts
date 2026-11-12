import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { InvitesController } from './invites.controller';
import { InvitesService } from './invites.service';

@Module({ imports: [DbModule], controllers: [InvitesController], providers: [InvitesService], exports: [InvitesService] })
export class InvitesModule {}

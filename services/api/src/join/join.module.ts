import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { JoinController } from './join.controller';
import { JoinService } from './join.service';
import { RolesModule } from '../roles/roles.module';

@Module({ imports: [IdentityModule, RolesModule], controllers: [JoinController], providers: [JoinService] })
export class JoinModule {}

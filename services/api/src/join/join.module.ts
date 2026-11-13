import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { JoinController } from './join.controller';
import { JoinService } from './join.service';

@Module({ imports: [IdentityModule], controllers: [JoinController], providers: [JoinService] })
export class JoinModule {}

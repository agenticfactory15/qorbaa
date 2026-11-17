import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { RolesModule } from '../roles/roles.module';
import { PushController } from './push.controller';
import { PUSH_SENDER, pushSenderFromEnv, PushService } from './push.service';

@Module({ imports: [IdentityModule, RolesModule], controllers: [PushController], providers: [PushService, { provide: PUSH_SENDER, useFactory: () => pushSenderFromEnv() }], exports: [PushService] })
export class PushModule {}

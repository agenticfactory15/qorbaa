import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { RolesModule } from '../roles/roles.module';
import { PushController } from './push.controller';
import { PUSH_SENDER, pushSenderFromEnv, PushService } from './push.service';
import { ANDROID_PUSH_SENDER, androidPushSenderFromEnv } from './fcm.sender';

@Module({
  imports: [IdentityModule, RolesModule],
  controllers: [PushController],
  providers: [
    PushService,
    { provide: PUSH_SENDER, useFactory: () => pushSenderFromEnv() },
    { provide: ANDROID_PUSH_SENDER, useFactory: () => androidPushSenderFromEnv() },
  ],
  exports: [PushService],
})
export class PushModule {}

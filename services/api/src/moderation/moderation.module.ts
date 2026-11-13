import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';

@Module({ imports: [IdentityModule], controllers: [ModerationController], providers: [ModerationService] })
export class ModerationModule {}

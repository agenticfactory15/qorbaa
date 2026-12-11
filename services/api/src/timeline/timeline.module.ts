import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { TimelineController } from './timeline.controller';
import { TimelineService } from './timeline.service';

@Module({ imports: [IdentityModule, AccessModule], controllers: [TimelineController], providers: [TimelineService], exports: [TimelineService] })
export class TimelineModule {}

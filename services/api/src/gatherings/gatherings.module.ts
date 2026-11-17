import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { TimelineModule } from '../timeline/timeline.module';
import { GatheringsController } from './gatherings.controller';
import { GatheringsService } from './gatherings.service';

@Module({ imports: [IdentityModule, TimelineModule], controllers: [GatheringsController], providers: [GatheringsService] })
export class GatheringsModule {}

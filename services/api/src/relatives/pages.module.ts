import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PagesController } from './pages.controller';
import { PagesService } from './pages.service';
import { TimelineModule } from '../timeline/timeline.module';

import { FamilyHistoryService } from './history.service';

@Module({ imports: [IdentityModule, TimelineModule], controllers: [PagesController], providers: [PagesService, FamilyHistoryService] })
export class PagesModule {}

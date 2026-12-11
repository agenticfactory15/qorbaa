import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { PagesController } from './pages.controller';
import { PagesService } from './pages.service';
import { TimelineModule } from '../timeline/timeline.module';

import { FamilyHistoryService } from './history.service';
import { CityController } from './city.controller';
import { CityService } from './city.service';

@Module({ imports: [IdentityModule, TimelineModule, AccessModule], controllers: [PagesController, CityController], providers: [PagesService, FamilyHistoryService, CityService], exports: [PagesService] })
export class PagesModule {}

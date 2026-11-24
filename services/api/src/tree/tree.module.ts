import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { TreeController } from './tree.controller';
import { TreeDataController } from './tree-data.controller';
import { TreeDataService } from './tree-data.service';
import { TreeService } from './tree.service';

@Module({ imports: [IdentityModule], controllers: [TreeDataController, TreeController], providers: [TreeService, TreeDataService] })
export class TreeModule {}

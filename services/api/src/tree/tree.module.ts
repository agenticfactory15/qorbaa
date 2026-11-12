import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { TreeController } from './tree.controller';
import { TreeService } from './tree.service';

@Module({ imports: [IdentityModule], controllers: [TreeController], providers: [TreeService] })
export class TreeModule {}

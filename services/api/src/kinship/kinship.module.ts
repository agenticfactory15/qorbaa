import { Global, Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { KinshipService } from './kinship.service';

@Global()
@Module({ imports: [DbModule], providers: [KinshipService], exports: [KinshipService] })
export class KinshipModule {}

import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { ChangesController } from './changes.controller';
import { ChangesService } from './changes.service';

@Global()
@Module({ imports: [IdentityModule], controllers: [ChangesController], providers: [ChangesService], exports: [ChangesService] })
export class ChangesModule {}

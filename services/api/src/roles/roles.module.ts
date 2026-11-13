import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { RolesService } from './roles.service';

@Global()
@Module({ imports: [IdentityModule], providers: [RolesService], exports: [RolesService] })
export class RolesModule {}

import { Global, Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PolicyService } from './policy.service';
import { PrivacyController } from './privacy.controller';

@Global()
@Module({ imports: [IdentityModule], controllers: [PrivacyController], providers: [PolicyService], exports: [PolicyService] })
export class PolicyModule {}

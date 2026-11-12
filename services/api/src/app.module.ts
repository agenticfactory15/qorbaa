import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module';
import { HealthController } from './health.controller';
import { IdentityModule } from './identity/identity.module';
import { InvitesModule } from './invites/invites.module';

// Modules (identity, verification, kinship, policy, …) are added here one by one (SOLUTION-ARCHITECTURE §4).
@Module({ imports: [DbModule, IdentityModule, InvitesModule], controllers: [HealthController] })
export class AppModule {}

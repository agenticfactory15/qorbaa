import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';

// Modules (identity, verification, kinship, policy, …) are added here one by one (SOLUTION-ARCHITECTURE §4).
@Module({ controllers: [HealthController] })
export class AppModule {}

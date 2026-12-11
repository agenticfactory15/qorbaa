import { Module } from '@nestjs/common';
import { JoinModule } from '../join/join.module';
import { MaintenanceService } from './maintenance.service';

@Module({ imports: [JoinModule], providers: [MaintenanceService], exports: [MaintenanceService] })
export class MaintenanceModule {}

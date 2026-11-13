import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { IhsanController } from './ihsan.controller';
import { IhsanService } from './ihsan.service';

@Module({ imports: [IdentityModule], controllers: [IhsanController], providers: [IhsanService] })
export class IhsanModule {}

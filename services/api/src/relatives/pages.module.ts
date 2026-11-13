import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { PagesController } from './pages.controller';
import { PagesService } from './pages.service';

@Module({ imports: [IdentityModule], controllers: [PagesController], providers: [PagesService] })
export class PagesModule {}

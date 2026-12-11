import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';

@Module({ imports: [IdentityModule, AccessModule], controllers: [MessagesController], providers: [MessagesService] })
export class MessagesModule {}

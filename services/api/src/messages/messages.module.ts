import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';

@Module({ imports: [IdentityModule], controllers: [MessagesController], providers: [MessagesService] })
export class MessagesModule {}

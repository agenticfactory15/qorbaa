import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { InboxService } from '../inbox/inbox.service';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

@Module({ imports: [IdentityModule], controllers: [FeedController], providers: [FeedService, InboxService], exports: [InboxService] })
export class FeedModule {}

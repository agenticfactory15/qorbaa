import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { InboxService } from '../inbox/inbox.service';
import { FeedController } from './feed.controller';
import { FeedService } from './feed.service';

@Module({ imports: [IdentityModule, AccessModule], controllers: [FeedController], providers: [FeedService, InboxService], exports: [InboxService] })
export class FeedModule {}

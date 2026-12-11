import { Module } from '@nestjs/common';
import { DbModule } from './db/db.module';
import { HealthController } from './health.controller';
import { IdentityModule } from './identity/identity.module';
import { InvitesModule } from './invites/invites.module';
import { KinshipModule } from './kinship/kinship.module';
import { ProfileModule } from './profile/profile.module';
import { TreeModule } from './tree/tree.module';
import { ChangesModule } from './changes/changes.module';
import { ImportsModule } from './imports/imports.module';
import { PersonsModule } from './persons/persons.module';
import { PolicyModule } from './policy/policy.module';
import { JoinModule } from './join/join.module';
import { FeedModule } from './feed/feed.module';
import { PagesModule } from './relatives/pages.module';
import { CatalogModule } from './catalog/catalog.module';
import { TimelineModule } from './timeline/timeline.module';
import { RolesModule } from './roles/roles.module';
import { IhsanModule } from './ihsan/ihsan.module';
import { ModerationModule } from './moderation/moderation.module';
import { PushModule } from './push/push.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { GamesModule } from './games/games.module';
import { GatheringsModule } from './gatherings/gatherings.module';
import { MessagesModule } from './messages/messages.module';
import { StatsModule } from './stats/stats.module';
import { GovernanceModule } from './governance/governance.module';
import { AccessModule } from './access/access.module';
import { FamilyAppsModule } from './family-apps/family-apps.module';

// Modules (identity, verification, kinship, policy, …) are added here one by one (SOLUTION-ARCHITECTURE §4).
@Module({ imports: [DbModule, KinshipModule, IdentityModule, InvitesModule, ProfileModule, TreeModule, ChangesModule, ImportsModule, PersonsModule, PolicyModule, JoinModule, FeedModule, PagesModule, CatalogModule, TimelineModule, RolesModule, IhsanModule, ModerationModule, PushModule, MaintenanceModule, GamesModule, GatheringsModule, MessagesModule, StatsModule, GovernanceModule, AccessModule, FamilyAppsModule], controllers: [HealthController] })
export class AppModule {}

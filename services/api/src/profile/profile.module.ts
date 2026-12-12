import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { IdentityModule } from '../identity/identity.module';
import { PersonsModule } from '../persons/persons.module';
import { ProfileController } from './profile.controller';
import { PhotoController } from './photo.controller';
import { RemindersController } from './reminders.controller';
import { LifeReviewController } from './life-review.controller';
import { ProfileService } from './profile.service';

@Module({ imports: [DbModule, IdentityModule, PersonsModule], controllers: [ProfileController, PhotoController, RemindersController, LifeReviewController], providers: [ProfileService], exports: [ProfileService] })
export class ProfileModule {}

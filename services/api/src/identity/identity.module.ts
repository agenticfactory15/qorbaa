import { Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { AuthController } from './auth.controller';
import { GOOGLE_HTTP, GoogleService, realHttpPost } from './google.service';
import { MAIL_SENDER, mailSenderFromEnv } from './mail';
import { PasswordsService } from './passwords.service';
import { RateLimiter } from './rate-limit';
import { SessionsService } from './sessions.service';

@Module({
  imports: [DbModule],
  controllers: [AuthController],
  providers: [
    SessionsService, PasswordsService, GoogleService, RateLimiter,
    { provide: MAIL_SENDER, useFactory: () => mailSenderFromEnv() },
    { provide: GOOGLE_HTTP, useValue: realHttpPost },
  ],
  exports: [SessionsService, RateLimiter, GoogleService],
})
export class IdentityModule {}

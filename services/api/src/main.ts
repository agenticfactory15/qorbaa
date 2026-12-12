import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { applyBodyLimits } from './body-limit';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { checkEnv, trustProxy } from './config/env';
import { originGuard, securityHeaders } from './config/security';
import { PG } from './db/db';

async function bootstrap() {
  const { errors, warnings } = checkEnv();
  for (const w of warnings) console.warn(`[config] ${w}`);
  if (errors.length) { for (const e of errors) console.error(`[config] ${e}`); process.exit(78); }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.set('trust proxy', trustProxy());
  applyBodyLimits(app);
  app.use(securityHeaders);
  app.use(originGuard([], app.get(PG)));
  app.setGlobalPrefix('api', { exclude: ['healthz', 'readyz', 'manifest.webmanifest'] });
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, process.env.HOST ?? '0.0.0.0');
  console.log(`qurba-api listening on ${process.env.HOST ?? '0.0.0.0'}:${port}`);
}
void bootstrap();

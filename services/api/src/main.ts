import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { applyBodyLimits } from './body-limit';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { checkEnv, trustProxy } from './config/env';
import { originGuard, securityHeaders } from './config/security';
import { PG } from './db/db';
import { NestLogBridge } from './observability/error-filter';
import { flushLogs, log } from './observability/log';
import { applyObservability } from './observability/setup';

async function bootstrap() {
  const { errors, warnings } = checkEnv();
  // Config messages name a setting, never its value (config/env.ts), so they are kept as text after scrubbing.
  for (const w of warnings) log.warn('config_warning', { operation: 'startup', msg: w });
  if (errors.length) { for (const e of errors) log.error('config_error', { operation: 'startup', msg: e }); process.exit(78); }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: new NestLogBridge() });
  app.set('trust proxy', trustProxy());
  applyObservability(app);
  applyBodyLimits(app);
  app.use(securityHeaders);
  app.use(originGuard([], app.get(PG)));
  app.setGlobalPrefix('api', { exclude: ['healthz', 'readyz', 'manifest.webmanifest'] });
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, process.env.HOST ?? '0.0.0.0');
  // ops/acceptance/e2e-run.cjs waits for this exact line before it probes /healthz.
  console.log(`qurba-api listening on ${process.env.HOST ?? '0.0.0.0'}:${port}`); // console-ok: startup line the acceptance runner waits for
  log.info('api_listening', { operation: 'startup', port });
}
// Last resort: anything that escapes every handler is recorded with its stack, then the process ends as Node would have
// ended it without these handlers (the container restarts it).
const fatal = (event: string) => (e: unknown) => { log.error(event, { operation: 'process' }, e); void flushLogs().finally(() => process.exit(1)); };
process.on('unhandledRejection', fatal('unhandled_rejection'));
process.on('uncaughtException', fatal('uncaught_exception'));
void bootstrap();

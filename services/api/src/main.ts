import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api', { exclude: ['healthz'] });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`qurba-api listening on ${port}`);
}
void bootstrap();

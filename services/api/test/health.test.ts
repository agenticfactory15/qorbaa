import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';

// The pool connects lazily; health needs no database, but the module graph wants a URL.
process.env.DATABASE_URL ??= 'postgres://unused@127.0.0.1:1/unused';

describe('health', () => {
  it('GET /healthz answers ok with no personal data', async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = mod.createNestApplication();
    await app.init();
    const res = await request(app.getHttpServer()).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(Object.keys(res.body).sort()).toEqual(['service', 'status', 'time']);
    await app.close();
  });
});

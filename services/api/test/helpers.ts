import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { AppModule } from '../src/app.module';
import { createPool, migrate, PG } from '../src/db/db';
import { seedDemo, type Demo } from '../src/dev/seed-demo';
import { InvitesService } from '../src/invites/invites.service';

// Shared setup for API tests: a real PostgreSQL whose name ends in _test (wiped before each test), synthetic data (D-057).
export const testUrl = process.env.TEST_DATABASE_URL;

export interface Ctx { pool: Pool; app: INestApplication; demo: Demo; http: () => ReturnType<typeof request> }

export async function startApp(overrides: [unknown, unknown][] = []): Promise<Omit<Ctx, 'demo'>> {
  if (!new URL(testUrl!).pathname.endsWith('_test')) throw new Error('refusing to wipe a database whose name does not end in _test');
  const pool = createPool(testUrl);
  let b = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PG).useValue(pool);
  for (const [token, value] of overrides) b = b.overrideProvider(token).useValue(value);
  const app = (await b.compile()).createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['healthz'] });
  await app.init();
  return { pool, app, http: () => request(app.getHttpServer()) };
}

export async function resetDb(pool: Pool): Promise<Demo> {
  await pool.query('drop schema public cascade; create schema public;');
  await migrate(pool);
  return seedDemo(pool);
}

/** Verifies a seeded person through his personal invitation (father: عبدالله for fahd and noura, خالد for salman) and returns the session cookie. */
export async function verified(ctx: Ctx, key: string, father = key === 'salman' ? 'خالد' : 'عبدالله'): Promise<string> {
  const t = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, ctx.demo.persons[key]!, key);
  const r = await ctx.http().post(`/api/invites/${t}/verify`).send({ fatherName: father });
  if (!r.body.verified) throw new Error(`could not verify ${key}`);
  return String(r.headers['set-cookie']).split(';')[0]!;
}

/**
 * WP1 (D08): a commit sends back the hash of the plan it was reviewed with. Plans the same choices and adds the hash;
 * when the plan itself is refused (an invalid anchor, an ended import…) the body goes unchanged, so the commit's own
 * refusal is what the test checks.
 */
export async function planned<T extends object>(ctx: Pick<Ctx, 'http'>, cookie: string, id: string, body: T): Promise<T & { planHash?: string }> {
  const p = await ctx.http().post(`/api/imports/${id}/plan`).set('cookie', cookie).send(body);
  return p.status === 200 && typeof p.body.planHash === 'string' ? { ...body, planHash: p.body.planHash as string } : body;
}

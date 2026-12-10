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

/**
 * Verifies a seeded person through his personal invitation (father: عبدالله for fahd and noura, خالد for salman) and returns the session cookie.
 * D-279: the invitation comes from خالد, so it never asks for his name: for salman (whose father he is) the check asks the
 * grandfather (or else the mother), and the helper answers that from the seeded tree. Every other case answers `father`.
 */
export async function verified(ctx: Ctx, key: string, father = key === 'salman' ? 'خالد' : 'عبدالله'): Promise<string> {
  const person = ctx.demo.persons[key]!;
  const t = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, person, key);
  const { checkWith } = (await ctx.http().get(`/api/invites/${t}`)).body as { checkWith?: string };
  const answer = checkWith === 'grandfather' || checkWith === 'mother' ? await checkedRelative(ctx.pool, person, checkWith) : father;
  const r = await ctx.http().post(`/api/invites/${t}/verify`).send({ fatherName: answer });
  if (!r.body.verified) throw new Error(`could not verify ${key}`);
  return String(r.headers['set-cookie']).split(';')[0]!;
}

/** The given name the D-279 check asks for instead of the father's: the father's father, or the mother. */
async function checkedRelative(pool: Pool, person: string, about: 'grandfather' | 'mother'): Promise<string> {
  const parent = `select a.person_id as id, p.gender from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                    join person p on p.id = a.person_id where b.person_id = $1 and r.type = 'PARENT_OF' and r.status = 'confirmed'`;
  const parents = (await pool.query<{ id: string; gender: string }>(parent, [person])).rows;
  const target = about === 'mother' ? parents.find(x => x.gender === 'f')?.id
    : (await pool.query<{ id: string; gender: string }>(parent, [parents.find(x => x.gender === 'm')?.id])).rows.find(x => x.gender === 'm')?.id;
  return (await pool.query<{ given: string }>('select given from person_name where person_id = $1', [target])).rows[0]?.given ?? '';
}

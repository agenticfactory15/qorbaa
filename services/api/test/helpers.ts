import 'reflect-metadata';
import { applyBodyLimits } from '../src/body-limit';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { AppModule } from '../src/app.module';
import { createPool, migrate, PG } from '../src/db/db';
import { seedDemo, type Demo } from '../src/dev/seed-demo';
import { InvitesService } from '../src/invites/invites.service';
import { applyObservability } from '../src/observability/setup';

// Shared setup for API tests: a real PostgreSQL whose name ends in _test (wiped before each test), synthetic data (D-057).
export const testUrl = process.env.TEST_DATABASE_URL;

export interface Ctx { pool: Pool; app: INestApplication; demo: Demo; http: () => ReturnType<typeof request> }

export async function startApp(overrides: [unknown, unknown][] = []): Promise<Omit<Ctx, 'demo'>> {
  if (!new URL(testUrl!).pathname.endsWith('_test')) throw new Error('refusing to wipe a database whose name does not end in _test');
  const pool = createPool(testUrl);
  let b = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PG).useValue(pool);
  for (const [token, value] of overrides) b = b.overrideProvider(token).useValue(value);
  const app = (await b.compile()).createNestApplication();
  applyObservability(app); // same request ids, records and exception filter as main.ts (D-300)
  applyBodyLimits(app); // same request limits as main.ts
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

type Res = { status: number; body: any };
type Pending = Promise<Res> & { expect(status: number, body?: unknown): Pending };
const pending = (run: Promise<Res>): Pending => Object.assign(run, {
  expect: (status: number, body?: unknown) => pending(run.then(r => {
    if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${JSON.stringify(r.body)}`);
    if (body !== undefined && JSON.stringify(r.body) !== JSON.stringify(body)) throw new Error(`expected body ${JSON.stringify(body)}, got ${JSON.stringify(r.body)}`);
    return r;
  })),
});

/**
 * WP2 (contract C2): adds a relative the way the app does since the preview step. It previews; when the preview shows a
 * match the member has not chosen yet (search mode), it stops there as the app does and answers 409
 * `relative_match_found`; otherwise it saves with `confirm: true` and the preview's fingerprint. A preview with no
 * fingerprint (a question) answers with the existing code the server put in `reason`.
 * Tests of the preview/confirm contract itself are in relatives-preview.test.ts.
 */
export function addRelative(agent: ReturnType<typeof request>, cookie: string, path: string, body: Record<string, any>): Pending {
  return pending((async () => {
    const pv = await agent.post(`${path}/preview`).set('cookie', cookie).send(body);
    if (pv.status !== 200) return pv;
    const o = pv.body.outcome as string;
    if ((o === 'will_link_existing' || o === 'will_link_other_family') && body?.options?.match === 'search') return { status: 409, body: { error: 'relative_match_found' } };
    // A question or a refusal at preview keeps its existing code in `reason`, as the old single step answered it.
    if (!pv.body.fingerprint) return { status: 409, body: pv.body.reason };
    return await agent.post(path).set('cookie', cookie).send({ ...body, confirm: true, fingerprint: pv.body.fingerprint });
  })());
}

/** WP2 part 3 (F3-01/F3-03): profile kin additions follow the same preview+confirm contract. */
export function addKin(agent: ReturnType<typeof request>, cookie: string, body: Record<string, any>): Pending {
  return pending((async () => {
    const pv = await agent.post('/api/profile/kin/preview').set('cookie', cookie).send(body);
    if (pv.status !== 200) return pv;
    if (!pv.body.fingerprint) return { status: 409, body: pv.body.reason };
    return await agent.post('/api/profile/kin').set('cookie', cookie).send({ ...body, confirm: true, fingerprint: pv.body.fingerprint });
  })());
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

/** The given name the D-279 check asks for instead of the father's: the father's father, or the mother. */
async function checkedRelative(pool: Pool, person: string, about: 'grandfather' | 'mother'): Promise<string> {
  const parent = `select a.person_id as id, p.gender from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                    join person p on p.id = a.person_id where b.person_id = $1 and r.type = 'PARENT_OF' and r.status = 'confirmed'`;
  const parents = (await pool.query<{ id: string; gender: string }>(parent, [person])).rows;
  const target = about === 'mother' ? parents.find(x => x.gender === 'f')?.id
    : (await pool.query<{ id: string; gender: string }>(parent, [parents.find(x => x.gender === 'm')?.id])).rows.find(x => x.gender === 'm')?.id;
  return (await pool.query<{ given: string }>('select given from person_name where person_id = $1', [target])).rows[0]?.given ?? '';
}

/** D-280: prepare the exact fingerprint the member confirms. */
export async function rollbackPreview(http: Ctx['http'], cookie: string, id: string) {
  const response = await http().post(`/api/imports/${id}/rollback/preview`).set('cookie', cookie).expect(200);
  return response.body as { fingerprint: string; removed: number; kept: number; laterEdits: { links: number; data: number } };
}

import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { createPool, migrate, PG } from '../src/db/db';
import { seedDemo, type Demo } from '../src/dev/seed-demo';
import { InvitesService } from '../src/invites/invites.service';

// Runs against a real PostgreSQL (no fakes). The database name must end in _test because every run wipes it.
const url = process.env.TEST_DATABASE_URL;
if (!url) console.warn('TEST_DATABASE_URL not set: invitation tests are SKIPPED (CI always sets it).');

describe.skipIf(!url)('personal invitation always asks a question when it can', () => {
  let pool: Pool, app: INestApplication, demo: Demo, invites: InvitesService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    if (!new URL(url!).pathname.endsWith('_test')) throw new Error('refusing to wipe a database whose name does not end in _test');
    pool = createPool(url);
    const mod = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(PG).useValue(pool).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api', { exclude: ['healthz'] });
    await app.init();
    invites = app.get(InvitesService);
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(async () => {
    await pool.query('drop schema public cascade; create schema public;');
    await migrate(pool);
    demo = await seedDemo(pool);
  });
  // Owner report 2026-12-13: a father invited his son and the son got «لا يتوفر سؤال تحقق آمن…». When the father is the
  // inviter and the grandfather is shown on the invitation, a brother or sister, then a paternal uncle, is asked.
  const child = async (key: string, given: string, gender: 'm' | 'f', fatherId: string) => {
    const p = (await pool.query<{ id: string }>('insert into person (gender, life_status) values ($1, \'alive\') returning id', [gender])).rows[0]!.id;
    await pool.query('insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $2)', [p, given, demo.family]);
    const rec = (await pool.query<{ id: string }>("insert into person_record (person_id, source) values ($1, 'user') returning id", [p])).rows[0]!.id;
    const fr = (await pool.query<{ id: string }>('select id from person_record where person_id = $1', [fatherId])).rows[0]!.id;
    await pool.query("insert into relation (type, from_record, to_record) values ('PARENT_OF', $1, $2)", [fr, rec]);
    return p;
  };
  const sonInvite = () => invites.createPersonal(demo.inviterAccountId, demo.persons.salman!, 'سلمان بن خالد بن سعد');

  it('asks for a brother or sister when the father invites and the grandfather is on the invitation', async () => {
    await child('turki', 'تركي', 'm', demo.persons.khalid!);
    const t = await sonInvite();
    const v = (await http().get(`/api/invites/${t}`)).body;
    expect(v.checkWith).toBe('sibling');
    expect(v.fallback).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain('تركي');
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'خالد' })).body.verified).toBe(false);
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'تركي' })).body.verified).toBe(true);
  });

  it('asks for a paternal uncle when no brother or sister is recorded', async () => {
    await child('majid', 'ماجد', 'm', demo.persons.saad!);
    const t = await sonInvite();
    expect((await http().get(`/api/invites/${t}`)).body.checkWith).toBe('uncle');
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'ماجد' })).body.verified).toBe(true);
  });

  it('still falls back to the relatives when the tree knows none of these', async () => {
    const t = await sonInvite();
    expect((await http().get(`/api/invites/${t}`)).body).toMatchObject({ fallback: 'relatives_confirm' });
  });
});

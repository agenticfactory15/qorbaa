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

describe.skipIf(!url)('personal invitation (UX-SPEC §8.1)', () => {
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
  const newInvite = () => invites.createPersonal(demo.inviterAccountId, demo.persons.fahd!, 'فهد');

  it('shows the welcome data and never the stored father name', async () => {
    const t = await newInvite();
    const r = await http().get(`/api/invites/${t}`);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ kind: 'personal', state: 'open', inviteeName: 'فهد', inviterName: 'خالد', givenName: 'فهد', familyName: 'الاصطناعي', attemptsLeft: 10, returning: false, checkWith: 'father' });
    expect(JSON.stringify(r.body)).not.toContain('عبدالله');
  });

  // Owner, 2026-11-25: a wife's father was never entered, so she is asked her husband's first name.
  describe('a wife with no father in the tree', () => {
    const wife = async (withHusband: boolean) => {
      const p = (await pool.query<{ id: string }>(`insert into person (gender, life_status) values ('f', 'alive') returning id`)).rows[0]!.id;
      await pool.query('insert into person_name (person_id, given, family, search_key) values ($1, $2, $3, $4)', [p, 'منيرة', demo.family, 'منيره']);
      const rec = (await pool.query<{ id: string }>(`insert into person_record (person_id, source) values ($1, 'user') returning id`, [p])).rows[0]!.id;
      if (withHusband) {
        const husband = (await pool.query<{ id: string }>('select id from person_record where person_id = $1', [demo.persons.fahd])).rows[0]!.id;
        await pool.query(`insert into relation (type, from_record, to_record) values ('SPOUSE_OF', $1, $2)`, [husband, rec]);
      }
      return invites.createPersonal(demo.inviterAccountId, p, 'منيرة');
    };

    it('asks for the husband and accepts his normalised first name; the father\'s name does not work', async () => {
      const t = await wife(true);
      expect((await http().get(`/api/invites/${t}`)).body.checkWith).toBe('husband');
      expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(false);
      const ok = await http().post(`/api/invites/${t}/verify`).send({ fatherName: ' فَهْد ' });
      expect(ok.body.verified).toBe(true);
    });

    it('a woman whose father is in the tree is still asked the father, never the husband', async () => {
      const t = await invites.createPersonal(demo.inviterAccountId, demo.persons.noura!, 'نورة');
      expect((await http().get(`/api/invites/${t}`)).body.checkWith).toBe('father');
      expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبد الله' })).body.verified).toBe(true);
    });

    it('with neither father nor husband (nor a child) known there is no safe question: the relatives confirm instead (GAP-R3)', async () => {
      const t = await wife(false);
      expect((await http().get(`/api/invites/${t}`)).body).toMatchObject({ fallback: 'relatives_confirm', attemptsLeft: 10 });
      expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'فهد' })).body).toMatchObject({ verified: false, fallback: 'relatives_confirm', attemptsLeft: 10 });
    });
  });

  it('unknown or malformed tokens are 404', async () => {
    expect((await http().get('/api/invites/nope')).status).toBe(404);
    expect((await http().get(`/api/invites/${'a'.repeat(43)}`)).status).toBe(404);
    expect((await http().post(`/api/invites/${'a'.repeat(43)}/verify`).send({ fatherName: 'x' })).status).toBe(404);
  });

  it('verifies with a normalised father name, opens a session and tells the inviter', async () => {
    const t = await newInvite();
    const r = await http().post(`/api/invites/${t}/verify`).send({ fatherName: ' عبد اللّه ' });
    expect(r.status).toBe(200);
    expect(r.body.verified).toBe(true);
    expect(r.body.state).toBe('used');
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/qurba_session=[A-Za-z0-9_-]{43}/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const p = await pool.query('select account_id, life_status from person where id = $1', [demo.persons.fahd]);
    expect(p.rows[0].account_id).toBeTruthy();
    const inbox = await pool.query('select kind, object_ref from inbox_item where account_id = $1', [demo.inviterAccountId]);
    expect(inbox.rows).toEqual([{ kind: 'invitee_joined', object_ref: `person:${demo.persons.fahd}` }]);
    expect((await pool.query(`select state from verification_case`)).rows).toEqual([{ state: 'verified' }]);
    expect((await pool.query('select count(*)::int as n from session')).rows[0].n).toBe(1);
    // Until he saves a sign-in the same link brings him back to the SAME account (owner's review); no second account.
    const again = await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' });
    expect(again.body.verified).toBe(true);
    expect((await pool.query('select account_id from person where id = $1', [demo.persons.fahd])).rows[0].account_id).toBe(p.rows[0].account_id);
    expect((await pool.query('select count(*)::int as n from account')).rows[0].n).toBe(2);
  });

  it('locks after ten wrong names (D-303), and the right name no longer works', async () => {
    const t = await newInvite();
    for (const left of [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]) {
      const r = await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'سعد' });
      expect(r.body).toMatchObject({ verified: false, attemptsLeft: left });
    }
    const locked = await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' });
    expect(locked.body).toMatchObject({ verified: false, state: 'locked', attemptsLeft: 0 });
    expect((await pool.query('select count(*)::int as n from account')).rows[0].n).toBe(1); // only the inviter
  });

  it('«لست أنا» closes the link, tells the inviter and stores nothing about the visitor', async () => {
    const t = await newInvite();
    const r = await http().post(`/api/invites/${t}/not-me`);
    expect(r.body.state).toBe('declined');
    const inbox = await pool.query('select kind from inbox_item where account_id = $1', [demo.inviterAccountId]);
    expect(inbox.rows).toEqual([{ kind: 'invite_not_him' }]);
    expect((await pool.query('select count(*)::int as n from account')).rows[0].n).toBe(1);
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(false);
  });

  it('an expired link cannot be used', async () => {
    const t = await newInvite();
    await pool.query(`update invite set expires_at = now() - interval '1 minute'`);
    expect((await http().get(`/api/invites/${t}`)).body.state).toBe('expired');
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(false);
  });

  it('two parallel correct answers create one account only', async () => {
    const t = await newInvite();
    const [a, b] = await Promise.all([1, 2].map(() => http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })));
    // The row lock serialises them. The first creates the account; the second, depending on timing, either finds it
    // and reopens the SAME account (the link stays valid until a sign-in is saved) or arrives too late to matter.
    // Either way there is exactly one new account, and the person points to it.
    expect([a!.body.verified, b!.body.verified].filter(Boolean).length).toBeGreaterThanOrEqual(1);
    expect((await pool.query('select count(*)::int as n from account')).rows[0].n).toBe(2);
    const p = (await pool.query('select account_id from person where id = $1', [demo.persons.fahd])).rows[0].account_id;
    expect((await pool.query('select count(*)::int as n from person where account_id = $1', [p])).rows[0].n).toBe(1);
  });

  it('a used invitation detached from its person remains closed even with no saved credential', async () => {
    const t = await newInvite();
    const path = `/api/invites/${t}`;
    expect((await http().post(`${path}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(true);
    const personId = demo.persons.fahd;
    const acc = (await pool.query('select account_id from person where id = $1', [personId])).rows[0].account_id;
    expect((await pool.query('select count(*)::int as n from credential where account_id = $1', [acc])).rows[0].n).toBe(0);
    await pool.query('update person set account_id = null where id = $1', [personId]);
    expect((await http().get(path)).body).toMatchObject({ state: 'used', returning: false });
    const result = await http().post(`${path}/verify`).send({ fatherName: 'عبدالله' });
    expect(result.body.verified).toBe(false);
    expect(result.headers['set-cookie']).toBeUndefined();
    expect((await pool.query('select account_id from person where id = $1', [personId])).rows[0].account_id).toBeNull();
  });

  it('D-148: a member with no e-mail keeps entering by his own link after it expires; once he saves a sign-in it is closed', async () => {
    const t = await newInvite();
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' })).body.verified).toBe(true);
    await pool.query(`update invite set expires_at = now() - interval '1 day'`);
    expect((await http().get(`/api/invites/${t}`)).body).toMatchObject({ state: 'open', returning: true });
    expect((await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'سعد' })).body.verified).toBe(false); // still his father's name
    const again = await http().post(`/api/invites/${t}/verify`).send({ fatherName: 'عبدالله' });
    expect(again.body.verified).toBe(true);
    // An unused link that expired stays expired.
    const t2 = await invites.createPersonal(demo.inviterAccountId, demo.persons.noura!, 'نورة');
    await pool.query(`update invite set expires_at = now() - interval '1 day' where used_at is null`);
    expect((await http().get(`/api/invites/${t2}`)).body.state).toBe('expired');
    // He saves a sign-in: the link no longer opens his account.
    const acc = (await pool.query('select account_id from person where id = $1', [demo.persons.fahd])).rows[0].account_id;
    await pool.query(`insert into credential (account_id, kind, email, password_hash) values ($1, 'password', 'f@example.test', 'x')`, [acc]);
    expect((await http().get(`/api/invites/${t}`)).body.state).toBe('used');
  });
});

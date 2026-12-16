import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tx } from '../src/db/db';
import { SESSION_COOKIE } from '../src/identity/session';
import { SessionsService } from '../src/identity/sessions.service';
import { hashToken } from '../src/invites/tokens';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-296 (D-295 item 28): a public claim is verified only after right answers to two questions of different relation
// kinds; the family's moderators are told after the join and may answer «ليس هو». Synthetic names only (D-057).
describe.skipIf(!testUrl)('D-296: two questions and «ليس هو»', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const salman = { given: 'سلمان', father: 'خالد', grandfather: 'سعد' };
  const openClaim = () => http().post('/api/join/claim').send({ family: 'الاصطناعي', name: salman });
  const answer = (q: { token: string; attempt: number }, given: string) => http().post('/api/join/answer').send({ token: q.token, attempt: q.attempt, answer: given });
  const family = async () => (await ctx.pool.query<{ group_id: string }>('select group_id from membership where person_id = $1', [P().salman])).rows[0]!.group_id;
  const accountOf = async () => (await ctx.pool.query<{ account_id: string | null }>('select account_id from person where id = $1', [P().salman])).rows[0]!.account_id;
  const cookieFor = async (account: string) => `${SESSION_COOKIE}=${await ctx.app.get(SessionsService).create(account, 'test')}`;
  const moderator = async (account: string, group: string, ended = false) => ctx.pool.query(
    `insert into role_assignment (account_id, role, scope_type, scope_id, ends) values ($1, 'family_moderator', 'group', $2, ${ended ? 'now()' : 'null'})`, [account, group]);

  /** سلمان's mother هدى, brother مروان and sister أمل (two sibling questions would be the same kind). */
  async function relatives(which: ('mother' | 'brother' | 'sister')[]) {
    await tx(ctx.pool, async c => {
      const rec = async (id: string) => (await c.query<{ id: string }>('select id from person_record where person_id = $1', [id])).rows[0]!.id;
      const father = await rec(P().khalid!), self = await rec(P().salman!);
      const cs = await changeSet(c, null, 'test.relatives', {});
      if (which.includes('mother')) await addRelation(c, 'PARENT_OF', (await createPerson(c, { name: { given: 'هدى' }, gender: 'f', life: 'alive', createdBy: null })).recordId, self, 'confirmed', null, cs);
      if (which.includes('brother')) await addRelation(c, 'PARENT_OF', father, (await createPerson(c, { name: { given: 'مروان' }, gender: 'm', life: 'alive', createdBy: null })).recordId, 'confirmed', null, cs);
      if (which.includes('sister')) await addRelation(c, 'PARENT_OF', father, (await createPerson(c, { name: { given: 'أمل' }, gender: 'f', life: 'alive', createdBy: null })).recordId, 'confirmed', null, cs);
      await refreshAll(c);
    });
  }
  /** Joins سلمان through both questions; returns his cookie. */
  async function join(): Promise<string> {
    const q1 = (await openClaim()).body;
    const q2 = (await answer(q1, 'هدى')).body;
    const r = await answer(q2, 'مروان');
    expect(r.body).toEqual({ state: 'verified' });
    return String(r.headers['set-cookie']).split(';')[0]!;
  }

  it('one right answer is not enough: it asks a second question of another kind, and only the second right answer verifies', async () => {
    await relatives(['mother', 'brother', 'sister']);
    const q1 = (await openClaim()).body;
    expect(q1).toMatchObject({ state: 'question', question: 1, total: 2, passed: 0, prompt: 'ما الاسم الأول لوالدتك؟' });
    // Brother and sister are one kind (siblings): only one of them is asked.
    expect((await ctx.pool.query('select questions from join_challenge')).rows[0].questions).toEqual(['mother', 'brother']);
    const r1 = await answer(q1, 'هدى');
    expect(r1.headers['set-cookie']).toBeUndefined();
    expect(r1.body).toMatchObject({ state: 'question', question: 2, passed: 1, attempt: 2 });
    expect(await accountOf()).toBeNull();
    // The same name again does not answer the other question.
    const r2 = await answer(r1.body, 'هدى');
    expect(r2.body).toMatchObject({ state: 'question', question: 2, passed: 1, attempt: 3 });
    expect(await accountOf()).toBeNull();
    const r3 = await answer(r2.body, 'مروان');
    expect(r3.body).toEqual({ state: 'verified' });
    expect(await accountOf()).not.toBeNull();
  });

  it('fewer than two kinds of relatives: the personal invitation, never a single question', async () => {
    await relatives(['brother', 'sister']);
    expect((await openClaim()).body).toMatchObject({ state: 'invite' });
    expect((await ctx.pool.query('select count(*)::int as n from join_challenge')).rows[0].n).toBe(0);
  });

  it('when the questions left cannot bring two right answers it ends at once, and the 1-day lock holds on re-opening', async () => {
    await relatives(['mother', 'brother']);
    let q = (await openClaim()).body;
    q = (await answer(q, 'خطأ')).body;
    expect(q).toMatchObject({ state: 'question', question: 1, attempt: 1 });
    q = (await answer(q, 'خطأ')).body;
    expect(q).toMatchObject({ state: 'invite' }); // the second question alone could not verify
    const row = (await ctx.pool.query(`select attempts, expires_at > now() + interval '23 hours' as locked from join_challenge`)).rows[0];
    expect(row).toEqual({ attempts: 4, locked: true });
    expect((await openClaim()).body).toMatchObject({ state: 'invite' });
    expect(await accountOf()).toBeNull();
  });

  it('a right answer then two wrong ones ends without verifying; re-opening keeps the progress and the tries', async () => {
    await relatives(['mother', 'brother']);
    const q1 = (await openClaim()).body;
    await answer(q1, 'هدى');
    // Re-opening gives a new token (as before) but keeps the right answer and the tries.
    const q2 = (await openClaim()).body;
    expect(q2).toMatchObject({ state: 'question', question: 2, passed: 1, attempt: 2 });
    const q3 = (await answer(q2, 'خطأ')).body;
    expect(q3).toMatchObject({ state: 'question', question: 2, attempt: 3 });
    expect((await answer(q3, 'خطأ')).body).toMatchObject({ state: 'invite' });
    expect(await accountOf()).toBeNull();
  });

  it('the answer limits still hold (per person per day)', async () => {
    await relatives(['mother', 'brother']);
    const q = (await openClaim()).body;
    for (let i = 0; i < 12; i++) await ctx.pool.query(`insert into rate_event (bucket, key_hash) values ('join:answer:person', $1)`, [hashToken(P().salman!)]);
    const r = await answer(q, 'هدى');
    expect(r.status).toBe(429);
    expect(await accountOf()).toBeNull();
  });

  it('after the join every active moderator of the family is told (not an ended one, not another family\'s)', async () => {
    await relatives(['mother', 'brother']);
    const g = await family();
    await verified(ctx, 'fahd');
    const fahdAccount = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [P().fahd])).rows[0]!.account_id;
    const ended = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
    const other = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
    const otherFamily = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'المختبر') returning id`)).rows[0]!.id;
    await moderator(ctx.demo.inviterAccountId, g);
    await moderator(fahdAccount, g);
    await moderator(ended, g, true);
    await moderator(other, otherFamily);
    await join();
    const told = (await ctx.pool.query<{ account_id: string }>(`select account_id from inbox_item where kind = 'public_join' order by account_id`)).rows.map(r => r.account_id);
    expect(told.sort()).toEqual([ctx.demo.inviterAccountId, fahdAccount].sort());
    const list = (await http().get('/api/claims/joined').set('cookie', await cookieFor(ctx.demo.inviterAccountId))).body;
    expect(list).toMatchObject([{ nasab: expect.stringContaining('سلمان'), targetId: P().salman }]);
    expect((await http().get('/api/claims/joined').set('cookie', await cookieFor(other))).body).toEqual([]);
  });

  it('«ليس هو»: only a moderator of that family; the account loses the place and its sessions, the tree stays; idempotent and audited', async () => {
    await relatives(['mother', 'brother']);
    const g = await family();
    const mod = ctx.demo.inviterAccountId;
    await moderator(mod, g);
    const other = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
    const otherFamily = (await ctx.pool.query<{ id: string }>(`insert into kin_group (kind, name) values ('family', 'المختبر') returning id`)).rows[0]!.id;
    await moderator(other, otherFamily);
    const plain = await verified(ctx, 'fahd'); // a verified relative, not a moderator
    const salmanCookie = await join();
    const joined = await accountOf();
    const caseId = (await ctx.pool.query<{ id: string }>(`select id from verification_case where method = 'public_match' and subject_account_id = $1`, [joined])).rows[0]!.id;
    const persons = (await ctx.pool.query('select count(*)::int as n from person')).rows[0].n;

    for (const cookie of [plain, await cookieFor(other), salmanCookie]) {
      const r = await http().post(`/api/claims/${caseId}/not-him`).set('cookie', cookie);
      expect(r.status).toBe(404);
    }
    expect(await accountOf()).toBe(joined);
    expect((await http().post('/api/claims/not-a-case/not-him').set('cookie', await cookieFor(mod))).status).toBe(404);

    const modCookie = await cookieFor(mod);
    const r = await http().post(`/api/claims/${caseId}/not-him`).set('cookie', modCookie);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ state: 'detached' });
    expect(await accountOf()).toBeNull();
    expect((await http().get('/api/auth/me').set('cookie', salmanCookie)).status).toBe(401);
    expect((await ctx.pool.query('select count(*)::int as n from person')).rows[0].n).toBe(persons);
    expect((await ctx.pool.query('select removed_at from person where id = $1', [P().salman])).rows[0].removed_at).toBeNull();
    expect((await ctx.pool.query('select state from verification_case where id = $1', [caseId])).rows[0].state).toBe('rejected');
    expect((await ctx.pool.query(`select count(*)::int as n from inbox_item where kind = 'public_join'`)).rows[0].n).toBe(0);

    const again = await http().post(`/api/claims/${caseId}/not-him`).set('cookie', modCookie);
    expect(again.status).toBe(200);
    expect((await ctx.pool.query(`select count(*)::int as n from audit_log where action = 'claim.not_him' and object_ref = $1`, [`case:${caseId}`])).rows[0].n).toBe(1);
    expect((await http().get('/api/claims/joined').set('cookie', modCookie)).body).toEqual([]);
  });

  it('a former moderator (role ended) can no longer answer «ليس هو»', async () => {
    await relatives(['mother', 'brother']);
    const g = await family();
    const former = (await ctx.pool.query<{ id: string }>('insert into account default values returning id')).rows[0]!.id;
    await moderator(former, g, true);
    await join();
    const caseId = (await ctx.pool.query<{ id: string }>(`select id from verification_case where method = 'public_match'`)).rows[0]!.id;
    expect((await http().post(`/api/claims/${caseId}/not-him`).set('cookie', await cookieFor(former))).status).toBe(404);
    expect(await accountOf()).not.toBeNull();
  });
});

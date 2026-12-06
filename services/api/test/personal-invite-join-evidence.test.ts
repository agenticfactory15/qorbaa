import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { tx } from '../src/db/db';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { InvitesService } from '../src/invites/invites.service';
import { hashToken, newToken } from '../src/invites/tokens';
import { resetDb, startApp, testUrl, type Ctx } from './helpers';

let runtime: Omit<Ctx, 'demo'>;
let ctx: Ctx;
beforeAll(async () => { if (testUrl) runtime = await startApp(); });
afterAll(async () => { await runtime?.app.close(); });
beforeEach(async () => { if (testUrl) ctx = { ...runtime, demo: await resetDb(runtime.pool) }; });

async function prepare() {
  const person = ctx.demo.persons.fahd!;
  const inviter = ctx.demo.inviterAccountId;
  const family = (await ctx.pool.query<{ group_id: string }>(
    "select group_id from membership where person_id = $1 and basis = 'lineage' and status = 'active'", [person],
  )).rows[0]!.group_id;
  const token = await ctx.app.get(InvitesService).createPersonal(inviter, person, 'فهد');
  const accept = (fatherName = 'عبدالله') => ctx.http().post(`/api/invites/${token}/verify`).send({ fatherName });
  return { person, inviter, family, token, accept };
}
const evidence = () => ctx.pool.query('select * from personal_invite_join_evidence');

it.skipIf(!testUrl)('records only the first verified same-family personal join', async () => {
  const { person, inviter, family, token, accept } = await prepare();
  expect((await ctx.http().get(`/api/invites/${token}`)).status).toBe(200);
  expect((await accept('سعد')).body.verified).toBe(false);
  expect((await evidence()).rows).toEqual([]);
  const attempts = await Promise.all([accept(), accept()]);
  expect(attempts.some(r => r.body.verified === true)).toBe(true);
  expect((await accept()).body.verified).toBe(true);
  const member = (await ctx.pool.query<{ account_id: string }>(
    'select account_id from person where id = $1', [person],
  )).rows[0]!.account_id;
  expect((await evidence()).rows).toEqual([expect.objectContaining({
    inviter_account_id: inviter, joined_person_id: person, joined_account_id: member, family_id: family,
  })]);
  const verified = attempts.find(r => r.body.verified === true)!;
  expect(verified.body).not.toHaveProperty('family_id');
  expect(verified.body).not.toHaveProperty('joined_account_id');
});
it.skipIf(!testUrl)('allows invited join without evidence when a unique authorized family cannot be established', async () => {
  const { person, accept } = await prepare();
  const alternate = (await ctx.pool.query<{ id: string }>(
    "insert into kin_group (kind, name) values ('family', 'QA-AMBIGUOUS') returning id",
  )).rows[0]!.id;
  await ctx.pool.query("insert into membership (person_id, group_id, basis) values ($1, $2, 'lineage')", [person, alternate]);
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toEqual([]);
});
it.skipIf(!testUrl)('does not re-credit a separately verified target without a current account', async () => {
  const { person, inviter, accept } = await prepare();
  await ctx.pool.query(
    `insert into verification_case (subject_account_id, method, target_person_id, required_yes, state, closed_at)
     values ($1, 'record_claim', $2, 0, 'verified', now() - interval '1 day')`, [inviter, person],
  );
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toEqual([]);
});
it.skipIf(!testUrl)('rolls evidence back when a subsequent session insert aborts the personal join', async () => {
  const { person, inviter, token, accept } = await prepare();
  const snapshot = async () => ({
    invite: (await ctx.pool.query(
      'select used_at, declined_at, attempts from invite where token_hash = $1', [hashToken(token)],
    )).rows,
    cases: (await ctx.pool.query(
      'select id, state, closed_at from verification_case where target_person_id = $1 order by id', [person],
    )).rows,
    inbox: (await ctx.pool.query(
      'select kind, object_ref, dedupe_key from inbox_item where account_id = $1 order by kind, object_ref, dedupe_key', [inviter],
    )).rows,
  });
  const before = await snapshot();
  await ctx.pool.query(`
    create function qa_reject_invite_session() returns trigger language plpgsql as $$
    begin raise exception 'QA rollback after evidence'; end; $$;
    create trigger qa_reject_invite_session before insert on session
      for each row execute function qa_reject_invite_session();
  `);
  expect((await accept()).status).toBe(500);
  expect((await evidence()).rows).toEqual([]);
  expect((await ctx.pool.query('select account_id from person where id = $1', [person])).rows[0]!.account_id).toBeNull();
  expect(await snapshot()).toEqual(before);
  await ctx.pool.query('drop trigger qa_reject_invite_session on session; drop function qa_reject_invite_session()');
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toHaveLength(1);
});

// These fixture writes arrange legal synthetic states; attribution always uses real verify routes.
it.skipIf(!testUrl)('uses event-time inviter family membership, not membership at issuance', async () => {
  const { inviter, family, accept } = await prepare();
  await ctx.pool.query(
    "delete from membership where group_id = $1 and person_id = (select id from person where account_id = $2)",
    [family, inviter],
  );
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toEqual([]);
});

it.skipIf(!testUrl)('does not attribute a first join to a soft-deleted inviter', async () => {
  const { inviter, accept } = await prepare();
  await ctx.pool.query("update account set status = 'deleted' where id = $1", [inviter]);
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toEqual([]);
});

it.skipIf(!testUrl).each(['archived', 'merged'])('excludes a %s event-time family', async (state) => {
  const { family, accept } = await prepare();
  if (state === 'archived') {
    await ctx.pool.query('update kin_group set archived_at = now() where id = $1', [family]);
  } else {
    const survivor = (await ctx.pool.query<{ id: string }>(
      "insert into kin_group (kind, name) values ('family', 'QA-SURVIVOR') returning id",
    )).rows[0]!.id;
    await ctx.pool.query('update kin_group set merged_into = $2 where id = $1', [family, survivor]);
  }
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toEqual([]);
});

it.skipIf(!testUrl).each(['source', 'target'])('excludes applied identity history on the %s side', async (side) => {
  const { person, inviter, accept } = await prepare();
  await tx(ctx.pool, async c => {
    const duplicate = await createPerson(c, { name: { given: 'منصور' }, gender: 'm', life: 'alive', createdBy: inviter });
    const from = side === 'source' ? person : duplicate.personId;
    const to = side === 'source' ? duplicate.personId : person;
    const cs = await changeSet(c, inviter, 'test.identity_history', {});
    // One attached historical record, not the live invitation record or its kinship.
    await c.query('update person_record set person_id = $2 where id = $1', [duplicate.recordId, to]);
    await c.query(
      `insert into identity_link (record_id, from_person_id, to_person_id, change_set_id, actor, reason, state, applied_at)
       values ($1, $2, $3, $4, $5, 'synthetic historical identity', 'applied', now())`,
      [duplicate.recordId, from, to, cs, inviter],
    );
  });
  expect((await accept()).body.verified).toBe(true);
  expect((await evidence()).rows).toEqual([]);
});

it.skipIf(!testUrl)('does not attribute a genuine public family claim to personal invitation evidence', async () => {
  const { family, inviter } = await prepare();
  const target = ctx.demo.persons.salman!;
  await tx(ctx.pool, async c => {
    const rec = async (id: string) => (await c.query<{ id: string }>(
      'select id from person_record where person_id = $1', [id],
    )).rows[0]!.id;
    const change = await changeSet(c, null, 'test.relatives', {});
    const mother = await createPerson(c, { name: { given: 'هدى' }, gender: 'f', life: 'alive', createdBy: null });
    const brother = await createPerson(c, { name: { given: 'مروان' }, gender: 'm', life: 'alive', createdBy: null });
    const sister = await createPerson(c, { name: { given: 'أمل' }, gender: 'f', life: 'alive', createdBy: null });
    await addRelation(c, 'PARENT_OF', mother.recordId, await rec(target), 'confirmed', null, change);
    await addRelation(c, 'PARENT_OF', await rec(ctx.demo.persons.khalid!), brother.recordId, 'confirmed', null, change);
    await addRelation(c, 'PARENT_OF', await rec(ctx.demo.persons.khalid!), sister.recordId, 'confirmed', null, change);
    await refreshAll(c);
  });
  const token = newToken();
  await ctx.pool.query(
    `insert into invite (kind, inviter_account_id, invitee_display_name, token_hash, expires_at, group_id, component_id)
     select 'public', $1, '', $2, now() + interval '1 day', $3, component_id from person where account_id = $1`,
    [inviter, hashToken(token), family],
  );
  const claim = await ctx.http().post('/api/join/claim').send({
    token, name: { given: 'سلمان', father: 'خالد', grandfather: 'سعد' },
  });
  expect(claim.body).toMatchObject({ state: 'question', token: expect.any(String) });
  const joined = await ctx.http().post('/api/join/answer').send({ token: claim.body.token, attempt: claim.body.attempt, answer: 'هدى' });
  expect(joined.body).toEqual({ state: 'verified' });
  expect((await ctx.pool.query('select account_id from person where id = $1', [target])).rows[0]!.account_id).toBeTruthy();
  expect((await evidence()).rows).toEqual([]);
});

it.skipIf(!testUrl)('keeps the disabled recovery link closed without evidence', async () => {
  const { token, accept } = await prepare();
  await ctx.pool.query("update invite set kind = 'recovery' where token_hash = $1", [hashToken(token)]);
  const result = await accept();
  expect(result.body).toMatchObject({ verified: false, state: 'expired' });
  expect((await evidence()).rows).toEqual([]);
});

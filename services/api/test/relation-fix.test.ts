import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// D-313: «علاقاته»: a wrong link is undone, or a marriage ended, without removing anyone. Allowed at once to the family's
// moderators, the platform admin and whoever added the link; a registered person on either side is told. Synthetic family
// «الاصطناعي» (D-057): إبراهيم ← سعد ← خالد (registered) ← سلمان, and إبراهيم ← عبدالله ← فهد / نورة.
describe.skipIf(!testUrl)('correcting links in the tree (D-313)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons as Record<'founder' | 'saad' | 'abdullah' | 'khalid' | 'fahd' | 'noura' | 'salman', string>;
  const accOf = async (k: keyof ReturnType<typeof P>) => (await ctx.pool.query('select account_id from person where id = $1', [P()[k]])).rows[0].account_id as string;
  const family = async () => (await ctx.pool.query("select id from kin_group where kind = 'family' and name = 'الاصطناعي'")).rows[0].id as string;
  const fatherLink = async (child: string) => (await ctx.pool.query(
    `select r.id from relation r join person_record b on b.id = r.to_record where r.type = 'PARENT_OF' and b.person_id = $1`, [child])).rows[0]?.id as string | undefined;
  const moderator = async (k: keyof ReturnType<typeof P>) => ctx.pool.query(
    `insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accOf(k), await family()]);

  it('a member who neither added the link nor moderates sees it but cannot undo it; the moderator undoes it at once', async () => {
    const fahd = await verified(ctx, 'fahd');
    const link = (await fatherLink(P().salman))!;
    const list = (await http().get(`/api/persons/${P().salman}/relations`).set('cookie', fahd).expect(200)).body;
    expect(list).toContainEqual(expect.objectContaining({ id: link, kind: 'father', personId: P().khalid, name: 'خالد بن سعد', canFix: false, ended: false }));
    await http().post(`/api/persons/${P().salman}/relations/${link}/remove`).set('cookie', fahd).send({ reason: 'خطأ' }).expect(403);

    await moderator('fahd');
    expect((await http().get(`/api/persons/${P().salman}/relations`).set('cookie', fahd).expect(200)).body.find((r: { id: string }) => r.id === link).canFix).toBe(true);
    await http().post(`/api/persons/${P().salman}/relations/${link}/remove`).set('cookie', fahd).send({ reason: 'ليس ابنه' }).expect(200, { ok: true });
    expect(await fatherLink(P().salman)).toBeUndefined();
    // Nobody is removed; the registered father is told; the change and the audit keep what was undone.
    expect((await ctx.pool.query('select removed_at from person where id = $1', [P().salman])).rows[0].removed_at).toBeNull();
    expect((await ctx.pool.query("select count(*)::int as n from inbox_item where account_id = $1 and kind = 'relation_fixed'", [await accOf('khalid')])).rows[0].n).toBe(1);
    const cs = (await ctx.pool.query("select payload_json as payload from change_set where kind = 'relation.remove' and target_person_id = $1", [P().salman])).rows[0].payload;
    expect(cs).toMatchObject({ node: P().salman, reason: 'ليس ابنه', relation: expect.objectContaining({ id: link, type: 'PARENT_OF' }) });
    expect((await ctx.pool.query("select count(*)::int as n from audit_log where action = 'relation.remove'")).rows[0].n).toBe(1);
    // The other links stay.
    expect(await fatherLink(P().khalid)).toBeDefined();
  });

  it('whoever added a marriage ends it or undoes it himself, with no approvals', async () => {
    const fahd = await verified(ctx, 'fahd');
    const marry = async (given: string) => {
      const wife = (await ctx.pool.query("insert into person (gender, life_status) values ('f', 'alive') returning id")).rows[0].id as string;
      await ctx.pool.query('insert into person_name (person_id, given, search_key) values ($1, $2, $2)', [wife, given]);
      const wRec = (await ctx.pool.query("insert into person_record (person_id, source, created_by) values ($1, 'user', $2) returning id", [wife, await accOf('fahd')])).rows[0].id;
      const fRec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
      const rel = (await ctx.pool.query("insert into relation (type, from_record, to_record, created_by) values ('SPOUSE_OF', $1, $2, $3) returning id", [fRec, wRec, await accOf('fahd')])).rows[0].id as string;
      await ctx.pool.query('select 1');
      const { refreshComponents } = await import('../src/kinship/graph');
      await refreshComponents(ctx.pool, [P().fahd, wife]);
      return `/api/persons/${P().fahd}/relations/${rel}`;
    };
    // A wrong marriage is undone.
    const wrong = await marry('هند');
    await http().post(`${wrong}/remove`).set('cookie', fahd).send({}).expect(200);
    expect((await ctx.pool.query("select count(*)::int as n from change_set where kind = 'relation.remove'")).rows[0].n).toBe(1);
    // A real one that ended is recorded as ended, not removed (the children keep their mother).
    const ended = await marry('سارة');
    await http().post(`${ended}/end`).set('cookie', fahd).send({}).expect(200);
    const relId = ended.split('/').at(-1)!;
    expect((await ctx.pool.query("select end_reason from marriage_event where relation_id = $1 and kind = 'end'", [relId])).rows[0].end_reason).toBe('unknown'); // owner 2026-12-19: no reason asked
    expect((await ctx.pool.query('select count(*)::int as n from relation where id = $1', [relId])).rows[0].n).toBe(1);
    // After the divorce she is no longer his mahram (D-101): her link is out of his reach.
    await http().post(`${ended}/end`).set('cookie', fahd).send({}).expect(404);
    // A parent link is not a marriage.
    const own = (await fatherLink(P().fahd))!;
    await moderator('fahd');
    await http().post(`/api/persons/${P().fahd}/relations/${own}/end`).set('cookie', fahd).send({}).expect(400, { error: 'not_marriage' });
  });

  it('a disputed link is shown and never settled here; a bad or foreign id is not found', async () => {
    const fahd = await verified(ctx, 'fahd');
    await moderator('fahd');
    const link = (await fatherLink(P().salman))!;
    await ctx.pool.query("update relation set status = 'disputed' where id = $1", [link]);
    // Seen from the father's side (a disputed link no longer joins the son to the tree, D-045).
    const row = (await http().get(`/api/persons/${P().khalid}/relations`).set('cookie', fahd).expect(200)).body.find((r: { id: string }) => r.id === link);
    expect(row).toMatchObject({ disputed: true, canFix: false });
    await http().post(`/api/persons/${P().khalid}/relations/${link}/remove`).set('cookie', fahd).send({}).expect(409, { error: 'disputed' });
    await http().post(`/api/persons/${P().khalid}/relations/not-an-id/remove`).set('cookie', fahd).send({}).expect(404);
    // A link of someone else is not reachable through this person.
    const other = (await fatherLink(P().noura))!;
    await http().post(`/api/persons/${P().khalid}/relations/${other}/remove`).set('cookie', fahd).send({}).expect(404);
    await http().get(`/api/persons/${P().salman}/relations`).expect(401);
  });

  it('a woman hidden from him (D-101) is not listed for a member and her link cannot be acted on', async () => {
    const salman = await verified(ctx, 'salman');
    const list = (await http().get(`/api/persons/${P().abdullah}/relations`).set('cookie', salman).expect(200)).body as { personId: string; name: string }[];
    expect(list.map(r => r.personId)).toContain(P().fahd);
    expect(list.map(r => r.personId)).not.toContain(P().noura);
    expect(list.some(r => r.name === 'كريمة من العائلة')).toBe(false);
    const nouraLink = (await fatherLink(P().noura))!;
    await http().post(`/api/persons/${P().abdullah}/relations/${nouraLink}/remove`).set('cookie', salman).send({}).expect(404);
  });

  // Lead, owner ruling 2026-12-19 (#304, D-314): this case used to expect a moderator to see nothing and get 404; the owner
  // ruled that the family moderator sees an unnamed «كريمة من العائلة» row and may undo it, with no name or id revealed.
  it('the family moderator sees her link only as «كريمة من العائلة» and may undo it, never her name or id', async () => {
    const salman = await verified(ctx, 'salman');
    await moderator('salman');
    const nouraLink = (await fatherLink(P().noura))!;
    const res = await http().get(`/api/persons/${P().abdullah}/relations`).set('cookie', salman).expect(200);
    const row = (res.body as { id: string }[]).find(r => r.id === nouraLink);
    expect(row).toEqual({ id: nouraLink, kind: 'child', personId: '', name: 'كريمة من العائلة', ended: false, disputed: false, canFix: true, anonymous: true });
    expect(JSON.stringify(res.body)).not.toContain(P().noura);
    expect(JSON.stringify(res.body)).not.toContain('نورة');
    await http().post(`/api/persons/${P().abdullah}/relations/${nouraLink}/remove`).set('cookie', salman).send({}).expect(200, { ok: true });
    expect(await fatherLink(P().noura)).toBeUndefined();
    expect((await ctx.pool.query('select removed_at from person where id = $1', [P().noura])).rows[0].removed_at).toBeNull();
  });

  it('the platform admin corrects links from the console, for the whole family', async () => {
    const cookie = await verified(ctx, 'fahd');
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [await accOf('fahd')]);
    await http().post('/api/auth/password').set('cookie', cookie).send({ email: 'd313-admin@example.test', password: 'admin password' }).expect(200);
    await http().post('/api/admin/step-up').set('cookie', cookie).send({ password: 'admin password' }).expect(200);
    const g = await family();
    const link = (await fatherLink(P().noura))!;
    const base = `/api/admin/families/${g}/people/${P().noura}/relations`;
    expect((await http().get(base).set('cookie', cookie).expect(200)).body).toContainEqual(expect.objectContaining({ id: link, kind: 'father', canFix: true }));
    await http().post(`${base}/${link}/remove`).set('cookie', cookie).send({ reason: 'تصحيح' }).expect(200);
    expect(await fatherLink(P().noura)).toBeUndefined();
    const member = await verified(ctx, 'salman');
    await http().get(base).set('cookie', member).expect(403);
  });
});

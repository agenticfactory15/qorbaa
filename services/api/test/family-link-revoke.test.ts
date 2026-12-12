import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner decision 2026-12-12 (D-291): the family's moderator or the link's creator can revoke the family invite link and get a
// new one. Every earlier name of the link stops opening the family at once and stays reserved (no other family, and not this
// one, can take it back). Members who already joined are not affected. Each revoke is audited.
describe.skipIf(!testUrl)('revoke the family invite link (D-291)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const opens = (slug: string) => http().get(`/api/join/link/${encodeURIComponent(`family:${slug}`)}`);
  const group = async () => (await ctx.pool.query<{ group_id: string }>("select group_id from membership where person_id = $1 and basis = 'lineage'", [ctx.demo.persons.fahd])).rows[0]!.group_id;

  it('the creator revokes: the old link stops, a new one opens, the old name stays reserved, and it is audited', async () => {
    const c = await verified(ctx, 'fahd');
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'OldName' }).expect(200);
    await opens('OldName').expect(200);
    const members = (await ctx.pool.query('select count(*)::int as n from membership where group_id = $1', [await group()])).rows[0].n;
    const r = await http().post('/api/family/share/revoke').set('cookie', c).send({}).expect(200);
    expect(r.body.slug).toMatch(/^[A-Za-z0-9][A-Za-z0-9-]+[A-Za-z0-9]$/);
    expect(r.body.slug.toLowerCase()).not.toBe('oldname');
    expect(r.body.link).toBe(`https://qurba.test/f/${r.body.slug}`);
    await opens('OldName').expect(404);
    await opens(r.body.slug).expect(200);
    expect((await http().get('/api/family/share').set('cookie', c).expect(200)).body.invite.slug).toBe(r.body.slug);
    // reserved: neither this family nor another can take the revoked name back
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'OldName' }).expect(409, { error: 'family_slug_taken' });
    await http().post('/api/family/share/availability').set('cookie', c).send({ slug: 'oldname' }).expect(200, { available: false });
    // members are not affected
    expect((await ctx.pool.query('select count(*)::int as n from membership where group_id = $1', [await group()])).rows[0].n).toBe(members);
    const audit = await ctx.pool.query("select 1 from audit_log where action = 'family.invite_revoke' and object_ref = $1", [`family:${await group()}`]);
    expect(audit.rowCount).toBe(1);
    // the crawler preview of the revoked link no longer names the family
    expect((await http().get('/api/og/f/OldName').expect(200)).text).toContain('قُربى: صِل رحمك');
  });

  it('every earlier name of the link stops, not only the current one', async () => {
    const c = await verified(ctx, 'fahd');
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'FirstName' }).expect(200);
    await http().post('/api/family/share').set('cookie', c).send({ slug: 'SecondName' }).expect(200);
    await opens('FirstName').expect(200); // a renamed link still opened the family before this change
    await http().post('/api/family/share/revoke').set('cookie', c).send({}).expect(200);
    await opens('FirstName').expect(404);
    await opens('SecondName').expect(404);
  });

  it('a relative who neither created the link nor moderates the family cannot revoke; the family moderator can', async () => {
    const creator = await verified(ctx, 'fahd');
    await http().post('/api/family/share').set('cookie', creator).send({ slug: 'SharedName' }).expect(200);
    const relative = await verified(ctx, 'noura');
    await http().post('/api/family/share/revoke').set('cookie', relative).send({}).expect(403, { error: 'family_link_edit_forbidden' });
    await opens('SharedName').expect(200);
    const account = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.noura])).rows[0].account_id;
    await ctx.pool.query("insert into role_assignment(account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)", [account, await group()]);
    await http().post('/api/family/share/revoke').set('cookie', relative).send({}).expect(200);
    await opens('SharedName').expect(404);
  });

  it('with no link yet there is nothing to revoke', async () => {
    const c = await verified(ctx, 'fahd');
    await http().post('/api/family/share/revoke').set('cookie', c).send({}).expect(409, { error: 'family_link_missing' });
  });
});

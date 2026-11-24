import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner's notes of 2026-11-24 on the person card and kinship. Synthetic family from seed-demo (D-057):
// إبراهيم → سعد (†) → خالد → سلمان ; إبراهيم → عبدالله → فهد، نورة.
describe.skipIf(!testUrl)('lineage card link and «صلة القرابة»', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const P = () => ctx.demo.persons;
  const http = () => ctx.http();
  const accountOf = async (person: string | undefined) => (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [person])).rows[0]!.account_id;
  const refresh = async () => { const { refreshAll } = await import('../src/kinship/graph'); await refreshAll(ctx.pool); };

  it('the QR link opens the card without sign-in, with only the card’s names, family and tribe; the same token every time', async () => {
    const cf = await verified(ctx, 'fahd');
    const g = (await http().get('/api/groups/mine').set('cookie', cf)).body.find((x: { kind: string }) => x.kind === 'family').id;
    const tribe = (await ctx.pool.query(`insert into kin_group (kind, name) values ('tribe', 'بني مثال') returning id`)).rows[0].id;
    await ctx.pool.query('update kin_group set parent_group_id = $1 where id = $2', [tribe, g]);
    const first = (await http().post(`/api/persons/${P().salman}/lineage-card/link`).set('cookie', cf).expect(200)).body;
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const again = (await http().post(`/api/persons/${P().salman}/lineage-card/link`).set('cookie', cf).expect(200)).body;
    expect(again.token).toBe(first.token); // repeated visits reuse one link
    expect((await ctx.pool.query('select count(*)::int as n from lineage_card_link')).rows[0].n).toBe(1);

    const pub = await http().get(`/api/public/cards/${first.token}`); // no cookie
    expect(pub.status).toBe(200);
    expect(pub.body).toEqual({
      personId: P().salman, gender: 'm', names: ['سلمان', 'خالد', 'سعد', 'إبراهيم'], family: 'الاصطناعي', tribe: 'بني مثال',
      text: 'سلمان بن خالد بن سعد بن إبراهيم آل الاصطناعي، من بني مثال',
    });
    expect(JSON.stringify(pub.body)).not.toMatch(/نورة|phone|city|birth|title|shareable/);
    expect((await http().get('/api/public/cards/aaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    expect((await http().get('/api/public/cards/bad')).status).toBe(404);
    // Creating a link still needs a session and a verified relation.
    expect((await http().post(`/api/persons/${P().salman}/lineage-card/link`)).status).toBe(401);
  });

  it('a woman’s card: her name stays private on the public card unless she shared it herself (D-101, D-154)', async () => {
    const cf = await verified(ctx, 'fahd');
    const byBrother = (await http().post(`/api/persons/${P().noura}/lineage-card/link`).set('cookie', cf).expect(200)).body.token;
    const pub = (await http().get(`/api/public/cards/${byBrother}`).expect(200)).body;
    expect(pub.names[0]).toBe('كريمة');
    expect(pub.text).toBe('كريمة بنت عبدالله بن إبراهيم آل الاصطناعي');
    expect(JSON.stringify(pub)).not.toContain('نورة');
    const cn = await verified(ctx, 'noura');
    const byHerself = (await http().post(`/api/persons/${P().noura}/lineage-card/link`).set('cookie', cn).expect(200)).body.token;
    expect((await http().get(`/api/public/cards/${byHerself}`).expect(200)).body.names[0]).toBe('نورة');
  });

  it('a card that cannot be shared stays closed: no link while blocked, and an existing link closes when a link becomes unconfirmed', async () => {
    const cf = await verified(ctx, 'fahd');
    const token = (await http().post(`/api/persons/${P().fahd}/lineage-card/link`).set('cookie', cf).expect(200)).body.token;
    await http().get(`/api/public/cards/${token}`).expect(200);
    const rec = (await ctx.pool.query('select id from person_record where person_id = $1', [P().fahd])).rows[0].id;
    const other = (await ctx.pool.query('select id from person_record where person_id = $1', [P().khalid])).rows[0].id;
    await ctx.pool.query(`insert into relation (type, from_record, to_record, status) values ('PARENT_OF', $1, $2, 'unconfirmed')`, [other, rec]);
    const closed = await http().get(`/api/public/cards/${token}`);
    expect(closed.status).toBe(404);
    expect(JSON.stringify(closed.body)).not.toMatch(/فهد|عبدالله/);
    expect((await http().post(`/api/persons/${P().fahd}/lineage-card/link`).set('cookie', cf)).status).toBe(409);
  });

  it('a block between the sharer and the person, a disputed link that cuts the family, or a suspended sharer close the link', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman');
    const token = (await http().post(`/api/persons/${P().salman}/lineage-card/link`).set('cookie', cf).expect(200)).body.token;
    await http().get(`/api/public/cards/${token}`).expect(200);
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [await accountOf(P().salman), await accountOf(P().fahd)]);
    expect((await http().get(`/api/public/cards/${token}`)).status).toBe(404);
    await ctx.pool.query('delete from block');
    await http().get(`/api/public/cards/${token}`).expect(200);
    await ctx.pool.query(`update account set status = 'suspended' where id = $1`, [await accountOf(P().fahd)]);
    expect((await http().get(`/api/public/cards/${token}`)).status).toBe(404);
    await ctx.pool.query(`update account set status = 'active' where id = $1`, [await accountOf(P().fahd)]);
    await ctx.pool.query(`update relation set status = 'disputed' where to_record = (select id from person_record where person_id = $1) and type = 'PARENT_OF'`, [P().khalid]);
    await refresh();
    expect((await http().get(`/api/public/cards/${token}`)).status).toBe(404);
    void cs;
  });

  it('«صلة القرابة»: two blood lines under the shared ancestor, every title the viewer’s', async () => {
    const cf = await verified(ctx, 'fahd');
    const v = (await http().get(`/api/tree/focus/${P().salman}`).set('cookie', cf).expect(200)).body;
    const view = (s: { name: string; title: string | null }) => `${s.name}:${s.title}`;
    expect(v.person.meeting.up).toBe(2);
    expect(v.person.meeting.down).toBe(3);
    expect(view(v.person.meeting.ancestor)).toBe('إبراهيم:جدك لأبيك');
    expect(v.person.meeting.mine.map(view)).toEqual(['عبدالله:أبوك']);
    expect(v.person.meeting.theirs.map(view)).toEqual(['سعد:عمك', 'خالد:ابن عمك', 'سلمان:حفيد عمك']);
    // A direct ancestor: one line, the ancestor is the person.
    const gf = (await http().get(`/api/tree/focus/${P().founder}`).set('cookie', cf).expect(200)).body.person.meeting;
    expect(gf).toMatchObject({ up: 2, down: 0, theirs: [] });
    expect(gf.ancestor.name).toBe('إبراهيم');
    expect((await http().get('/api/tree/focus/me').set('cookie', cf).expect(200)).body.person.meeting).toBeNull();
  });

  it('owner’s note 2026-11-24: the one-person view of a cousin titles everyone from the viewer, not from the cousin', async () => {
    const cf = await verified(ctx, 'fahd');
    const v = (await http().get(`/api/tree/focus/${P().khalid}`).set('cookie', cf).expect(200)).body;
    expect(v.fatherGeneration.map((n: { name: string; title: string }) => [n.name, n.title])).toEqual([['سعد', 'عمك'], ['عبدالله', 'أبوك']]);
    expect(v.grandfather.title).toBe('جدك لأبيك');
    expect(v.children.map((n: { name: string; title: string }) => [n.name, n.title])).toEqual([['سلمان', 'حفيد عمك']]);
    expect(v).not.toHaveProperty('maternalGeneration');
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { refreshComponents } from '../src/kinship/graph';
import { buildRules, modeOf, TEMPLATES } from '../src/governance/policy';
import { importRole } from '../src/moderation/edit-restriction';
import { resetDb, startApp, testUrl, verified, type Ctx, addRelative } from './helpers';

// #152 phase 1: the decision engine and the tree. Synthetic family (D-057):
// إبراهيم → سعد → خالد → سلمان; إبراهيم → عبدالله → فهد, نورة.

describe('governance policy (pure)', () => {
  it('templates follow the approved matrix, custom is detected, fixed and unworkable rules are refused', () => {
    expect(TEMPLATES.flexible.add_paternal).toEqual({ scope: 'ALL', approval: 'DIRECT' });
    expect(TEMPLATES.balanced.add_paternal).toEqual({ scope: 'ALL', approval: 'TWO_RELATIVES' });
    expect(TEMPLATES.conservative.add_paternal).toEqual({ scope: 'CLOSE', approval: 'MODERATOR_APPROVAL' });
    expect(TEMPLATES.conservative.add_completion).toEqual({ scope: 'DEGREE_1', approval: 'DIRECT' });
    expect(TEMPLATES.flexible.status_sensitive).toEqual({ scope: 'CLOSE', approval: 'TWO_RELATIVES' });
    for (const m of ['flexible', 'balanced', 'conservative'] as const) {
      expect(TEMPLATES[m].family_name).toEqual({ scope: 'MODERATOR', approval: 'DIRECT' });
      expect(TEMPLATES[m].import).toEqual({ scope: 'MODERATOR', approval: 'DIRECT' });
      expect(modeOf(TEMPLATES[m])).toBe(m);
    }
    const custom = buildRules('balanced', { merge: { scope: 'ALL', approval: 'MODERATOR_APPROVAL' } });
    expect('error' in custom).toBe(false);
    expect(modeOf(custom as never)).toBe('custom');
    expect((custom as typeof TEMPLATES.balanced).add_paternal).toEqual(TEMPLATES.balanced.add_paternal); // the other rules stay
    expect(buildRules('flexible', { import: { scope: 'ALL', approval: 'DIRECT' } })).toEqual({ error: 'fixed_category' });
    expect(buildRules('flexible', { remove: { scope: 'MODERATOR', approval: 'TWO_RELATIVES' } })).toEqual({ error: 'unworkable' });
    expect(buildRules('flexible', { content: { scope: 'ALL', approval: 'TWO_RELATIVES' } })).toEqual({ error: 'unworkable' });
    expect(buildRules('flexible', { add_paternal: { scope: 'ANY', approval: 'DIRECT' } })).toEqual({ error: 'rules_invalid' });
    expect(buildRules('nope', null)).toEqual({ error: 'mode_invalid' });
  });
});

describe.skipIf(!testUrl)('governance: engine and tree', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = async <T = { id: string }>(sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows as T[];
  const accountOf = async (person: string) => (await q<{ account_id: string }>('select account_id from person where id = $1', [person]))[0]!.account_id;
  const family = async () => (await q('select id from kin_group where name = \'الاصطناعي\''))[0]!.id;
  const moderator = async (person: string) => ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)`, [await accountOf(person), await family()]);
  const add = (c: string, to: string, relation: string, given: string) => addRelative(http(), c, `/api/persons/${to}/relatives`, { relation, name: { given }, alive: true, options: { sameNameOk: true } });
  const facts = (c: string, person: string, body: object) => http().put(`/api/persons/${person}/facts`).set('cookie', c).send(body);
  const setMode = (c: string, mode: string, rules?: object) => http().put(`/api/governance/families/${fam}`).set('cookie', c).send({ mode, rules });
  const vote = (c: string, id: string, answer: 'yes' | 'no') => http().post(`/api/governance/requests/${id}/vote`).set('cookie', c).send({ answer });
  const named = async (given: string) => (await q('select person_id as id from person_name where given = $1', [given])).length;
  /** An unregistered brother of فهد and نورة in family F. */
  const brother = async (given: string) => {
    const b = await createPerson(ctx.pool, { name: { given }, gender: 'm', life: 'alive', createdBy: null, groupId: await family() });
    await addRelation(ctx.pool, 'PARENT_OF', (await q('select id from person_record where person_id = $1', [P().abdullah]))[0]!.id, b.recordId, 'confirmed', null, null);
    await refreshComponents(ctx.pool, [b.personId, P().abdullah!]);
    return b.personId;
  };
  let fam = '';
  beforeEach(async () => { fam = await family(); });

  it('a family with no saved policy is «مرنة»: additions are direct, settings are for the moderator only', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const s = (await http().get(`/api/governance/families/${fam}`).set('cookie', cf)).body;
    expect(s).toMatchObject({ mode: 'flexible', modeLabel: 'مرنة', version: 0, canEdit: false });
    expect((await add(cf, P().fahd!, 'son', 'ماجد')).status).toBe(200);
    expect(await named('ماجد')).toBe(1);
    expect((await setMode(cf, 'balanced')).status).toBe(403);
    const saved = await setMode(cs, 'balanced');
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ mode: 'balanced', version: 1, canEdit: true });
    expect((await setMode(cs, 'balanced', { merge: { scope: 'ALL', approval: 'MODERATOR_APPROVAL' } })).body).toMatchObject({ mode: 'custom', version: 2 });
    expect((await setMode(cs, 'flexible', { import: { scope: 'ALL', approval: 'DIRECT' } })).status).toBe(400);
    // versions are append-only
    await expect(ctx.pool.query(`update family_policy set mode = 'flexible'`)).rejects.toThrow(/append-only/);
    expect((await q<{ version: number }>('select version from family_policy order by version')).map(r => r.version)).toEqual([1, 2]);
  });

  it('balanced: a lineage addition waits for two relatives; a resend is the same request; no self-approval; applied once', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await setMode(cs, 'balanced');
    await ctx.pool.query(`update role_assignment set ends = now() where role = 'family_moderator'`); // no moderator: relatives decide
    const r = await add(cf, P().fahd!, 'son', 'ماجد');
    expect(r.status).toBe(200);
    expect(r.body.pending).toMatchObject({ approval: 'TWO_RELATIVES', category: 'add_paternal' });
    expect(await named('ماجد')).toBe(0); // nothing written
    expect((await q(`select id from change_set where kind = 'relative.add_son'`)).length).toBe(0);
    const again = await add(cf, P().fahd!, 'son', 'ماجد');
    expect(again.body.pending.id).toBe(r.body.pending.id);
    const id = r.body.pending.id as string;
    expect((await vote(cf, id, 'yes')).status).toBe(403); // the author never approves his own request
    const mine = (await http().get('/api/governance/requests/mine').set('cookie', cf)).body;
    expect(mine[0]).toMatchObject({ id, state: 'pending', progress: { yes: 0, need: 2 } });
    expect(mine[0].summary).toMatchObject({ action: 'add', relation: 'son', name: 'ماجد' });
    const waiting = (await http().get('/api/governance/requests/approvals').set('cookie', cn)).body;
    expect(waiting.map((x: { id: string }) => x.id)).toEqual([id]);
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' });
    expect((await vote(cn, id, 'yes')).body).toEqual({ state: 'pending' }); // the same voter again is still one approval
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await named('ماجد')).toBe(1);
    const cs1 = await q<{ executed_at: Date | null; family_id: string }>(`select executed_at, family_id from change_set where kind = 'relative.add_son'`);
    expect(cs1).toHaveLength(1);
    expect(cs1[0]!.executed_at).not.toBeNull(); // #145 records the execution only
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' }); // never twice
    expect(await named('ماجد')).toBe(1);
    expect((await q(`select kind from inbox_item where account_id = $1 and kind = 'gov_result'`, [await accountOf(P().fahd!)])).length).toBe(1);
  });

  it('balanced: the moderator acts directly; a «لا» rejects; the author may withdraw', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await setMode(cs, 'balanced');
    const direct = await add(cs, P().fahd!, 'son', 'بدر');
    expect(direct.body.pending).toBeUndefined();
    expect(await named('بدر')).toBe(1);
    const a = (await add(cf, P().fahd!, 'son', 'ماجد')).body.pending.id;
    expect((await vote(cn, a, 'no')).body).toEqual({ state: 'rejected' });
    expect(await named('ماجد')).toBe(0);
    const b = (await add(cf, P().fahd!, 'son', 'سامي')).body.pending.id;
    expect((await http().post(`/api/governance/requests/${b}/withdraw`).set('cookie', cn)).status).toBe(404);
    expect((await http().post(`/api/governance/requests/${b}/withdraw`).set('cookie', cf)).body).toEqual({ state: 'withdrawn' });
    expect((await vote(cs, b, 'yes')).body).toEqual({ state: 'withdrawn' });
    expect(await named('سامي')).toBe(0);
  });

  it('conservative: out of scope is refused, the moderator approves, a relative cannot', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await setMode(cs, 'conservative');
    const far = await add(cf, P().salman!, 'son', 'ماجد'); // سلمان is beyond فهد's close relatives
    expect(far.status).toBe(403);
    expect(far.body).toMatchObject({ error: 'governance_scope' });
    const id = (await add(cf, P().fahd!, 'son', 'ماجد')).body.pending.id;
    expect((await vote(cn, id, 'yes')).status).toBe(403);
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'applied' });
    expect(await named('ماجد')).toBe(1);
  });

  it('facts: the strictest part governs the whole save; an approved request is checked again when executed (#147)', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const sami = await brother('سامي');
    // flexible: the city and birth are ordinary (direct), alive → deceased is sensitive (two relatives, escalated here)
    const ok = await facts(cf, sami, { life: 'alive', birth: { calendar: 'hijri_umq', year: 1400 } });
    expect(ok.body.pending).toBeUndefined();
    const r = await facts(cf, sami, { life: 'deceased', birth: { calendar: 'hijri_umq', year: 1401 } });
    expect(r.body.pending).toMatchObject({ category: 'status_sensitive', approval: 'TWO_RELATIVES' });
    const row = async () => (await q<{ life_status: string; birth_year: number }>('select life_status, birth_year from person where id = $1', [sami]))[0]!;
    expect(await row()).toEqual({ life_status: 'alive', birth_year: 1400 }); // no part of the save was applied
    const id = r.body.pending.id;
    const listed = (await http().get('/api/governance/requests/approvals').set('cookie', cn)).body[0];
    expect(listed.summary.changes.map((c: { field: string }) => c.field)).toEqual(['الحالة', 'الميلاد']);
    expect(listed.progress).toEqual({ yes: 0, need: 2, escalated: false }); // نورة and خالد (degree 4) are his close relatives
    // the author is restricted before the approval: the execution is refused and nothing changes
    await ctx.pool.query('insert into edit_restriction (account_id, family_id, level, reason, imposed_by) values ($1, $2, $3, $4, $5)',
      [await accountOf(P().fahd!), fam, 'self', 'سبب', await accountOf(P().salman!)]);
    expect((await vote(cs, id, 'yes')).body).toEqual({ state: 'failed' });
    expect(await row()).toEqual({ life_status: 'alive', birth_year: 1400 });
    expect((await http().get('/api/governance/requests/mine').set('cookie', cf)).body[0]).toMatchObject({ state: 'failed', failure: 'not_allowed' });
  });

  it('removal and merge follow the family rule; the creator still removes his own mistake directly', async () => {
    const cf = await verified(ctx, 'fahd');
    await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const mine = (await add(cf, P().fahd!, 'son', 'خطأ')).body.personId;
    expect((await http().post(`/api/persons/${mine}/remove`).set('cookie', cf).send({})).body).toEqual({ state: 'applied' });
    const sami = await brother('سامي');
    const rm = await http().post(`/api/persons/${sami}/remove`).set('cookie', cf).send({ reason: 'مكرر' });
    expect(rm.body).toMatchObject({ state: 'pending', pending: { category: 'remove', approval: 'TWO_RELATIVES' } });
    expect((await vote(cs, rm.body.pending.id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await q('select id from person where id = $1 and removed_at is not null', [sami])).length).toBe(1);
    const a = await brother('سعود'), b = await brother('سعود');
    const merge = await http().post(`/api/persons/${b}/same-as`).set('cookie', cf).send({ personId: a });
    expect(merge.body).toMatchObject({ state: 'pending', pending: { category: 'merge' } });
    expect((await vote(cs, merge.body.pending.id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await q(`select id from person_record where person_id = $1`, [b])).length).toBe(0);
  });

  it('a member\'s death is recorded by a first-degree relative, not a sibling (D-218)', async () => {
    const cf = await verified(ctx, 'fahd');
    await verified(ctx, 'noura');
    expect((await http().get(`/api/persons/${P().noura}/facts`).set('cookie', cf)).body.can).toBe('none');
    const ca = await verified(ctx, 'abdullah', 'إبراهيم');
    expect((await http().get(`/api/persons/${P().noura}/facts`).set('cookie', ca)).body.can).toBe('death');
  });

  it('content (D-219): direct in «مرنة»; in «متوازنة» a post and a family-page edit wait for the moderator, then publish', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    const post = (c: string, body: string) => http().post('/api/posts').set('cookie', c).send({ kind: 'text', body });
    const posts = async (body: string) => (await q('select id from post where body = $1', [body])).length;
    expect((await post(cf, 'سلام عليكم جميعًا')).body.pending).toBeUndefined();
    expect(await posts('سلام عليكم جميعًا')).toBe(1);
    await setMode(cs, 'balanced');
    const r = await post(cf, 'خبر ينتظر المراجعة');
    expect(r.body.pending).toMatchObject({ category: 'content', approval: 'MODERATOR_APPROVAL' });
    expect(await posts('خبر ينتظر المراجعة')).toBe(0); // a pending request is never published
    expect((await post(cs, 'خبر من المشرف')).body.pending).toBeUndefined(); // the moderator publishes directly
    expect((await vote(cs, r.body.pending.id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await q<{ author_account_id: string }>('select author_account_id from post where body = $1', ['خبر ينتظر المراجعة']))[0]!.author_account_id).toBe(await accountOf(P().fahd!));
    // the family page: the published text stays while an edit waits
    const about = (c: string, body: string) => http().put(`/api/groups/${fam}/about`).set('cookie', c).send({ body, reason: 'تصحيح النبذة' });
    expect((await about(cs, 'النبذة الأولى')).status).toBe(200);
    const e = await about(cf, 'النبذة المقترحة');
    expect(e.body.pending).toMatchObject({ category: 'content' });
    expect((await http().get(`/api/groups/${fam}`).set('cookie', cf)).body.about.body).toBe('النبذة الأولى');
    expect((await vote(cs, e.body.pending.id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await http().get(`/api/groups/${fam}`).set('cookie', cf)).body.about.body).toBe('النبذة المقترحة');
  });

  it('direct help (§4): in «متوازنة» the treasurer approves publishing, the moderator only without one; the bill reference never stored in clear', async () => {
    const cf = await verified(ctx, 'fahd');
    const cn = await verified(ctx, 'noura');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await setMode(cs, 'balanced');
    const bill = (ref: string) => http().post('/api/ihsan/direct').set('cookie', cf).send({ biller: 'الكهرباء', reference: ref, amount: 350, audience: 'close' });
    const a = await bill('REF-7788');
    expect(a.body.pending).toMatchObject({ category: 'direct_help', approval: 'MODERATOR_APPROVAL' });
    expect(JSON.stringify((await q('select args from gov_request')))).not.toContain('REF-7788');
    expect((await bill('REF-7788')).body.pending.id).toBe(a.body.pending.id); // the same request sent again
    expect((await q('select id from direct_help')).length).toBe(0);
    expect((await vote(cs, a.body.pending.id, 'yes')).body).toEqual({ state: 'applied' }); // no treasurer: the moderator
    expect((await q('select id from direct_help')).length).toBe(1);
    // with an authorized treasurer, publishing is his; the moderator no longer approves it
    const fund = (await q(`insert into fund (group_id, legal_name, status) values ($1, 'صندوق اصطناعي', 'enabled') returning id`, [fam]))[0]!.id;
    await ctx.pool.query(`insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'fund_treasurer', 'fund', $2)`, [await accountOf(P().noura!), fund]);
    const b = await bill('REF-9900');
    expect((await vote(cs, b.body.pending.id, 'yes')).status).toBe(403);
    expect((await vote(cn, b.body.pending.id, 'yes')).body).toEqual({ state: 'applied' });
    expect((await q('select id from direct_help')).length).toBe(2);
  });

  it('import is the moderator\'s in every mode; open while the family has no moderator (founding)', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    expect(await importRole(ctx.pool, await accountOf(P().fahd!))).toBe(true); // no moderator yet
    await moderator(P().salman!);
    expect(await importRole(ctx.pool, await accountOf(P().fahd!))).toBe(false);
    expect(await importRole(ctx.pool, await accountOf(P().salman!))).toBe(true);
    expect((await http().get('/api/tree/focus/me').set('cookie', cf)).body.canImport).toBe(false);
    expect((await http().get('/api/tree/focus/me').set('cookie', cs)).body.canImport).toBe(true);
  });

  it('names and completion rows: a lineage male name follows the lineage rule, a woman\'s the completion rule; completion additions by scope', async () => {
    const cf = await verified(ctx, 'fahd');
    const cs = await verified(ctx, 'salman', 'خالد');
    await moderator(P().salman!);
    await setMode(cs, 'balanced');
    const sami = await brother('سامي');
    // balanced: lineage names wait for two relatives
    const r1 = await facts(cf, sami, { life: 'alive', names: { given: 'سامح' } });
    expect(r1.body.pending).toMatchObject({ category: 'name_paternal', approval: 'TWO_RELATIVES' });
    // a woman's name is a completion edit: close relatives edit directly in balanced
    await q(`update person set account_id = null where id = $1`, [P().noura]);
    const r2 = await facts(cf, P().noura!, { life: 'alive', names: { given: 'نوره' } });
    expect(r2.body.pending).toBeUndefined();
    expect((await q<{ given: string }>('select given from person_name where person_id = $1', [P().noura]))[0]!.given).toBe('نوره');
    // completion additions: close relatives directly; outside the close circle refused
    expect((await add(cf, P().fahd!, 'wife', 'هيا')).body.pending).toBeUndefined();
    const far = await add(cf, P().salman!, 'wife', 'منيرة');
    expect(far.status).toBe(403);
    // conservative: completion additions only for the first degree
    await setMode(cs, 'conservative');
    expect((await add(cf, P().fahd!, 'daughter', 'جود')).body.pending).toBeUndefined();
    expect((await add(cf, P().noura!, 'daughter', 'ريم')).status).toBe(403); // a sister is second degree
  });
});

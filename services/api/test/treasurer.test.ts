import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #31: enabling an existing family fund through its treasurer: three confirmations, his acceptance, then the role.
// Synthetic data only; no real financial figures (D-057). Demo family «الاصطناعي».
describe.skipIf(!testUrl)('family fund treasurer (#31)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const status = async (c: string) => (await http().get('/api/ihsan/fund-status').set('cookie', c)).body;
  const sessions = async () => ({ fahd: await verified(ctx, 'fahd'), salman: await verified(ctx, 'salman'), noura: await verified(ctx, 'noura'), khalid: await verified(ctx, 'khalid', 'سعد') });

  it('not enabled yet: every verified member sees the state, without claiming that no fund exists', async () => {
    const { fahd } = await sessions();
    expect(await status(fahd)).toMatchObject({ family: 'الاصطناعي', state: 'not_activated', isTreasurer: false, needed: 3, nominations: [] });
    expect((await http().get('/api/ihsan').set('cookie', fahd)).body).toEqual({ error: 'not_available' });
  });

  it('أ names س (1/3), ب confirms (2/3), ج confirms (3/3); no role until س accepts; then he is the treasurer', async () => {
    const { fahd, salman, noura, khalid } = await sessions();
    const { id } = (await http().post('/api/ihsan/nominations').set('cookie', fahd).send({ personId: P().khalid })).body;
    expect((await status(salman)).nominations).toEqual([expect.objectContaining({ id, name: 'خالد', confirms: 1, objections: 0, mine: null, accepted: false })]);
    expect((await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', salman).send({ answer: 'confirm' })).body).toEqual({ state: 'open' });
    // A repeated tap from the same account changes nothing.
    await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', salman).send({ answer: 'confirm' });
    // Naming the same person again is a confirmation of the same nomination, not a second count.
    expect((await http().post('/api/ihsan/nominations').set('cookie', salman).send({ personId: P().khalid })).body).toEqual({ id });
    expect((await status(fahd)).nominations[0].confirms).toBe(2);
    expect((await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', noura).send({ answer: 'confirm' })).body).toEqual({ state: 'open' }); // 3/3, not accepted yet
    expect((await status(khalid))).toMatchObject({ isTreasurer: false, invitations: [{ id, via: 'family' }] });
    expect((await http().post('/api/fund/figures').set('cookie', khalid).send({ balance: 1, asOf: '2026-11-01', source: 'كشف' })).status).toBe(403);
    // He does not confirm himself; he accepts.
    expect((await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', khalid).send({ answer: 'confirm' })).status).toBe(403);
    expect((await http().post(`/api/ihsan/nominations/${id}/answer`).set('cookie', fahd).send({ accept: true })).status).toBe(403); // nominee only
    expect((await http().post(`/api/ihsan/nominations/${id}/answer`).set('cookie', khalid).send({ accept: true })).body).toEqual({ state: 'granted' });
    expect(await status(khalid)).toMatchObject({ state: 'awaiting_activation', isTreasurer: true, nominations: [] });
    expect((await http().post('/api/ihsan/nominations').set('cookie', fahd).send({ personId: P().salman })).body).toEqual({ error: 'fund_has_treasurer' });
    const audit = (await ctx.pool.query(`select action from audit_log where action like 'fund.%' order by id`)).rows.map(r => r.action);
    expect(audit).toEqual(['fund.nominate', 'fund.nomination_confirm', 'fund.nomination_confirm', 'fund.nomination_confirm', 'fund.nomination_confirm', 'fund.nomination_accept', 'fund.treasurer_granted']);
  });

  it('self, unregistered and out-of-family nominations are refused; another family’s nomination is not found', async () => {
    const { fahd } = await sessions();
    expect((await http().post('/api/ihsan/nominations').set('cookie', fahd).send({ personId: P().fahd })).body).toEqual({ error: 'self_nomination' });
    expect((await http().post('/api/ihsan/nominations').set('cookie', fahd).send({ personId: P().abdullah })).body).toEqual({ error: 'not_registered' });
    const other = (await ctx.pool.query(`insert into kin_group (kind, name) values ('family', 'غيرهم') returning id`)).rows[0].id;
    const foreign = (await ctx.pool.query(`insert into fund_nomination (group_id, nominee_person_id, nominee_account_id, nominated_by, via)
      select $1, p.id, p.account_id, p.account_id, 'family' from person p where p.id = $2 returning id`, [other, P().khalid])).rows[0].id;
    expect((await http().post(`/api/ihsan/nominations/${foreign}/vote`).set('cookie', fahd).send({ answer: 'confirm' })).status).toBe(404);
  });

  it('«ليس هو» holds the grant while objections are not fewer than confirmations; a withdrawn answer no longer counts; declining ends it', async () => {
    const { fahd, salman, noura, khalid } = await sessions();
    const abd = await verified(ctx, 'abdullah', 'إبراهيم');
    const { id } = (await http().post('/api/ihsan/nominations').set('cookie', fahd).send({ personId: P().khalid })).body;
    await http().post(`/api/ihsan/nominations/${id}/answer`).set('cookie', khalid).send({ accept: true });
    await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', salman).send({ answer: 'not_him' });
    await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', noura).send({ answer: 'confirm' });
    expect((await status(fahd)).nominations[0]).toMatchObject({ confirms: 2, objections: 1 });
    // A third confirmation: 3 against 1, granted.
    await http().delete(`/api/ihsan/nominations/${id}/vote`).set('cookie', noura);
    expect((await status(fahd)).nominations[0]).toMatchObject({ confirms: 1 });
    await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', noura).send({ answer: 'confirm' });
    expect((await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', abd).send({ answer: 'confirm' })).body).toEqual({ state: 'granted' });

    // Declining: no role, whatever the count.
    await ctx.pool.query(`update role_assignment set ends = now() where role = 'fund_treasurer'`);
    const n2 = (await http().post('/api/ihsan/nominations').set('cookie', khalid).send({ personId: P().salman })).body.id;
    await http().post(`/api/ihsan/nominations/${n2}/vote`).set('cookie', fahd).send({ answer: 'confirm' });
    await http().post(`/api/ihsan/nominations/${n2}/vote`).set('cookie', noura).send({ answer: 'confirm' });
    expect((await http().post(`/api/ihsan/nominations/${n2}/answer`).set('cookie', salman).send({ accept: false })).body).toEqual({ state: 'declined' });
    expect((await http().post(`/api/ihsan/nominations/${n2}/vote`).set('cookie', abd).send({ answer: 'confirm' })).body).toEqual({ error: 'nomination_closed' });
    expect((await ctx.pool.query(`select count(*)::int as n from role_assignment where role = 'fund_treasurer' and ends is null`)).rows[0].n).toBe(0);
  });

  it('the treasurer enables the fund, enters its summary for every verified member, and adds a second treasurer who only accepts', async () => {
    const { fahd, salman, noura, khalid } = await sessions();
    const { id } = (await http().post('/api/ihsan/nominations').set('cookie', fahd).send({ personId: P().khalid })).body;
    for (const c of [salman, noura]) await http().post(`/api/ihsan/nominations/${id}/vote`).set('cookie', c).send({ answer: 'confirm' });
    await http().post(`/api/ihsan/nominations/${id}/answer`).set('cookie', khalid).send({ accept: true });
    expect((await http().post('/api/fund/activate').set('cookie', fahd).send({})).status).toBe(403); // treasurer only
    // Owner 2026-11-24: any name (here the family's own), only empty or overlong names are refused; no licence number.
    const sadaqa = [{ purpose: 'sadaqa', bank: 'بنك اصطناعي', iban: 'SA0000000000000000000001' }];
    expect((await http().post('/api/fund/activate').set('cookie', khalid).send({ legalName: ' ', accounts: sadaqa })).body).toEqual({ error: 'legal_name_invalid' });
    expect((await http().post('/api/fund/activate').set('cookie', khalid).send({ legalName: 'ص'.repeat(121), accounts: sadaqa })).body).toEqual({ error: 'legal_name_invalid' });
    expect((await http().post('/api/fund/activate').set('cookie', khalid).send({ legalName: 'صندوق الاصطناعي', licenceNo: 'NCNP-TEST-7', accounts: sadaqa })).body).toEqual({ status: 'enabled' });
    expect((await ctx.pool.query('select legal_name, ncnp_licence_no from fund')).rows).toEqual([{ legal_name: 'صندوق الاصطناعي', ncnp_licence_no: null }]);
    expect((await http().post('/api/fund/figures').set('cookie', khalid).send({ balance: 'x', asOf: '2026-11-01', source: 'كشف حساب' })).body).toEqual({ error: 'amount_invalid' });
    await http().post('/api/fund/figures').set('cookie', khalid).send({ balance: 12500, contributions: 40000, disbursements: 27500, asOf: '2026-11-01', source: 'كشف حساب الصندوق' });
    const home = (await http().get('/api/ihsan').set('cookie', noura)).body;
    expect(home.summary).toEqual({ entered: { balance: 12500, contributions: 40000, disbursements: 27500, asOf: '2026-11-01', source: 'كشف حساب الصندوق', updatedAt: expect.any(String), manual: true }, recorded: { contributions: 0, disbursements: 0 } });
    expect(JSON.stringify(home.summary)).not.toMatch(/SA0000|requester|subject/);
    expect((await status(noura)).state).toBe('enabled');
    // A second treasurer: an invitation and acceptance, no new confirmations (owner 2026-11-24: named in full, and it reaches him).
    const salmanAcc = (await ctx.pool.query('select account_id from person where id = $1', [P().salman])).rows[0].account_id;
    await ctx.pool.query('delete from push_outbox');
    const added = (await http().post('/api/fund/treasurers').set('cookie', khalid).send({ personId: P().salman })).body;
    expect(added).toEqual({ id: expect.any(String), name: expect.stringMatching(/^سلمان بن \S/), already: false });
    const n2 = added.id;
    // A repeated tap names the same person and sends nothing new.
    expect((await http().post('/api/fund/treasurers').set('cookie', khalid).send({ personId: P().salman })).body).toEqual({ id: n2, name: added.name, already: true });
    // The treasurers see the waiting invitation by full name; members who are not treasurers do not.
    const khalidName = (await status(khalid)).pendingTreasurers;
    expect(khalidName).toEqual([{ id: n2, name: added.name, invitedBy: expect.stringMatching(/^خالد بن \S/) }]);
    expect(await status(fahd)).not.toHaveProperty('pendingTreasurers');
    expect((await status(salman)).invitations).toEqual([{ id: n2, via: 'treasurer', invitedBy: khalidName[0].invitedBy }]);
    expect((await status(fahd)).nominations).toEqual([]); // not a family vote
    // He gets it: one inbox item naming who invited him, with a link to Ihsan where he answers, and one push queued.
    const box = (await http().get('/api/inbox').set('cookie', salman)).body;
    const item = box.items.find((i: { kind: string }) => i.kind === 'fund_nomination');
    expect(item).toMatchObject({ text: expect.stringContaining('لتكون أمينًا لصندوق العائلة معه. افتحها لتقبل أو تعتذر.'), href: '/ihsan#treasurer-invite', read: false });
    expect(item.text).toContain('خالد');
    expect(box.items.filter((i: { kind: string }) => i.kind === 'fund_nomination')).toHaveLength(1);
    expect((await ctx.pool.query(`select kind from push_outbox where account_id = $1`, [salmanAcc])).rows).toEqual([{ kind: 'fund_nomination' }]);
    expect((await http().post(`/api/ihsan/nominations/${n2}/answer`).set('cookie', salman).send({ accept: true })).body).toEqual({ state: 'granted' });
    expect((await status(salman)).isTreasurer).toBe(true);
    expect((await status(khalid)).pendingTreasurers).toEqual([]);
    // Answered: the invitation leaves his inbox and «أصبحت أمينًا» takes its place.
    const after = (await http().get('/api/inbox').set('cookie', salman)).body.items.map((i: { kind: string; href: string }) => [i.kind, i.href]);
    expect(after).toContainEqual(['fund_granted', '/ihsan']);
    expect(after.map((x: string[]) => x[0])).not.toContain('fund_nomination');
    expect((await http().post('/api/fund/treasurers').set('cookie', khalid).send({ personId: P().salman })).body).toEqual({ error: 'already_treasurer' });
    expect((await http().post('/api/fund/treasurers').set('cookie', fahd).send({ personId: P().noura })).status).toBe(403);
  });
});

describe.skipIf(!testUrl)('direct help without the fund (#31)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const list = async (c: string) => (await http().get('/api/ihsan/direct').set('cookie', c)).body as { id: string; state: string; reference: string | null; mine: boolean; helping: boolean; stateText: string }[];

  it('a bill shared with close relatives: one helper only, the number only to him, never «paid» until the requester confirms', async () => {
    const fahd = await verified(ctx, 'fahd'), noura = await verified(ctx, 'noura'), salman = await verified(ctx, 'salman');
    expect((await http().post('/api/ihsan/direct').set('cookie', fahd).send({ biller: 'الكهرباء', reference: '0000-1111', amount: 350, audience: 'everyone' })).body).toEqual({ error: 'audience_invalid' });
    const { id } = (await http().post('/api/ihsan/direct').set('cookie', fahd).send({ biller: 'الكهرباء', reference: '0000-1111', amount: 350, audience: 'close' })).body;
    expect((await list(noura)).map(x => [x.id, x.state, x.reference])).toEqual([[id, 'open', null]]); // his sister; the number is not shown yet
    expect(await list(salman)).toEqual([]); // not a close relative
    expect((await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', salman)).status).toBe(404);
    expect((await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', fahd)).status).toBe(404); // not his own
    expect((await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', noura)).body).toEqual({ state: 'pledged', reference: '0000-1111' });
    expect((await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', noura)).body).toEqual({ error: 'already_taken' }); // no second payment
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'confirm' })).body).toEqual({ error: 'wrong_state' }); // nothing declared yet
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'paid' })).status).toBe(403); // only the helper declares
    await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', noura).send({ step: 'paid' });
    expect((await list(fahd))[0]).toMatchObject({ state: 'declared_paid', stateText: expect.stringContaining('لم تتحقق قُربى من السداد') });
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', noura).send({ step: 'paid' })).body).toEqual({ error: 'wrong_state' }); // not twice
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'confirm' })).body).toMatchObject({ state: 'confirmed', remaining: 0 });
    expect((await ctx.pool.query(`select position('0000-1111' in encode(ref_ct, 'escape')) as at from direct_help`)).rows[0].at).toBe(0); // encrypted at rest
  });

  it('owner\'s notes 8–10, 25, 26: the name hidden by choice, the need explained, paid in parts, answered received / partly / not received', async () => {
    const fahd = await verified(ctx, 'fahd'), noura = await verified(ctx, 'noura'), abdullah = await verified(ctx, 'abdullah', 'إبراهيم');
    const { id } = (await http().post('/api/ihsan/direct').set('cookie', fahd).send({ biller: 'الكهرباء', reference: '2222-3333', amount: '٩٠٠', audience: 'close', note: 'فاتورة شهرين متأخرة', household: 6, orphans: 2 })).body;
    const seen = (await list(noura))[0] as unknown as Record<string, unknown>;
    expect(seen).toMatchObject({ requester: 'أحد أقاربك المقرّبين', title: null, note: 'فاتورة شهرين متأخرة', household: 1, orphans: 0, remaining: 900 }); // note 19: from the tree, typed numbers ignored
    expect(JSON.stringify(seen)).not.toContain('فهد'); // note 8: his name only if he chooses
    // Noura pays 400 of 900; he received only 300.
    await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', noura);
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', noura).send({ step: 'paid', amount: 1000 })).body).toEqual({ error: 'amount_invalid' });
    await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', noura).send({ step: 'paid', amount: 400 });
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'answer', answer: 'partial', amount: 401 })).body).toEqual({ error: 'received_invalid' }); // more than declared
    const a = (await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'answer', answer: 'partial', amount: 300 })).body;
    expect(a).toEqual({ state: 'open', received: 300, remaining: 600 });
    // The rest is open again for any close relative; his father pays, it does not arrive.
    expect((await list(abdullah))[0]).toMatchObject({ state: 'open', remaining: 600 });
    await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', abdullah);
    await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', abdullah).send({ step: 'paid' });
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'answer', answer: 'not_received' })).body).toEqual({ state: 'open', received: 300, remaining: 600 });
    await http().post(`/api/ihsan/direct/${id}/pledge`).set('cookie', abdullah);
    await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', abdullah).send({ step: 'paid', amount: 600 });
    expect((await http().post(`/api/ihsan/direct/${id}/step`).set('cookie', fahd).send({ step: 'answer', answer: 'received' })).body).toEqual({ state: 'confirmed', received: 900, remaining: 0 });
    const mine = (await list(fahd))[0] as unknown as { payments: { declared: number; answer: string; received: number }[] };
    expect(mine.payments.map(p => [p.declared, p.answer, p.received])).toEqual([[400, 'partial', 300], [600, 'not_received', 0], [600, 'received', 600]]);
    expect((mine.payments as unknown as { helper: string }[]).map(p => p.helper)).toEqual(['فاعل خير من أقاربك', 'فاعل خير من أقاربك', 'فاعل خير من أقاربك']); // note 22
    // Each step reached the other side's inbox, and it renders (it used to be dropped).
    const inbox = (await http().get('/api/inbox').set('cookie', noura)).body;
    expect(inbox.items.some((i: { text: string }) => i.text.includes('مساعدة مباشرة'))).toBe(true);
    // Note 23: «part arrived» with the whole declared amount counts as arrived; note 22: a helper may show his name to him.
    const { id: id2 } = (await http().post('/api/ihsan/direct').set('cookie', fahd).send({ biller: 'الهاتف', reference: '7777-8888', amount: 200, audience: 'close' })).body;
    await http().post(`/api/ihsan/direct/${id2}/pledge`).set('cookie', noura);
    await http().post(`/api/ihsan/direct/${id2}/step`).set('cookie', noura).send({ step: 'paid', amount: 50, showName: true });
    expect((await http().post(`/api/ihsan/direct/${id2}/step`).set('cookie', fahd).send({ step: 'answer', answer: 'partial', amount: '٥٠' })).body).toEqual({ state: 'open', received: 50, remaining: 150 });
    const p2 = ((await list(fahd)).find(x => x.id === id2) as unknown as { payments: { answer: string; helper: string }[] }).payments;
    expect(p2).toEqual([expect.objectContaining({ answer: 'received', helper: 'أختك نورة' })]);
    expect((await http().get('/api/ihsan/direct/household').set('cookie', fahd)).body).toEqual({ household: 1, orphans: 0 });
    // He may choose to show his name.
    await http().post('/api/ihsan/direct').set('cookie', fahd).send({ biller: 'الماء', reference: '4444-5555', amount: 50, audience: 'close', showName: true });
    expect((await list(noura)).find(x => (x as unknown as { biller: string }).biller === 'الماء')).toMatchObject({ requester: 'فهد', title: 'أخوك' });
  });
});

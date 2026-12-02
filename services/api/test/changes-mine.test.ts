import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TEMPLATES } from '../src/governance/policy';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// #86: «تعديلاتي»: my own changes to the tree, read only, with their state. Synthetic family (D-057).
describe.skipIf(!testUrl)('my changes', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('lists what I did, newest first, with the state, the person and the fields that changed; never another\'s', async () => {
    const cf = await verified(ctx, 'fahd'), cs = await verified(ctx, 'salman', 'خالد');
    // This test is about the list: the family lets status changes and merges go directly (#152 is tested in governance.test.ts).
    await ctx.pool.query(`insert into family_policy (family_id, version, mode, rules) select id, 1, 'custom', $1 from kin_group where name = 'الاصطناعي'`,
      [JSON.stringify({ ...TEMPLATES.flexible, status_sensitive: { scope: 'ALL', approval: 'DIRECT' }, merge: { scope: 'ALL', approval: 'DIRECT' } })]);
    const son = (await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', cf).send({ relation: 'son', name: { given: 'ماجد' }, alive: true })).body.personId;
    await http().put(`/api/persons/${P().abdullah}/facts`).set('cookie', cf).send({ life: 'deceased', birth: { calendar: 'hijri_umq', year: 1360 }, death: { calendar: 'hijri_umq', year: 1440 } });
    // A copy of خالد (registered) linked to him: waiting for خالد's own answer.
    const dup = (await http().post(`/api/persons/${P().saad}/relatives`).set('cookie', cf).send({ relation: 'son', name: { given: 'خالد' }, options: { sameNameOk: true } })).body.personId;
    expect((await http().post(`/api/persons/${dup}/same-as`).set('cookie', cf).send({ personId: P().khalid })).body).toEqual({ state: 'pending' });
    expect((await http().put('/api/privacy').set('cookie', cf).send({ field: 'phone', audience: 'close' })).status).toBe(200); // a setting, not a tree edit
    const mine = (await http().get('/api/changes/mine').set('cookie', cf)).body;
    expect(mine[0]).toMatchObject({ kind: 'identity_link', state: 'pending', label: 'ربطت شخصًا مكررًا بأصله', confirmations: { yes: 0, need: 1 } });
    const facts = mine.find((x: { kind: string }) => x.kind === 'person.facts');
    expect(facts).toMatchObject({ state: 'applied', label: 'عدّلت بيانات شخص', person: { personId: P().abdullah, name: expect.stringContaining('عبدالله') } });
    expect(facts.diff).toEqual(expect.arrayContaining([{ field: 'الحالة', before: 'حي', after: 'متوفى' }]));
    expect(mine.find((x: { added?: { name: string } }) => x.added?.name.startsWith('ماجد'))).toMatchObject({ kind: 'relative.add_son', label: 'أضفت ابنًا', person: { personId: P().fahd }, added: { personId: son } });
    expect(mine.some((x: { kind: string }) => x.kind.startsWith('privacy.'))).toBe(false);
    expect(son).toBeTruthy();
    // Refused: shown as refused, without who refused.
    await ctx.pool.query(`update change_set set state = 'rejected' where id = $1`, [mine[0].id]);
    await ctx.pool.query(`insert into change_confirmation (change_set_id, confirmer_account_id, answer) select $1, account_id, 'no' from person where id = $2`, [mine[0].id, P().khalid]);
    const again = (await http().get('/api/changes/mine').set('cookie', cf)).body;
    expect(again[0]).toMatchObject({ state: 'rejected', refused: 'رفضه أحد من يحق لهم التأكيد.', confirmations: null });
    expect(JSON.stringify(again[0])).not.toMatch(/خالد بن/);
    // Someone else sees only his own.
    expect((await http().get('/api/changes/mine').set('cookie', cs)).body).toEqual([]);
    expect((await http().get('/api/changes/mine')).status).toBe(401);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KinshipService } from '../src/kinship/kinship.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner's report: «أضفت أمي زوجة لأبي فلم تظهر أمًا لي، ثم أضفت لها ابنًا اسمه بدر فصار أخًا لي».
describe.skipIf(!testUrl)('mother from the father’s wives; a duplicate merged (owner’s report)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  it('a wife added to his father is offered as his mother, never assumed; choosing her records it', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = (await http().post(`/api/persons/${P().abdullah}/relatives`).set('cookie', c).send({ relation: 'wife', name: { given: 'منيرة' }, alive: true })).body.personId;
    const kin = ctx.app.get(KinshipService);
    expect((await kin.engineFor(P().fahd!))!.parents(P().fahd!)).toEqual([P().abdullah]); // not assumed (he may have other wives)
    expect((await http().get(`/api/persons/${P().fahd}/mother-options`).set('cookie', c)).body).toEqual([{ personId: wife, name: 'منيرة' }]);
    expect((await http().put(`/api/persons/${P().fahd}/mother`).set('cookie', c).send({ personId: P().noura })).body).toEqual({ error: 'not_fathers_wife' });
    expect((await http().put(`/api/persons/${P().fahd}/mother`).set('cookie', c).send({ personId: wife })).body).toEqual({ ok: true });
    expect((await kin.engineFor(P().fahd!))!.parents(P().fahd!).sort()).toEqual([P().abdullah, wife].sort());
    expect((await http().put(`/api/persons/${P().fahd}/mother`).set('cookie', c).send({ personId: wife })).body).toEqual({ error: 'mother_exists' });
    expect((await http().get(`/api/persons/${P().fahd}/mother-options`).set('cookie', c)).body).toEqual([]);
  });

  it('adding «a son» to her first offers her husband’s children; a duplicate already made is merged into him with its mother', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = (await http().post(`/api/persons/${P().abdullah}/relatives`).set('cookie', c).send({ relation: 'wife', name: { given: 'منيرة' }, alive: true })).body.personId;
    expect((await http().get(`/api/persons/${wife}/child-options`).set('cookie', c)).body.map((x: { name: string }) => x.name).sort()).toEqual(['فهد', 'نورة'].sort());
    // What happened to the owner: a new «فهد» under her, who becomes his brother.
    const dup = (await http().post(`/api/persons/${wife}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'فهد' }, alive: true, otherParent: P().abdullah, options: { sameNameOk: true } })).body.personId;
    const kin = ctx.app.get(KinshipService);
    expect((await kin.engineFor(P().fahd!))!.children(P().abdullah!)).toContain(dup);
    // «هذا الشخص مكرر»: he says the copy is himself; applied at once, and she becomes his mother.
    expect((await http().post(`/api/persons/${dup}/same-as`).set('cookie', c).send({ personId: P().noura })).body).toEqual({ error: 'gender_differs' });
    expect((await http().post(`/api/persons/${dup}/same-as`).set('cookie', c).send({ personId: P().fahd })).body).toEqual({ state: 'applied' });
    const e = (await kin.engineFor(P().fahd!))!;
    expect(e.parents(P().fahd!).sort()).toEqual([P().abdullah, wife].sort());
    expect(e.children(P().abdullah!).filter(x => x === P().fahd)).toHaveLength(1);
    expect(e.children(P().abdullah!)).not.toContain(dup);
    const tree = (await http().get('/api/tree/focus/me').set('cookie', c)).body;
    expect(tree.siblings.map((s: { name: string }) => s.name).sort()).toEqual(['فهد', 'نورة'].sort()); // no second فهد
    // A registered member is never merged away; a copy of someone else waits for confirmation.
    const salman = await verified(ctx, 'salman');
    expect((await http().post(`/api/persons/${P().salman}/same-as`).set('cookie', c).send({ personId: P().fahd })).body).toEqual({ error: 'registered' });
    // (The app asks before adding a namesake now, D-133; this copy is made as before, on purpose.)
    const dup2 = (await http().post(`/api/persons/${P().saad}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'خالد' }, options: { sameNameOk: true } })).body.personId;
    expect((await http().post(`/api/persons/${dup2}/same-as`).set('cookie', c).send({ personId: P().khalid })).body).toMatchObject({ state: 'pending' }); // #152: under the family's rule first
    expect(salman).toBeTruthy();
  });

  it('owner, 2026-11-17: a son whose recorded father is a copy of the member: the sheet says so (the copy has no wives)', async () => {
    const c = await verified(ctx, 'fahd');
    await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'wife', name: { given: 'منيرة' }, alive: true });
    const copy = (await http().post(`/api/persons/${P().abdullah}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'فهد' }, options: { sameNameOk: true } })).body.personId;
    const ali = (await http().post(`/api/persons/${copy}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'علي' } })).body.personId;
    const own = (await http().post(`/api/persons/${P().fahd}/relatives`).set('cookie', c).send({ relation: 'son', name: { given: 'سعد' } })).body.personId;
    expect((await http().get(`/api/persons/${ali}/mother-options`).set('cookie', c)).body).toEqual([]);
    expect((await http().get(`/api/persons/${ali}/father-check`).set('cookie', c)).body).toEqual({ father: { personId: copy, nasab: 'فهد بن عبدالله بن إبراهيم', isMe: false, wives: 0, likelyMe: true } });
    expect((await http().get(`/api/persons/${own}/father-check`).set('cookie', c)).body.father).toMatchObject({ isMe: true, wives: 1, likelyMe: false });
  });
});


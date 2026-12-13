import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addRelation, createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// WP2 part 3 acceptance (F3-01..F3-04, F3-10..F3-13, C8):
// - profile.addKin preview+confirm (never writes on preview; requires confirm+fingerprint; conservative policy gates cleanly)
// - GET /api/persons/:id/add-options (allowedRelations + existingByCategory with mahram privacy)
// - F3-10 R1 containment: unavailable external match refused; local creation preserved
// - C8 outcome: 'needs_approval' under conservative family_policy
// - F3-11 ambiguous hidden-person fix (visible+hidden -> will_link_existing; 2 hidden -> will_create without leaking IDs)
// - F3-12 / F3-13 milk_mother & maternal_uncle via preview+confirm visible in /api/tree/focus/:id and /api/profile
const ASSUME = {
  kinPreview: '/api/profile/kin/preview',
  kinSave: '/api/profile/kin',
  addOptions: (id: string) => `/api/persons/${id}/add-options`,
  preview: (id: string) => `/api/persons/${id}/relatives/preview`,
  save: (id: string) => `/api/persons/${id}/relatives`,
  focus: (id: string) => `/api/tree/focus/${id}`,
  kinTree: (id: string) => `/api/tree/kin/${id}`,
  profile: '/api/profile',
  f: { outcome: 'outcome', words: 'relationText', approval: 'needsApproval', fingerprint: 'fingerprint' },
  confirm: 'confirm',
  fingerprint: 'fingerprint',
  opt: { allowed: 'allowedRelations', existing: 'existingByCategory' },
  isPendingKin: (body: Record<string, unknown>) =>
    body.pending === true ||
    body.status === 'pending' ||
    (Array.isArray(body.pending) && body.pending.length > 0) ||
    typeof body.govRequestId === 'string',
  tables: [
    'person',
    'person_name',
    'person_record',
    'relation',
    'nursing',
    'membership',
    'change_set',
    'audit_log',
    'gov_request',
    'gov_vote',
    'limited_relative_change',
  ],
};

describe.skipIf(!testUrl)('WP2 part 3: kin preview, add-options, F3-10, C8, F3-11, F3-12/13', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  const counts = async () => {
    const out: Record<string, number> = {};
    for (const t of ASSUME.tables) {
      if ((await ctx.pool.query('select to_regclass($1) as r', [`public.${t}`])).rows[0].r) {
        out[t] = Number((await ctx.pool.query(`select count(*) from ${t}`)).rows[0].count);
      }
    }
    return out;
  };

  const kinPreview = (c: string, body: object) => http().post(ASSUME.kinPreview).set('cookie', c).send(body);
  const kinSave = (c: string, body: object, fingerprint?: string, confirm: boolean | null = true) =>
    http().post(ASSUME.kinSave).set('cookie', c).send({
      ...body,
      ...(confirm === null ? {} : { [ASSUME.confirm]: confirm }),
      ...(fingerprint === undefined ? {} : { [ASSUME.fingerprint]: fingerprint }),
    });
  const kinFp = async (c: string, body: object) => {
    const r = await kinPreview(c, body).expect(200);
    expect(typeof r.body[ASSUME.f.fingerprint]).toBe('string');
    expect((r.body[ASSUME.f.fingerprint] as string).length).toBeGreaterThan(0);
    return r.body[ASSUME.f.fingerprint] as string;
  };

  const relPreview = (c: string, target: string, body: object) =>
    http().post(ASSUME.preview(target)).set('cookie', c).send(body);
  const relSave = (c: string, target: string, body: object, fingerprint?: string, confirm: boolean | null = true) =>
    http().post(ASSUME.save(target)).set('cookie', c).send({
      ...body,
      ...(confirm === null ? {} : { [ASSUME.confirm]: confirm }),
      ...(fingerprint === undefined ? {} : { [ASSUME.fingerprint]: fingerprint }),
    });
  const relFp = async (c: string, target: string, body: object) => {
    const r = await relPreview(c, target, body).expect(200);
    expect(typeof r.body[ASSUME.f.fingerprint]).toBe('string');
    return r.body[ASSUME.f.fingerprint] as string;
  };

  it('F3-01/F3-03: /api/profile/kin/preview never writes for all 4 kinds; /api/profile/kin requires confirm + valid fingerprint', async () => {
    const c = await verified(ctx, 'fahd');
    const motherBody = { kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false };
    const spouseBody = { kind: 'spouse', name: { given: 'ريم' }, alive: true };
    const milkBody = { kind: 'milk_mother', name: { given: 'لطيفة' }, alive: null };
    const uncleBody = { kind: 'maternal_uncle', name: { given: 'ناصر' }, alive: true };

    // 1. Preview mother, spouse, milk_mother without writing anything.
    for (const [label, body] of [
      ['mother', motherBody],
      ['spouse', spouseBody],
      ['milk_mother', milkBody],
    ] as const) {
      const before = await counts();
      const pv = await kinPreview(c, body).expect(200);
      expect(typeof pv.body[ASSUME.f.outcome], label).toBe('string');
      expect(typeof pv.body[ASSUME.f.words], label).toBe('string');
      expect((pv.body[ASSUME.f.words] as string).length, label).toBeGreaterThan(0);
      expect(typeof pv.body[ASSUME.f.approval], label).toBe('boolean');
      expect(typeof pv.body[ASSUME.f.fingerprint], label).toBe('string');
      expect((pv.body[ASSUME.f.fingerprint] as string).length, label).toBeGreaterThan(0);
      expect(await counts(), label).toEqual(before);
    }

    // 2. Save rejects missing confirm, confirm:false, missing/empty/mismatched/stale fingerprint (4xx) and writes nothing.
    const fpMother = await kinFp(c, motherBody);
    const beforeRejects = await counts();
    const badSaves = [
      ['missing confirm', await kinSave(c, motherBody, fpMother, null)],
      ['confirm false', await kinSave(c, motherBody, fpMother, false)],
      ['missing fingerprint', await kinSave(c, motherBody, undefined, true)],
      ['empty fingerprint', await kinSave(c, motherBody, '', true)],
      ['mismatched fingerprint (different name)', await kinSave(c, { ...motherBody, name: { given: 'نورة' } }, fpMother, true)],
      ['mismatched fingerprint (different kind)', await kinSave(c, spouseBody, fpMother, true)],
    ] as const;
    for (const [label, res] of badSaves) {
      expect(res.status, label).toBeGreaterThanOrEqual(400);
      expect(res.status, label).toBeLessThan(500);
    }
    expect(await counts()).toEqual(beforeRejects);

    // 3. Stale fingerprint: preview spouse, mutate state by confirming mother, then old spouse fingerprint is refused (4xx).
    const staleSpouseFp = await kinFp(c, spouseBody);
    const mRes = await kinSave(c, motherBody, fpMother, true).expect(200);
    expect(mRes.body.mother).toEqual({ given: 'هيا', alive: false, confirmed: true });

    const beforeStale = await counts();
    const staleRes = await kinSave(c, spouseBody, staleSpouseFp, true);
    expect(staleRes.status).toBeGreaterThanOrEqual(400);
    expect(staleRes.status).toBeLessThan(500);
    expect(await counts()).toEqual(beforeStale);

    // 4. Confirming spouse, milk_mother, and maternal_uncle (previewed after deceased mother) returns updated ProfileView.
    const sRes = await kinSave(c, spouseBody, await kinFp(c, spouseBody), true).expect(200);
    expect(sRes.body.spouses).toEqual([{ given: 'ريم', alive: true, confirmed: true }]);

    const mmRes = await kinSave(c, milkBody, await kinFp(c, milkBody), true).expect(200);
    expect(mmRes.body.milkMothers).toEqual([{ given: 'لطيفة', alive: null, confirmed: true }]);

    const beforeUncle = await counts();
    const unclePv = await kinPreview(c, uncleBody).expect(200);
    expect(typeof unclePv.body[ASSUME.f.outcome]).toBe('string');
    expect(typeof unclePv.body[ASSUME.f.words]).toBe('string');
    expect(typeof unclePv.body[ASSUME.f.approval]).toBe('boolean');
    expect(typeof unclePv.body[ASSUME.f.fingerprint]).toBe('string');
    expect(await counts()).toEqual(beforeUncle);

    const uRes = await kinSave(c, uncleBody, unclePv.body[ASSUME.f.fingerprint], true).expect(200);
    expect(uRes.body.maternalUncles).toEqual([{ given: 'ناصر', alive: true, confirmed: true }]);
    expect(uRes.body.mother).toEqual({ given: 'هيا', alive: false, confirmed: true });
    expect(uRes.body.spouses).toEqual([{ given: 'ريم', alive: true, confirmed: true }]);
    expect(uRes.body.milkMothers).toEqual([{ given: 'لطيفة', alive: null, confirmed: true }]);
  });

  it('F3-01/F3-03: under conservative family_policy, /api/profile/kin/preview returns needsApproval:true and confirm gates as pending', async () => {
    const c = await verified(ctx, 'fahd');
    const family = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'conservative', '{\"add_completion\":{\"scope\":\"CLOSE\",\"approval\":\"MODERATOR_APPROVAL\"}}')", [family]);

    const motherBody = { kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false };
    const beforePreview = await counts();
    const pv = await kinPreview(c, motherBody).expect(200);
    expect(pv.body[ASSUME.f.approval]).toBe(true);
    expect(typeof pv.body[ASSUME.f.fingerprint]).toBe('string');
    expect(await counts()).toEqual(beforePreview);

    const beforeSave = await counts();
    const sv = await kinSave(c, motherBody, pv.body[ASSUME.f.fingerprint], true);
    expect(sv.status).toBeGreaterThanOrEqual(200);
    expect(sv.status).toBeLessThan(300);
    const afterSave = await counts();
    expect(afterSave.gov_request).toBe(beforeSave.gov_request! + 1);
    expect(afterSave.person).toBe(beforeSave.person);
    expect(sv.body.mother ?? null).toBeNull();
    expect(ASSUME.isPendingKin(sv.body)).toBe(true);
  });

  it('F3-02/F3-04: GET /api/persons/:id/add-options tailors allowedRelations and existingByCategory while hiding protected women from non-mahrams', async () => {
    const fahd = await verified(ctx, 'fahd');
    const salman = await verified(ctx, 'salman');

    // Fahd (male, already has father abdullah, sister noura).
    const fahdOpts = await http().get(ASSUME.addOptions(P().fahd!)).set('cookie', fahd).expect(200);
    const fahdAllowed = fahdOpts.body[ASSUME.opt.allowed] as string[];
    expect(Array.isArray(fahdAllowed)).toBe(true);
    expect(fahdAllowed).not.toContain('father');
    expect(fahdAllowed).not.toContain('husband');
    expect(fahdAllowed).toEqual(expect.arrayContaining(['son', 'daughter', 'wife', 'mother', 'brother', 'sister']));
    const fahdExisting = fahdOpts.body[ASSUME.opt.existing] as Record<string, unknown[]>;
    expect(JSON.stringify(fahdExisting.sister)).toContain('نورة');
    expect(JSON.stringify(fahdExisting.sister)).toContain(P().noura!);

    // Noura (female, already has father abdullah).
    const nouraOpts = await http().get(ASSUME.addOptions(P().noura!)).set('cookie', fahd).expect(200);
    const nouraAllowed = nouraOpts.body[ASSUME.opt.allowed] as string[];
    expect(nouraAllowed).not.toContain('father');
    expect(nouraAllowed).not.toContain('wife');
    expect(nouraAllowed).toEqual(expect.arrayContaining(['husband', 'son', 'daughter', 'mother', 'brother', 'sister']));

    // Abdullah viewed by mahram Fahd: sees son Fahd and daughter Noura.
    const abdFahd = await http().get(ASSUME.addOptions(P().abdullah!)).set('cookie', fahd).expect(200);
    const abdFahdExisting = abdFahd.body[ASSUME.opt.existing] as Record<string, unknown[]>;
    expect(JSON.stringify(abdFahdExisting.son)).toContain('فهد');
    expect(JSON.stringify(abdFahdExisting.son)).toContain(P().fahd!);
    expect(JSON.stringify(abdFahdExisting.daughter)).toContain('نورة');
    expect(JSON.stringify(abdFahdExisting.daughter)).toContain(P().noura!);

    // Abdullah viewed by non-mahram Salman: sees Fahd in son, must NOT see Noura's name or ID in daughter (or anywhere).
    const abdSalman = await http().get(ASSUME.addOptions(P().abdullah!)).set('cookie', salman).expect(200);
    const abdSalmanExisting = abdSalman.body[ASSUME.opt.existing] as Record<string, unknown[]>;
    expect(JSON.stringify(abdSalmanExisting.son)).toContain('فهد');
    expect(JSON.stringify(abdSalmanExisting.son)).toContain(P().fahd!);
    expect(JSON.stringify(abdSalmanExisting.daughter ?? [])).not.toContain('نورة');
    expect(JSON.stringify(abdSalmanExisting.daughter ?? [])).not.toContain(P().noura!);
    expect(JSON.stringify(abdSalman.body)).not.toContain('نورة');
    expect(JSON.stringify(abdSalman.body)).not.toContain(P().noura!);
  });

  it('F3-10: unavailable external match is refused without writes; local creation still requires preview and confirmation', async () => {
    const c = await verified(ctx, 'fahd');
    const { rows: [g] } = await ctx.pool.query<{ id: string }>(
      "insert into kin_group(kind, name) values ('family', 'عائلة أخرى') returning id",
    );
    const plainBody = { relation: 'wife', name: { given: 'سلمى' }, options: { match: 'search' } };
    const famBody = { ...plainBody, options: { match: 'search', familyId: g!.id } };
    const before = await counts();
    const bridgeCount = async () => (await ctx.pool.query('select count(*) from person_family_link')).rows[0].count;
    const bridges = await bridgeCount();
    // Lead, owner ruling 2026-12-13 (D-293): another family's tree is reached only by a link request, which first asks
    // for the father's name; nothing is written.
    const asked = await relPreview(c, P().fahd!, famBody).expect(200);
    expect(asked.body).toMatchObject({ outcome: 'ask_more_names', ask: 2 });
    expect(asked.body.fingerprint).toBeUndefined();
    await relSave(c, P().fahd!, famBody, 'invalid', true).expect(409, { error: 'stale_preview', outcome: 'stale_preview' });
    expect(await counts()).toEqual(before);
    expect(await bridgeCount()).toBe(bridges);

    // A local name is not an explicit selection of another family's tree.
    const plainPv = await relPreview(c, P().fahd!, plainBody).expect(200);
    expect(plainPv.body[ASSUME.f.outcome]).toBe('will_create');
    expect(typeof plainPv.body[ASSUME.f.fingerprint]).toBe('string');
    expect(plainPv.body[ASSUME.f.fingerprint].length).toBeGreaterThan(0);
    expect(typeof plainPv.body[ASSUME.f.words]).toBe('string');
    expect(await counts()).toEqual(before);
    const sv = await relSave(c, P().fahd!, plainBody, plainPv.body[ASSUME.f.fingerprint], true).expect(200);
    expect(typeof sv.body.personId).toBe('string');
    expect((await counts()).person).toBe(before.person! + 1);
    expect(await bridgeCount()).toBe(bridges);
  });

  it('C8: under conservative family_policy, previewing a new gated addition returns outcome needs_approval and needsApproval:true', async () => {
    const c = await verified(ctx, 'fahd');
    const family = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'conservative', '{\"add_completion\":{\"scope\":\"CLOSE\",\"approval\":\"MODERATOR_APPROVAL\"}}')", [family]);

    const body = { relation: 'son', name: { given: 'مازن' }, options: { match: 'search' } };
    const before = await counts();
    const pv = await relPreview(c, P().fahd!, body).expect(200);
    expect(pv.body[ASSUME.f.outcome]).toBe('needs_approval');
    expect(pv.body[ASSUME.f.approval]).toBe(true);
    expect(typeof pv.body[ASSUME.f.fingerprint]).toBe('string');
    expect(await counts()).toEqual(before);

    const sv = await relSave(c, P().fahd!, body, pv.body[ASSUME.f.fingerprint], true).expect(200);
    const after = await counts();
    expect(after.gov_request).toBe(before.gov_request! + 1);
    expect(after.person).toBe(before.person);
    expect(sv.body).toBeTruthy();
  });

  it('F3-11: ambiguous match with hidden living woman resolves cleanly for non-mahram without ask_more_names or ID leak', async () => {
    const salman = await verified(ctx, 'salman');
    const family = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;

    // Case 1: Noura (hidden living woman, father عبدالله) + a visible woman with same name & father in viewer's tree.
    const visibleWoman = await createPerson(ctx.pool, {
      name: { given: 'نورة', father: 'عبدالله' },
      gender: 'f',
      life: 'alive',
      createdBy: null,
      groupId: family,
    });
    const { rows: [abdRec] } = await ctx.pool.query<{ id: string }>(
      'select id from person_record where person_id = $1 limit 1',
      [P().abdullah!],
    );
    await addRelation(ctx.pool, 'PARENT_OF', abdRec!.id, visibleWoman.recordId, 'confirmed', null, null);
    await ctx.pool.query(
      'update person set component_id = (select component_id from person where id = $2) where id = $1',
      [visibleWoman.personId, P().salman!],
    );
    await ctx.pool.query(
      "insert into privacy_setting (person_id, presence_audience) values ($1, 'verified') on conflict (person_id) do update set presence_audience = 'verified'",
      [visibleWoman.personId],
    );

    const searchOne = await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', salman).expect(200);
    expect(JSON.stringify(searchOne.body)).toContain(visibleWoman.personId);
    expect(JSON.stringify(searchOne.body)).not.toContain(P().noura!);

    const pvOne = await relPreview(salman, P().salman!, {
      relation: 'wife',
      name: { given: 'نورة', father: 'عبدالله' },
      options: { match: 'search' },
    }).expect(200);
    expect(pvOne.body[ASSUME.f.outcome]).toBe('will_link_existing');
    expect(JSON.stringify(pvOne.body)).not.toContain(P().noura!);

    // Case 2: two hidden living women matching by name & ancestors -> will_create and neither ID appears in response.
    await ctx.pool.query(
      "update privacy_setting set presence_audience = 'mahrams_women' where person_id = $1",
      [visibleWoman.personId],
    );
    const searchNone = await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', salman).expect(200);
    expect(searchNone.body).toEqual([]);

    const pvTwo = await relPreview(salman, P().salman!, {
      relation: 'wife',
      name: { given: 'نورة', father: 'عبدالله' },
      options: { match: 'search' },
    }).expect(200);
    expect(pvTwo.body[ASSUME.f.outcome]).toBe('will_create');
    expect(JSON.stringify(pvTwo.body)).not.toContain(P().noura!);
    expect(JSON.stringify(pvTwo.body)).not.toContain(visibleWoman.personId);
  });

  it('F3-12 / F3-13: milk mother and maternal uncle (after deceased mother) saved via preview+confirm appear in focus and profile', async () => {
    const c = await verified(ctx, 'fahd');

    const milkBody = { kind: 'milk_mother', name: { given: 'لطيفة' }, alive: null };
    await kinSave(c, milkBody, await kinFp(c, milkBody), true).expect(200);

    const motherBody = { kind: 'mother', name: { given: 'هيا', father: 'محمد', family: 'المثالي' }, alive: false };
    await kinSave(c, motherBody, await kinFp(c, motherBody), true).expect(200);

    const uncleBody = { kind: 'maternal_uncle', name: { given: 'ناصر' }, alive: true };
    await kinSave(c, uncleBody, await kinFp(c, uncleBody), true).expect(200);

    const profile = await http().get(ASSUME.profile).set('cookie', c).expect(200);
    expect(profile.body.mother).toMatchObject({ given: 'هيا', alive: false });
    expect(profile.body.milkMothers).toEqual(expect.arrayContaining([expect.objectContaining({ given: 'لطيفة' })]));
    expect(profile.body.maternalUncles).toEqual(expect.arrayContaining([expect.objectContaining({ given: 'ناصر' })]));

    const focus = await http().get(ASSUME.focus(P().fahd!)).set('cookie', c).expect(200);
    expect(focus.body.person.mother).toMatchObject({ name: 'هيا' });
    expect(focus.body.person.milkMothers).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'لطيفة' })]));
    const kinTree = await http().get(ASSUME.kinTree(P().fahd!)).set('cookie', c).expect(200);
    expect(JSON.stringify(kinTree.body)).toContain('ناصر');
  });
});

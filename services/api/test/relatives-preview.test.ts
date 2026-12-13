import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPerson } from '../src/persons/persons';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// WP2 acceptance (contract C2, C3, C8; F3-01..F3-13): preview never writes; save needs confirm + fingerprint; batch splits outcomes.
// Written from the contract, before the implementation. Every detail the contract leaves open lives in ASSUME.
const ASSUME = {
  preview: (id: string) => `/api/persons/${id}/relatives/preview`,
  save: (id: string) => `/api/persons/${id}/relatives`,
  batch: (id: string) => `/api/persons/${id}/relatives/batch`,
  /** Preview response fields. */
  f: { outcome: 'outcome', words: 'relationText', approval: 'needsApproval', fingerprint: 'fingerprint' },
  /** Save/batch request fields. */
  confirm: 'confirm', fingerprint: 'fingerprint',
  /** Error codes (HTTP status is only asserted to be 4xx, stale is 409). */
  err: { confirm: 'confirm_required', fingerprint: 'fingerprint_required', stale: 'stale_preview', notAllowed: 'not_allowed' },
  /** Batch: request `rows`, response `rows` each with `status`; a row depends on an earlier one through `targetRow` (index). */
  rows: 'rows', status: 'status', targetRow: 'targetRow',
  st: { saved: 'saved', gov: 'gov_request', review: 'review', held: 'held' },
  /** Tables whose row counts must not change on preview (the ones that exist are counted). */
  tables: ['person', 'person_name', 'person_record', 'relation', 'membership', 'change_set', 'audit_log', 'gov_request', 'gov_vote', 'limited_relative_change'],
};
// Lead, owner ruling 2026-12-13 (D-293): 'will_request_link' joins the outcomes.
const OUTCOMES = ['will_create', 'will_link_existing', 'will_link_other_family', 'will_request_link', 'needs_approval', 'ask_more_names', 'possible_family_not_person', 'already_linked', 'not_allowed', 'stale_preview'];

describe.skipIf(!testUrl)('add relatives: preview, confirm, batch (WP2)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;

  const counts = async () => {
    const out: Record<string, number> = {};
    for (const t of ASSUME.tables) {
      if ((await ctx.pool.query('select to_regclass($1) as r', [`public.${t}`])).rows[0].r) out[t] = Number((await ctx.pool.query(`select count(*) from ${t}`)).rows[0].count);
    }
    return out;
  };
  const sonBody = (given = 'مازن') => ({ relation: 'son', name: { given }, options: { match: 'search' } });
  const preview = (c: string, target: string, body: object) => http().post(ASSUME.preview(target)).set('cookie', c).send(body);
  // `confirm: null` omits the field (an explicit undefined would fall back to the default `true`).
  const save = (c: string, target: string, body: object, fingerprint?: string, confirm: boolean | null = true) =>
    http().post(ASSUME.save(target)).set('cookie', c).send({ ...body, ...(confirm === null ? {} : { [ASSUME.confirm]: confirm }), ...(fingerprint === undefined ? {} : { [ASSUME.fingerprint]: fingerprint }) });
  const fp = async (c: string, target: string, body: object) => {
    const r = await preview(c, target, body).expect(200);
    expect(typeof r.body[ASSUME.f.fingerprint]).toBe('string');
    return r.body[ASSUME.f.fingerprint] as string;
  };
  const code = (r: { body: Record<string, unknown> }) => (r.body.outcome ?? r.body.error ?? r.body.code) as string | undefined;
  const personCount = async () => Number((await ctx.pool.query('select count(*) from person')).rows[0].count);
  const crossFamily = async () => {
    const { rows: [g] } = await ctx.pool.query<{ id: string }>("insert into kin_group(kind,name) values ('family','عائلة المثال') returning id");
    const father = await createPerson(ctx.pool, { name: { given: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: g!.id });
    const wife = await createPerson(ctx.pool, { name: { given: 'ريم' }, gender: 'f', life: 'alive', createdBy: null, groupId: g!.id });
    const { addRelation } = await import('../src/persons/persons');
    await addRelation(ctx.pool, 'PARENT_OF', father.recordId, wife.recordId, 'confirmed', null, null);
    return { familyId: g!.id, wife };
  };

  it('C2-01 preview never writes: new son, match in another family, and no-match search', async () => {
    const c = await verified(ctx, 'fahd');
    const { familyId, wife } = await crossFamily();
    const noura = await verified(ctx, 'noura');
    await createPerson(ctx.pool, { name: { given: 'راشد', father: 'زيد' }, gender: 'm', life: 'alive', createdBy: null, groupId: familyId });
    const protectedBody = { relation: 'wife', name: { given: 'ريم', father: 'زيد', family: 'عائلة المثال' }, options: { match: 'search', familyId } };
    const absentBody = { ...protectedBody, name: { ...protectedBody.name, given: 'غير موجود' } };
    const beforeRefusal = await counts();
    const bridgeCount = async () => (await ctx.pool.query('select count(*) from person_family_link')).rows[0].count;
    const bridges = await bridgeCount();
    // Lead, owner ruling 2026-12-13 (D-293): another family's tree is reached by a link request. A protected and an
    // absent record give the same preview (no record named), and the preview writes nothing.
    const hidden = await preview(c, P().fahd!, protectedBody).expect(200);
    const absent = await preview(c, P().fahd!, absentBody).expect(200);
    expect(hidden.body.outcome).toBe('will_request_link');
    expect({ ...hidden.body, fingerprint: undefined, relationText: undefined }).toEqual({ ...absent.body, fingerprint: undefined, relationText: undefined });
    expect(JSON.stringify(hidden.body)).not.toContain(wife.personId);
    expect(await counts()).toEqual(beforeRefusal);
    expect(await bridgeCount()).toBe(bridges);
    const cases: [string, string, string, object, string[]][] = [
      ['new son', c, P().fahd!, sonBody(), ['will_create']],
      ['no match', c, P().fahd!, { relation: 'wife', name: { given: 'سلمى' }, options: { match: 'search' } }, ['will_create']],
      ['visible match in another tree', noura, P().noura!, { relation: 'husband', name: { given: 'راشد', father: 'زيد', family: 'عائلة المثال' }, alive: true, options: { match: 'search', familyId } }, ['will_request_link']],
    ];
    for (const [label, session, target, body, expected] of cases) {
      const before = await counts();
      const r = await preview(session, target, body).expect(200);
      expect(expected, label).toContain(r.body[ASSUME.f.outcome]);
      expect(OUTCOMES).toContain(r.body[ASSUME.f.outcome]);
      expect(typeof r.body[ASSUME.f.words], label).toBe('string');
      expect((r.body[ASSUME.f.words] as string).length, label).toBeGreaterThan(0);
      expect(typeof r.body[ASSUME.f.approval], label).toBe('boolean');
      expect(typeof r.body[ASSUME.f.fingerprint], label).toBe('string');
      expect(await counts(), label).toEqual(before);
      expect(await bridgeCount(), label).toBe(bridges);
      if (label === 'visible match in another tree') {
        expect(r.body.effect).toMatchObject({ creates: true, linksExisting: false, otherFamily: true }); // D-293: asked, not linked
      }
    }
  });

  it('C2-01b preview says approval is needed when the family rule requires it, still without writing', async () => {
    const c = await verified(ctx, 'fahd');
    const family = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'conservative', '{}')", [family]);
    const before = await counts();
    const r = await preview(c, P().fahd!, sonBody()).expect(200);
    expect(r.body[ASSUME.f.approval]).toBe(true);
    expect(await counts()).toEqual(before);
    const plain = await preview(c, P().fahd!, { relation: 'wife', name: { given: 'سلمى' }, options: { match: 'search' } }).expect(200);
    expect(typeof plain.body[ASSUME.f.approval]).toBe('boolean');
  });

  it('C2-02 save without confirm:true or without a fingerprint is refused and writes nothing', async () => {
    const c = await verified(ctx, 'fahd');
    const fingerprint = await fp(c, P().fahd!, sonBody());
    const before = await counts();
    for (const [label, r] of [
      ['no confirm', await save(c, P().fahd!, sonBody(), fingerprint, null)],
      ['confirm false', await save(c, P().fahd!, sonBody(), fingerprint, false)],
      ['no fingerprint', await save(c, P().fahd!, sonBody(), undefined, true)],
      ['empty fingerprint', await save(c, P().fahd!, sonBody(), '', true)],
    ] as const) {
      expect(r.status, label).toBeGreaterThanOrEqual(400);
      expect(r.status, label).toBeLessThan(500);
    }
    expect(code(await save(c, P().fahd!, sonBody(), fingerprint, null))).toBe(ASSUME.err.confirm);
    expect(code(await save(c, P().fahd!, sonBody(), undefined, true))).toBe(ASSUME.err.fingerprint);
    expect(await counts()).toEqual(before);
  });

  it('C2-03 save with a valid preview fingerprint creates exactly one person and the relation', async () => {
    const c = await verified(ctx, 'fahd');
    const fingerprint = await fp(c, P().fahd!, sonBody());
    const before = await counts();
    const r = await save(c, P().fahd!, sonBody(), fingerprint).expect(200);
    expect(typeof r.body.personId).toBe('string');
    const after = await counts();
    expect(after.person).toBe(before.person! + 1);
    expect(after.person_name).toBe(before.person_name! + 1);
    expect(after.relation).toBe(before.relation! + 1);
    const rel = await ctx.pool.query(
      `select r.type from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
        where a.person_id = $1 and b.person_id = $2`, [P().fahd, r.body.personId]);
    expect(rel.rows).toEqual([{ type: 'PARENT_OF' }]);
  });

  it('C2-04 stale_preview: the graph changed after the preview, so the old fingerprint is refused and nothing is written', async () => {
    const c = await verified(ctx, 'fahd');
    const old = await fp(c, P().fahd!, sonBody());
    const other = await fp(c, P().fahd!, sonBody('رائد'));
    await save(c, P().fahd!, sonBody('رائد'), other).expect(200); // the target's children changed
    const before = await counts();
    const r = await save(c, P().fahd!, sonBody(), old);
    expect(r.status).toBe(409);
    expect(code(r)).toBe(ASSUME.err.stale);
    expect(await counts()).toEqual(before);
    // A fresh preview of the same input works again.
    await save(c, P().fahd!, sonBody(), await fp(c, P().fahd!, sonBody())).expect(200);
  });

  it('C2-05 a fingerprint from a different input is refused', async () => {
    const c = await verified(ctx, 'fahd');
    const fingerprint = await fp(c, P().fahd!, sonBody('مازن'));
    const before = await counts();
    for (const body of [sonBody('ماجد'), { ...sonBody('مازن'), relation: 'daughter' }, { ...sonBody('مازن'), alive: true }]) {
      const r = await save(c, P().fahd!, body, fingerprint);
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(code(r)).toBe(ASSUME.err.stale);
    }
    const elsewhere = await save(c, P().abdullah!, sonBody('مازن'), fingerprint); // same input on another target
    expect(elsewhere.status).toBeGreaterThanOrEqual(400);
    expect(await counts()).toEqual(before);
  });

  it('C2-06 permission is checked at preview and again at save (not_allowed)', async () => {
    const outsider = await verified(ctx, 'salman'); // a non-mahram cousin may not edit a protected woman's circle
    const fahd = await verified(ctx, 'fahd');
    const body = { relation: 'son', name: { given: 'ماجد' }, options: { match: 'search' } };
    const before = await counts();
    const pv = await preview(outsider, P().noura!, body);
    expect(code(pv)).toBe(ASSUME.err.notAllowed);
    expect(pv.body[ASSUME.f.fingerprint]).toBeUndefined();
    const own = await fp(fahd, P().fahd!, sonBody()); // a genuine fingerprint, from a different (allowed) context
    for (const fingerprint of [own, 'a'.repeat(64)]) {
      const sv = await save(outsider, P().noura!, body, fingerprint);
      expect(sv.status).toBeGreaterThanOrEqual(400);
      expect(code(sv)).toBe(ASSUME.err.notAllowed);
    }
    expect(await counts()).toEqual(before);
  });

  it('C2-07 privacy: a protected woman who would match is reported to a non-mahram as no match, without leaking her', async () => {
    const outsider = await verified(ctx, 'salman');
    const mahram = await verified(ctx, 'fahd');
    const search = await http().get('/api/tree/search').query({ q: 'نورة' }).set('cookie', outsider);
    expect(search.body).toEqual([]); // precondition: she is hidden from this viewer (D-101)
    // #260 REC-14 / F3-07: a sibling's parents are never assumed, so the request states them as the sheet now always does.
    const body = { relation: 'sister', name: { given: 'نورة' }, options: { match: 'search', shareFather: true, siblingMother: 'same' } };
    const before = await counts();
    const r = await preview(outsider, P().salman!, body).expect(200);
    expect(r.body[ASSUME.f.outcome]).toBe('will_create'); // reported as no match
    expect(JSON.stringify(r.body)).not.toContain(P().noura!);
    expect(r.body.person ?? r.body.match ?? r.body.matched).toBeUndefined();
    expect(await counts()).toEqual(before);
    // The same woman is visible to her brother: the mahram sees the match (so the test is not vacuous).
    const seen = await preview(mahram, P().abdullah!, { relation: 'daughter', name: { given: 'نورة' }, options: { match: 'search' } });
    expect(['already_linked', 'will_link_existing']).toContain(code(seen));
  });

  it('C2-08 life status defaults to unknown when not given, and «alive:false» is deceased', async () => {
    const c = await verified(ctx, 'fahd');
    const a = await save(c, P().fahd!, sonBody('مازن'), await fp(c, P().fahd!, sonBody('مازن'))).expect(200);
    expect((await ctx.pool.query('select life_status from person where id = $1', [a.body.personId])).rows[0].life_status).toBe('unknown');
    const dead = { ...sonBody('وليد'), alive: false };
    const b = await save(c, P().fahd!, dead, await fp(c, P().fahd!, dead)).expect(200);
    expect((await ctx.pool.query('select life_status from person where id = $1', [b.body.personId])).rows[0].life_status).toBe('deceased');
  });

  it('C2-09 a spouse\'s children are not linked unless passed explicitly in options.children', async () => {
    const c = await verified(ctx, 'fahd');
    const wife = { relation: 'wife', name: { given: 'منيرة' }, options: { match: 'search' } };
    const w = await save(c, P().abdullah!, wife, await fp(c, P().abdullah!, wife)).expect(200);
    const kidsOf = async (person: string) => (await ctx.pool.query(
      `select b.person_id from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
        where r.type = 'PARENT_OF' and a.person_id = $1`, [person])).rows.map(x => x.person_id);
    expect(await kidsOf(w.body.personId)).toEqual([]);
    const explicit = { relation: 'wife', name: { given: 'هدى' }, options: { match: 'search', children: [P().noura] } };
    const e = await save(c, P().abdullah!, explicit, await fp(c, P().abdullah!, explicit)).expect(200);
    expect(await kidsOf(e.body.personId)).toEqual([P().noura]);
  });

  it('C2-10 batch: preview returns per-row outcomes and writes nothing; confirm saves per row; dependents are held; duplicates collapse', async () => {
    const c = await verified(ctx, 'fahd');
    const rows = [
      { relation: 'son', name: { given: 'مازن' }, options: { match: 'search' } },
      { relation: 'daughter', name: { given: 'لمى' }, options: { match: 'search' } },
      { relation: 'husband', name: { given: 'بدر' }, options: { match: 'search' } }, // invalid for a man: this row fails
      { relation: 'son', name: { given: 'تميم' }, options: { match: 'search' }, [ASSUME.targetRow]: 2 }, // depends on the failing row
      { relation: 'son', name: { given: 'مازن' }, options: { match: 'search' } }, // identical to row 0
    ];
    const before = await counts();
    const pv = await http().post(ASSUME.batch(P().fahd!)).set('cookie', c).send({ [ASSUME.rows]: rows }).expect(200);
    const pr = pv.body[ASSUME.rows] as Record<string, unknown>[];
    expect(pr).toHaveLength(rows.length);
    expect(pr[0]![ASSUME.f.outcome]).toBe('will_create');
    expect(typeof pr[0]![ASSUME.f.fingerprint]).toBe('string');
    expect(pr[2]![ASSUME.f.outcome]).not.toBe('will_create');
    expect(await counts()).toEqual(before);

    const send = rows.map((r, i) => ({ ...r, ...(pr[i]![ASSUME.f.fingerprint] ? { [ASSUME.fingerprint]: pr[i]![ASSUME.f.fingerprint] } : {}) }));
    const done = await http().post(ASSUME.batch(P().fahd!)).set('cookie', c).send({ [ASSUME.confirm]: true, [ASSUME.rows]: send }).expect(200);
    const dr = done.body[ASSUME.rows] as Record<string, string>[];
    const status = dr.map(r => r[ASSUME.status]);
    expect(status[0]).toBe(ASSUME.st.saved);
    expect(status[1]).toBe(ASSUME.st.saved);
    expect(status[2]).not.toBe(ASSUME.st.saved);
    expect(status[3]).toBe(ASSUME.st.held);
    expect(status[4]).not.toBe(ASSUME.st.saved);
    expect(status.filter(s => s === ASSUME.st.saved)).toHaveLength(2);
    expect(Object.values(ASSUME.st)).toEqual(expect.arrayContaining(status.filter((s): s is string => !!s).filter(s => Object.values(ASSUME.st).includes(s))));
    const named = async (n: string) => Number((await ctx.pool.query('select count(*) from person_name where given = $1', [n])).rows[0].count);
    expect([await named('مازن'), await named('لمى'), await named('بدر'), await named('تميم')]).toEqual([1, 1, 0, 0]);
  });

  it('C2-10b batch under a family rule: rows needing approval become gov_request, the rest are not blocked', async () => {
    const c = await verified(ctx, 'fahd');
    const family = (await ctx.pool.query("select id from kin_group where name = 'الاصطناعي'")).rows[0].id;
    await ctx.pool.query("insert into family_policy (family_id, version, mode, rules) values ($1, 1, 'conservative', '{}')", [family]);
    const rows = [{ relation: 'son', name: { given: 'مازن' }, options: { match: 'search' } }];
    const pv = await http().post(ASSUME.batch(P().fahd!)).set('cookie', c).send({ [ASSUME.rows]: rows }).expect(200);
    const pr = pv.body[ASSUME.rows] as Record<string, unknown>[];
    const before = await counts();
    const done = await http().post(ASSUME.batch(P().fahd!)).set('cookie', c)
      .send({ [ASSUME.confirm]: true, [ASSUME.rows]: [{ ...rows[0], [ASSUME.fingerprint]: pr[0]![ASSUME.f.fingerprint] }] }).expect(200);
    expect((done.body[ASSUME.rows] as Record<string, string>[])[0]![ASSUME.status]).toBe(ASSUME.st.gov);
    const after = await counts();
    expect(after.gov_request).toBe(before.gov_request! + 1);
    expect(after.person).toBe(before.person); // nothing is written to the tree until it is approved
  });

  it('C2-11 regression: the new flow keeps the old guards (same name asked, wrong relation, unreachable target)', async () => {
    const c = await verified(ctx, 'fahd');
    const sameName = await preview(c, P().abdullah!, { relation: 'son', name: { given: 'فهد' }, options: { match: 'search' } });
    expect(['already_linked', 'ask_more_names', 'same_name']).toContain(code(sameName));
    const bad = await preview(c, P().fahd!, { relation: 'husband', name: { given: 'بدر' }, options: { match: 'search' } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('relation_invalid');
    const nobody = await preview(c, '00000000-0000-4000-8000-000000000000', sonBody());
    expect(nobody.status).toBe(404);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { createPerson, addRelation } from '../src/persons/persons';
import { tx } from '../src/db/db';
import { SessionsService } from '../src/identity/sessions.service';
import { SESSION_COOKIE } from '../src/identity/session';
import { rollbackPreview, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// WP1 acceptance tests (import decisions, server slice), written from the requirements (FAMILY-APPS-R1-TECH-PLAN §7 WP1,
// FAMILY-BUILDING-234 D07, D08, GAP-R6, FB-AC15), not from any implementation. Synthetic Arabic names only (D-057).
// Everything the requirements do not fix is in ASSUME, so the implementer can align names in ONE place.
const ASSUME = {
  /** Lists a plan has and the paging endpoint serves: GET /api/imports/:id/rows?list=&offset=&limit=&q=&anchorXref=&anchorPersonId=
   *  -> { total, offset, limit, rows: [{ xref, list, decision, name, father, grandfather, family, birthYear, deathYear, ... }] }.
   *  `people` is every person of the file; `issues` every issue. `deferred` is empty before a commit unless rows were deferred. */
  lists: ['newPeople', 'matchedPeople', 'unconnected', 'skipped', 'left', 'ask', 'deferred'] as const,
  planLists: ['newPeople', 'matchedPeople', 'unconnected', 'skipped', 'left', 'ask'] as const,
  rowsPath: (id: string) => `/api/imports/${id}/rows`,
  /** Plan response: true totals in plan.totals[list]; a list shorter than its total must say so with plan.paged[list] === true. */
  planTotals: 'totals', pagedFlag: 'paged',
  /** GET /imports/:id view: totals for its own lists in view.totals.{people,issues}; same paged flag rule in view.paged. */
  viewTotals: 'totals',
  /** Plan hash (D08): plan.planHash; commit body { planHash }. Missing -> 400 plan_hash_required; stale -> 409 plan_changed. */
  hashField: 'planHash', hashMissing: { status: 400, error: 'plan_hash_required' }, hashStale: { status: 409, error: 'plan_changed' },
  /** Decisions: POST /imports/:id/decisions { action, xrefs? | category? | (q + list)?, personId? (for same), anchorXref, anchorPersonId }
   *  -> 200 { id, action, count, dependents }. Undo: POST /imports/:id/decisions/:decisionId/undo. The active decisions are in view.decisions[{id, action, count}]. */
  actions: { add: 'add', skip: 'skip', leaveOut: 'leave_out', same: 'same', defer: 'defer' },
  decisionsPath: (id: string) => `/api/imports/${id}/decisions`,
  undoPath: (id: string, d: string) => `/api/imports/${id}/decisions/${d}/undo`,
  bulkPreviewPath: (id: string) => `/api/imports/${id}/bulk-preview`, // same body as decisions -> { count, dependents, ambiguous: [xref] }
  bulkMergeRefused: { status: 400, error: 'bulk_merge_refused' },
  undoTwice: { status: 409, error: 'decision_not_active' },
  /** Ambiguous row (more than one candidate) in a bulk action: LEFT UNTOUCHED, listed in preview.ambiguous and response.ambiguous. */
  ambiguousKey: 'ambiguous',
  /** Commit body carries only anchor and planHash: stored decisions are applied server-side. Result adds { created, linked, deferred }. */
  /** After commit: view.deferred = [{ xref, name, reason }] (kept after the raw file is purged). */
  /** Rollback response (the view) carries view.rollback = { removed, kept, keptPeople: [{ personId, reason }] } (counts of persons). */
  reasons: { member: 'member', fatherOfMember: 'father_of_member', fatherOfNamed: 'father_of_named', named: 'money_help_record' },
  /** Drafts: view.draftExpiresAt (ISO); DB column import_batch.draft_expires_at (timestamptz); purge hook POST /api/imports/purge-expired
   *  (any member session); expired draft: staging null, view.state 'expired', commit -> 409|410 { error: 'draft_expired' }. */
  expiryColumn: 'draft_expires_at', purgePath: '/api/imports/purge-expired', draftError: 'draft_expired', expiredState: 'expired',
};

const AR = 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي';
const letters = (n: number) => { let s = '', x = n + 1; while (x > 0) { s = AR[(x - 1) % 28]! + s; x = Math.floor((x - 1) / 28); } return s; };
const nm = (i: number, seed: number) => (i === 1 ? 'فهد' : 'ظظ' + letters(i + seed));
/** n men in a ternary father tree (father of i = floor((i+1)/3), root @I1@ = فهد), plus `sexless` people with no sex (skipped, one issue each). */
function bigFile(n: number, seed = 0, sexless = 0): string {
  const L = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
  for (let i = 1; i <= n; i++) L.push(`0 @I${i}@ INDI`, `1 NAME ${nm(i, seed)} /الاصطناعي/`, '1 SEX M');
  for (let k = 1; k <= sexless; k++) L.push(`0 @S${k}@ INDI`, `1 NAME ${'غغ' + letters(k + seed)} /الاصطناعي/`);
  let fam = 0;
  for (let p = 1; 3 * p - 1 <= n; p++) { L.push(`0 @F${++fam}@ FAM`, `1 HUSB @I${p}@`); for (const c of [3 * p - 1, 3 * p, 3 * p + 1]) if (c <= n) L.push(`1 CHIL @I${c}@`); }
  L.push('0 TRLR');
  return L.join('\n');
}
const fatherIdx = (i: number) => Math.floor((i + 1) / 3);
/** i and his fathers up the line, not including the anchor @I1@ (matched with an existing person, never created). */
const lineOf = (i: number) => { const o: number[] = []; for (let c = i; c > 1; c = fatherIdx(c)) o.push(c); return o; };

// Tree T: anchor فهد > سعود > (تركي, ماجد); فهد > ريان > بدر.
const treeT = ged([
  { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'سعود', sex: 'M', birt: '2015' }, { x: '@I3@', name: 'ريان', sex: 'M', birt: '2016' },
  { x: '@I4@', name: 'تركي', sex: 'M', birt: '2040' }, { x: '@I5@', name: 'ماجد', sex: 'M', birt: '2042' }, { x: '@I6@', name: 'بدر', sex: 'M', birt: '2044' },
], [{ x: '@F1@', h: '@I1@', c: ['@I2@', '@I3@'] }, { x: '@F2@', h: '@I2@', c: ['@I4@', '@I5@'] }, { x: '@F3@', h: '@I3@', c: ['@I6@'] }]);
// Fahd's branch (as in imports.test.ts): نورة (@I6@) is a candidate for the existing نورة; @I7@ has no sex.
const fahdFile = ged([
  { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'ريم', sur: 'النموذجي', sex: 'F', birt: '1992' },
  { x: '@I3@', name: 'سعود', sex: 'M', birt: '2015' }, { x: '@I4@', name: 'لمى', sex: 'F', birt: '2018' },
  { x: '@I5@', name: 'عبدالله', sex: 'M', birt: '1960' }, { x: '@I6@', name: 'نورة', sex: 'F', birt: '1993' }, { x: '@I7@', name: 'مجهول' },
], [{ x: '@F1@', h: '@I1@', w: '@I2@', c: ['@I3@', '@I4@'] }, { x: '@F2@', h: '@I5@', c: ['@I1@', '@I6@'] }]);

describe.skipIf(!testUrl)('WP1 import decisions (server)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q1 = async (sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows;
  const n1 = async (sql: string, args: unknown[] = []) => Number((await q1(sql, args))[0]!.n);
  const upload = (c: string, text: string, name = 'family.ged') => http().post(`/api/imports?name=${name}`).set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(text)));
  const anchor = () => ({ anchorXref: '@I1@', anchorPersonId: P().fahd });
  const plan = async (c: string, id: string, extra: object = {}) => (await http().post(`/api/imports/${id}/plan`).set('cookie', c).send({ ...anchor(), ...extra })).body as any;
  const view = async (c: string, id: string) => (await http().get(`/api/imports/${id}`).set('cookie', c)).body as any;
  const commit = (c: string, id: string, hash: unknown, extra: object = {}) => http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ ...anchor(), [ASSUME.hashField]: hash, ...extra });
  const okStatus = (s: number) => expect([200, 201]).toContain(s);
  /** Upload, plan, return the ids and the plan hash. */
  async function start(text: string, name?: string) {
    const c = await verified(ctx, 'fahd');
    const id = (await upload(c, text, name)).body.id as string;
    const p = await plan(c, id);
    return { c, id, p, hash: p[ASSUME.hashField] };
  }
  const rows = async (c: string, id: string, list: string, o: { offset?: number; limit?: number; q?: string } = {}) =>
    (await http().get(ASSUME.rowsPath(id)).set('cookie', c).query({ list, ...o, ...anchor() })).body as any;
  async function allRows(c: string, id: string, list: string, q?: string, limit = 500) {
    const out: any[] = []; let total = -1; const sizes: number[] = [];
    for (let off = 0, guard = 0; guard < 100; guard++) {
      const r = await rows(c, id, list, { offset: off, limit, q });
      expect(Array.isArray(r.rows), `rows endpoint for ${list} returns { rows }`).toBe(true);
      total = r.total; sizes.push(r.rows.length); out.push(...r.rows);
      if (!r.rows.length || out.length >= total) break;
      off += r.rows.length;
    }
    return { total, rows: out, sizes };
  }
  /** Every row of every list with its list and decision: the exact per-row state. */
  async function snapshot(c: string, id: string) {
    const s: Record<string, string> = {};
    for (const l of ASSUME.lists) for (const r of (await allRows(c, id, l)).rows) s[r.xref] = `${l}|${r.decision ?? ''}`;
    return s;
  }
  const decide = (c: string, id: string, action: string, target: object, extra: object = {}) =>
    http().post(ASSUME.decisionsPath(id)).set('cookie', c).send({ action, ...anchor(), ...target, ...extra });
  const bulkPreview = (c: string, id: string, action: string, target: object) => http().post(ASSUME.bulkPreviewPath(id)).set('cookie', c).send({ action, ...anchor(), ...target });
  const undo = (c: string, id: string, d: string) => http().post(ASSUME.undoPath(id, d)).set('cookie', c).send({});
  const pid = async (batch: string, xref: string) => (await q1('select person_id from person_record where import_batch_id = $1 and legacy_id = $2', [batch, xref]))[0]?.person_id as string;
  /** A second login of the same member: a new session row (re-login), not the cookie used before. */
  async function newSession(): Promise<string> {
    const acc = (await q1('select account_id from person where id = $1', [P().fahd]))[0]!.account_id as string;
    return `${SESSION_COOKIE}=${await ctx.app.get(SessionsService).create(acc, 'second device')}`;
  }
  const counts = async () => ({
    person: await n1('select count(*)::int as n from person'), rec: await n1('select count(*)::int as n from person_record'),
    rel: await n1('select count(*)::int as n from relation'), name: await n1('select count(*)::int as n from person_name'),
  });

  // ---------------------------------------------------------------- W1-01
  it('W1-01 no hidden caps: totals are true, paging returns every row once, no list is silently shorter than its total', async () => {
    const c = await verified(ctx, 'fahd');
    const up = await upload(c, bigFile(3200, 0, 600));
    expect(up.status).toBe(200);
    const id = up.body.id as string;
    const p = await plan(c, id);
    const T = p[ASSUME.planTotals];
    expect(T, 'plan.totals').toBeTruthy();
    expect(T).toMatchObject({ newPeople: 3199, matchedPeople: 1, skipped: 600, unconnected: 0 });
    expect(T.newPeople).toBeGreaterThan(3000);
    for (const l of ASSUME.planLists) {
      if (p[l].length < T[l]) expect(p[ASSUME.pagedFlag]?.[l], `${l} is shorter than its total without saying so`).toBe(true);
      expect(p[l].length).toBeLessThanOrEqual(T[l]);
    }
    const v = await view(c, id);
    expect(v[ASSUME.viewTotals]).toMatchObject({ people: 3800 });
    expect(v[ASSUME.viewTotals].issues).toBeGreaterThanOrEqual(600);
    for (const [l, tot] of [['people', v[ASSUME.viewTotals].people], ['issues', v[ASSUME.viewTotals].issues]] as const) {
      if (v[l].length < tot) expect(v[ASSUME.pagedFlag]?.[l], `view.${l} is shorter than its total without saying so`).toBe(true);
    }
    for (const l of [...ASSUME.planLists, 'people', 'issues']) {
      const got = await allRows(c, id, l);
      const expected = l === 'people' ? v[ASSUME.viewTotals].people : l === 'issues' ? v[ASSUME.viewTotals].issues : T[l];
      expect(got.total, `total of ${l}`).toBe(expected);
      expect(got.rows.length, `rows paged for ${l}`).toBe(expected);
      expect(new Set(got.rows.map(r => r.xref)).size, `no duplicate rows in ${l}`).toBe(expected);
    }
    expect((await allRows(c, id, 'newPeople', undefined, 250)).sizes.length).toBeGreaterThan(12); // explicit pages, smaller limit honoured
  });

  // ---------------------------------------------------------------- W1-02
  it('W1-02 the plan is re-validated at commit: a stale plan hash is refused (409 plan_changed) and writes nothing; a fresh plan commits', async () => {
    const { c, id, p, hash } = await start(fahdFile);
    expect(typeof hash).toBe('string');
    expect((await plan(c, id))[ASSUME.hashField]).toBe(hash); // deterministic while nothing changes
    const none = await http().post(`/api/imports/${id}/commit`).set('cookie', c).send(anchor());
    expect(none.status).toBe(ASSUME.hashMissing.status);
    expect(none.body.error).toBe(ASSUME.hashMissing.error);
    // the tree changes after the plan: a new child under the anchor
    const rec = (await q1('select id from person_record where person_id = $1 limit 1', [P().fahd]))[0]!.id;
    const kid = await createPerson(ctx.pool, { name: { given: 'عمر' }, gender: 'm', life: 'alive', createdBy: null });
    await tx(ctx.pool, async t => { await addRelation(t, 'PARENT_OF', rec, kid.recordId, 'confirmed', ctx.demo.inviterAccountId, null); });
    const before = await counts();
    const stale = await commit(c, id, hash);
    expect(stale.status).toBe(ASSUME.hashStale.status);
    expect(stale.body.error).toBe(ASSUME.hashStale.error);
    expect(await counts()).toEqual(before);
    expect((await view(c, id)).state).toBe('preview');
    const fresh = await plan(c, id);
    expect(fresh[ASSUME.hashField]).not.toBe(hash);
    const done = await commit(c, id, fresh[ASSUME.hashField]);
    expect(done.status).toBe(200);
    expect(done.body.state).toBe('committed');
    void p;
  });

  // ---------------------------------------------------------------- W1-03
  const perAction: [string, string[], object][] = [
    [ASSUME.actions.add, ['@I2@'], {}], [ASSUME.actions.skip, ['@I3@'], {}], [ASSUME.actions.leaveOut, ['@I4@'], {}],
    [ASSUME.actions.defer, ['@I6@'], {}], [ASSUME.actions.same, ['@I6@'], { personId: 'NORA' }],
  ];
  it.each(perAction)('W1-03 decision "%s" is stored server-side, survives a new session and is undone exactly', async (action, xrefs, extra) => {
    const { c, id } = await start(fahdFile);
    const before = await snapshot(c, id);
    const body: any = { ...extra }; if (body.personId === 'NORA') body.personId = P().noura;
    const r = await decide(c, id, action, { xrefs }, body);
    okStatus(r.status);
    expect(typeof r.body.id).toBe('string');
    const after = await snapshot(c, id);
    for (const x of xrefs) expect(after[x]!.split('|')[1]).toBe(action);
    const c2 = await newSession();
    expect(c2).not.toBe(c);
    const v2 = await view(c2, id);
    expect(v2.decisions.map((d: any) => [d.id, d.action])).toEqual([[r.body.id, action]]);
    expect(await snapshot(c2, id)).toEqual(after);
    okStatus((await undo(c2, id, r.body.id)).status);
    expect(await snapshot(c2, id)).toEqual(before);
    expect((await view(c2, id)).decisions).toEqual([]);
    expect((await undo(c2, id, r.body.id)).status).toBe(ASSUME.undoTwice.status);
  });

  it('W1-03 overlapping decisions and dependents: each undo restores every row to its previous state exactly', async () => {
    const { c, id } = await start(treeT);
    const s0 = await snapshot(c, id);
    const d1 = await decide(c, id, ASSUME.actions.defer, { xrefs: ['@I3@'] }); okStatus(d1.status);
    const s1 = await snapshot(c, id);
    const d2 = await decide(c, id, ASSUME.actions.skip, { xrefs: ['@I2@'] }); okStatus(d2.status); // تركي and ماجد lose their line to the family
    const s2 = await snapshot(c, id);
    for (const x of ['@I4@', '@I5@']) expect(s2[x]!.split('|')[0], `${x} is a dependent of the skipped سعود`).not.toBe('newPeople');
    // one bulk decision overlaps all of them: بدر (new), ريان (deferred), تركي (changed as a dependent)
    const d3 = await decide(c, id, ASSUME.actions.leaveOut, { xrefs: ['@I3@', '@I4@', '@I6@'] }); okStatus(d3.status);
    const s3 = await snapshot(c, id);
    expect(s3['@I6@']!.split('|')[1]).toBe(ASSUME.actions.leaveOut);
    expect(s3).not.toEqual(s2);
    okStatus((await undo(c, id, d3.body.id)).status);
    expect(await snapshot(c, id)).toEqual(s2);
    expect((await snapshot(c, id))['@I3@']!.split('|')[1]).toBe(ASSUME.actions.defer);   // back to deferred, not to new
    expect((await snapshot(c, id))['@I6@']!.split('|')[1]).toBe('');                      // back to undecided
    okStatus((await undo(c, id, d2.body.id)).status);
    expect(await snapshot(c, id)).toEqual(s1);
    okStatus((await undo(c, id, d1.body.id)).status);
    expect(await snapshot(c, id)).toEqual(s0);
  });

  // ---------------------------------------------------------------- W1-04
  it('W1-04 bulk by category, by search results and by explicit ids: the preview gives the exact count and dependents and applies nothing', async () => {
    const { c, id, p } = await start(treeT);
    const s0 = await snapshot(c, id);
    const byCat = await bulkPreview(c, id, ASSUME.actions.leaveOut, { category: 'newPeople' });
    okStatus(byCat.status);
    expect(byCat.body).toMatchObject({ count: p[ASSUME.planTotals].newPeople, dependents: 0 });
    const hits = await allRows(c, id, 'newPeople', 'سعود');
    expect(hits.total).toBe(1);
    const byQ = await bulkPreview(c, id, ASSUME.actions.skip, { list: 'newPeople', q: 'سعود' });
    expect(byQ.body).toMatchObject({ count: 1, dependents: 2 });
    const byIds = await bulkPreview(c, id, ASSUME.actions.skip, { xrefs: ['@I2@', '@I3@'] });
    expect(byIds.body).toMatchObject({ count: 2, dependents: 3 }); // تركي، ماجد، بدر
    expect(await snapshot(c, id)).toEqual(s0);
    expect((await view(c, id)).decisions).toEqual([]);
    const applied = await decide(c, id, ASSUME.actions.skip, { list: 'newPeople', q: 'سعود' });
    okStatus(applied.status);
    expect(applied.body).toMatchObject({ count: byQ.body.count, dependents: byQ.body.dependents });
    expect((await snapshot(c, id))['@I2@']!.split('|')[1]).toBe(ASSUME.actions.skip);
  });

  it('W1-04 a bulk "same" is refused (400 bulk_merge_refused) and records nothing', async () => {
    const { c, id } = await start(fahdFile);
    const s0 = await snapshot(c, id);
    for (const target of [{ xrefs: ['@I6@', '@I5@'] }, { category: 'ask' }, { list: 'ask', q: 'نورة' }]) {
      // Build each request only when it is awaited: two supertest requests built together race on one ephemeral server.
      for (const call of [() => decide(c, id, ASSUME.actions.same, target, { personId: P().noura }), () => bulkPreview(c, id, ASSUME.actions.same, target)]) {
        const r = await call();
        expect(r.status).toBe(ASSUME.bulkMergeRefused.status);
        expect(r.body.error).toBe(ASSUME.bulkMergeRefused.error);
      }
    }
    expect((await view(c, id)).decisions).toEqual([]);
    expect(await snapshot(c, id)).toEqual(s0);
  });

  it('W1-04 an ambiguous row (two candidates) is left untouched by a bulk action and reported', async () => {
    const { c, id } = await start(fahdFile);
    await ctx.pool.query(`insert into import_candidate (batch_id, xref, person_id) values ($1, '@I6@', $2), ($1, '@I6@', $3) on conflict do nothing`, [id, P().noura, P().abdullah]);
    const s0 = await snapshot(c, id);
    const target = { xrefs: ['@I2@', '@I6@'] };
    const pre = await bulkPreview(c, id, ASSUME.actions.leaveOut, target);
    okStatus(pre.status);
    expect(pre.body.count).toBe(1);
    expect(pre.body[ASSUME.ambiguousKey]).toEqual(['@I6@']);
    const r = await decide(c, id, ASSUME.actions.leaveOut, target);
    okStatus(r.status);
    expect(r.body[ASSUME.ambiguousKey]).toEqual(['@I6@']);
    const after = await snapshot(c, id);
    expect(after['@I6@']).toBe(s0['@I6@']);
    expect(after['@I2@']!.split('|')[1]).toBe(ASSUME.actions.leaveOut);
  });

  // ---------------------------------------------------------------- W1-05
  it('W1-05 rows carry names, father, grandfather, family and years; the xref is a separate, secondary field', async () => {
    const file = ged([
      { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'سعود', sur: 'المثالي', sex: 'M', birt: '1960', deat: '2020' },
      { x: '@I3@', name: 'تركي', sur: 'المثالي', sex: 'M', birt: '1985' },
    ], [{ x: '@F1@', h: '@I1@', c: ['@I2@'] }, { x: '@F2@', h: '@I2@', c: ['@I3@'] }]);
    const { c, id } = await start(file);
    const r = (await allRows(c, id, 'newPeople')).rows.find(x => x.xref === '@I3@');
    expect(r).toMatchObject({ name: 'تركي', father: 'سعود', grandfather: 'فهد', family: 'المثالي', birthYear: 1985 });
    const d = (await allRows(c, id, 'newPeople')).rows.find(x => x.xref === '@I2@');
    expect(d).toMatchObject({ name: 'سعود', father: 'فهد', deathYear: 2020, birthYear: 1960 });
    expect(r.xref).toBe('@I3@');
    expect(String(r.name)).not.toContain('@');
    expect(r.name).not.toBe(r.xref);
  });

  // ---------------------------------------------------------------- W1-06
  it('W1-06 the result counts a confirmed match as linked, never as new; new is created persons only', async () => {
    const { c, id, hash } = await start(fahdFile); // the anchor and his father عبدالله match the tree
    const before = await counts();
    const r = await commit(c, id, hash);
    expect(r.status).toBe(200);
    const recs = await n1('select count(*)::int as n from person_record where import_batch_id = $1', [id]);
    const linked = await n1(`select count(*)::int as n from identity_link l join person_record pr on pr.id = l.record_id where pr.import_batch_id = $1 and l.state in ('pending', 'applied')`, [id]);
    expect(linked).toBeGreaterThanOrEqual(2); // فهد and his father عبدالله
    const res = r.body.result;
    expect(res.linked).toBe(linked);
    expect(res.created).toBe(recs - linked);
    expect((await counts()).person - before.person).toBe(res.created);
    expect(res.created + res.linked).toBe(recs);
  });

  // ---------------------------------------------------------------- W1-07 / W1-08
  const keepDb = async (ids: string[]) => new Set((await q1('select id from person where id = any($1::uuid[])', [ids])).map(r => r.id as string));

  it('W1-07 protected rollback (a): nothing happened after the commit, so everything the file brought is removed', async () => {
    const { c, id, hash } = await start(fahdFile);
    const before = await counts();
    expect((await commit(c, id, hash)).status).toBe(200);
    expect((await counts()).person).toBeGreaterThan(before.person);
    const created = (await counts()).person - before.person; // persons the file brought (measured, whatever the commit leaves behind)
    const rb = await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(http, c, id)).fingerprint });
    expect(rb.status).toBe(200);
    expect(rb.body.state).toBe('rolled_back');
    expect(await counts()).toEqual(before);
    expect(rb.body.rollback).toMatchObject({ kept: 0, keptPeople: [] });
    expect(rb.body.rollback.removed).toBe(created);
  });

  /** Commit a ternary tree of n men under the anchor, then: a member joins at `member`, a money record names `named`, a bio is edited at `edited`. */
  async function scenarioB(n: number, seed: number, member: number, named: number, edited: number) {
    const c = await verified(ctx, 'fahd');
    const id = (await upload(c, bigFile(n, seed))).body.id as string;
    const p = await plan(c, id);
    const before = await counts();
    const cm = await commit(c, id, p[ASSUME.hashField]);
    expect(cm.status).toBe(200);
    const ids = new Map<number, string>();
    for (let i = 2; i <= n; i++) ids.set(i, (await pid(id, `@I${i}@`))!);
    const acc = (await q1('insert into account default values returning id'))[0]!.id as string;
    await ctx.pool.query('update person set account_id = $2 where id = $1', [ids.get(member), acc]);
    await ctx.pool.query(`insert into direct_help (requester_account_id, requester_person_id, biller, ref_ct, ref_iv, ref_tag, amount_sar, audience) values ($1, $2, 'مؤسسة اصطناعية', '\\x00', '\\x00', '\\x00', 100, 'close')`, [ctx.demo.inviterAccountId, ids.get(named)]);
    expect((await http().put(`/api/persons/${ids.get(edited)}/bio`).set('cookie', c).send({ body: 'سيرة', reason: 'أول سيرة' })).status).toBe(200);
    const personsBefore = (await counts()).person;
    const ask = await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ fingerprint: (await rollbackPreview(http, c, id)).fingerprint });
    expect(ask.status).toBe(409);
    expect(ask.body.error).toBe('confirm_needed');
    const rb = await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(http, c, id)).fingerprint });
    expect(rb.status).toBe(200);
    const keepIdx = new Set([...lineOf(member), ...lineOf(named), edited]);
    expect(await n1('select count(*)::int as n from knowledge_page where person_id = $1', [ids.get(edited)])).toBe(1);
    return { c, id, ids, before, rb, keepIdx, acc, member, named, n, personsBefore };
  }

  it('W1-08 protected rollback (b): the member, his fathers and the person a money record names stay, with their relations; the rest goes; the response says why', async () => {
    const s = await scenarioB(40, 0, 20, 30, 15);
    expect(s.rb.body.state).toBe('rolled_back');
    const alive = await keepDb([...s.ids.values()]);
    expect(alive).toEqual(new Set([...s.keepIdx].map(i => s.ids.get(i)!)));
    expect((await counts()).person).toBe(s.before.person + s.keepIdx.size);
    expect(await n1('select count(*)::int as n from direct_help')).toBe(1);
    expect((await q1('select account_id from person where id = $1', [s.ids.get(s.member)]))[0]!.account_id).toBe(s.acc);
    // the relations among the people who stayed are still there (each kept man has his father link)
    for (const i of s.keepIdx) {
      const f = fatherIdx(i); if (!s.keepIdx.has(f)) continue;
      expect(await n1(`select count(*)::int as n from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record where r.type = 'PARENT_OF' and fp.person_id = $1 and tp.person_id = $2`, [s.ids.get(f), s.ids.get(i)])).toBe(1);
    }
    const info = s.rb.body.rollback;
    expect(info).toMatchObject({ kept: s.keepIdx.size, removed: s.personsBefore - s.before.person - s.keepIdx.size });
    const why = new Map<string, string>(info.keptPeople.map((k: any) => [k.personId, k.reason]));
    expect([...why.keys()].sort()).toEqual([...alive].sort());
    expect(why.get(s.ids.get(20)!)).toBe(ASSUME.reasons.member);
    expect(why.get(s.ids.get(30)!)).toBe(ASSUME.reasons.named);
    expect(why.get(s.ids.get(7)!)).toBe(ASSUME.reasons.fatherOfMember);
    expect(why.get(s.ids.get(10)!)).toBe(ASSUME.reasons.fatherOfNamed);
  });

  it('W1-08 the top of each kept line stays attached to his father in the tree (the anchor\'s existing person)', async () => {
    const s = await scenarioB(40, 0, 20, 30, 15);
    for (const top of [2, 3]) { // children of @I1@, which is فهد in the tree
      expect(await n1(`select count(*)::int as n from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record where r.type = 'PARENT_OF' and fp.person_id = $1 and tp.person_id = $2`, [P().fahd, s.ids.get(top)])).toBe(1);
    }
  });

  // ---------------------------------------------------------------- W1-09
  it('W1-09 more than 1,200 people: rollback (a) restores the counts, rollback (b) keeps exactly the protected people', async () => {
    const c = await verified(ctx, 'fahd');
    const before = await counts();
    const a = (await upload(c, bigFile(1250, 0))).body.id as string;
    const ca = await commit(c, a, (await plan(c, a))[ASSUME.hashField]);
    expect(ca.status).toBe(200);
    expect((await counts()).person).toBeGreaterThanOrEqual(before.person + 1249);
    const ra = await http().post(`/api/imports/${a}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(http, c, a)).fingerprint });
    expect(ra.body.state).toBe('rolled_back');
    expect(await counts()).toEqual(before);
    // (b): a second file, a member deep in the tree, a money record, a later edit
    const s = await scenarioB(1250, 7000, 1000, 1100, 900);
    expect(s.rb.body.state).toBe('rolled_back');
    const alive = await keepDb([...s.ids.values()]);
    expect(alive).toEqual(new Set([...s.keepIdx].map(i => s.ids.get(i)!)));
    expect((await counts()).person).toBe(before.person + s.keepIdx.size);
    expect(s.rb.body.rollback).toMatchObject({ kept: s.keepIdx.size, removed: s.personsBefore - s.before.person - s.keepIdx.size });
  }, 180_000);

  // ---------------------------------------------------------------- W1-10 / W1-11
  it('W1-10 a draft expires 14 days after its last activity (visible in its view); activity extends it', async () => {
    const { c, id } = await start(fahdFile);
    const days = (iso: string) => (new Date(iso).getTime() - Date.now()) / 86_400_000;
    expect(days((await view(c, id)).draftExpiresAt)).toBeGreaterThan(13.9);
    expect(days((await view(c, id)).draftExpiresAt)).toBeLessThan(14.1);
    await ctx.pool.query(`update import_batch set ${ASSUME.expiryColumn} = now() + interval '1 day' where id = $1`, [id]);
    await plan(c, id);
    expect(days((await view(c, id)).draftExpiresAt)).toBeGreaterThan(13.9);
  });

  it('W1-10 an expired draft is purged (file and staging) and can no longer be committed; a fresh one is left alone', async () => {
    const { c, id, hash } = await start(fahdFile);
    expect((await http().post(ASSUME.purgePath).set('cookie', c).send({})).status).toBeLessThan(300);
    expect((await q1('select staging from import_batch where id = $1', [id]))[0]!.staging).not.toBeNull();
    await ctx.pool.query(`update import_batch set ${ASSUME.expiryColumn} = now() - interval '1 minute' where id = $1`, [id]);
    expect((await http().post(ASSUME.purgePath).set('cookie', c).send({})).status).toBeLessThan(300);
    expect((await q1('select staging from import_batch where id = $1', [id]))[0]!.staging).toBeNull();
    const before = await counts();
    const r = await commit(c, id, hash);
    expect([409, 410]).toContain(r.status);
    expect(r.body.error).toBe(ASSUME.draftError);
    expect(await counts()).toEqual(before);
    expect((await view(c, id)).state).toBe(ASSUME.expiredState);
  });

  /** Commit fahdFile with the ambiguous نورة (@I6@, two candidates) deferred. */
  async function committedWithDeferred() {
    const { c, id } = await start(fahdFile);
    await ctx.pool.query(`insert into import_candidate (batch_id, xref, person_id) values ($1, '@I6@', $2), ($1, '@I6@', $3) on conflict do nothing`, [id, P().noura, P().abdullah]);
    okStatus((await decide(c, id, ASSUME.actions.defer, { xrefs: ['@I6@'] })).status);
    const hash = (await plan(c, id))[ASSUME.hashField];
    const names = await n1(`select count(*)::int as n from person_name where given = 'نورة'`);
    const r = await commit(c, id, hash);
    expect(r.status).toBe(200);
    return { c, id, r, names };
  }

  it('W1-11 a deferred ambiguous row stays out of the commit and is listed as a deferred item of the import', async () => {
    const { c, id, r, names } = await committedWithDeferred();
    expect(await n1(`select count(*)::int as n from person_record where import_batch_id = $1 and legacy_id = '@I6@'`, [id])).toBe(0);
    expect(await n1(`select count(*)::int as n from person_name where given = 'نورة'`)).toBe(names);
    expect(r.body.result.deferred).toBe(1);
    const v = await view(c, id);
    expect(v.deferred.map((d: any) => [d.xref, d.name])).toEqual([['@I6@', 'نورة']]);
    expect(String(v.deferred[0].reason).length).toBeGreaterThan(0);
  });

  it('W1-10 deferred items of a committed import survive the raw-file purge; audit and rollback records are untouched', async () => {
    const { c, id } = await committedWithDeferred();
    const cs = (await q1('select change_set_id from import_batch where id = $1', [id]))[0]!.change_set_id as string;
    const audit = async () => ({ batch: (await q1('select state, change_set_id from import_batch where id = $1', [id]))[0], cs: (await q1('select state, kind from change_set where id = $1', [cs]))[0], rec: await n1('select count(*)::int as n from person_record where import_batch_id = $1', [id]) });
    const before = await audit();
    await ctx.pool.query(`update import_batch set purge_after = now() - interval '1 day', ${ASSUME.expiryColumn} = now() - interval '1 day' where id = $1`, [id]);
    expect((await http().post(ASSUME.purgePath).set('cookie', c).send({})).status).toBeLessThan(300);
    expect((await q1('select staging from import_batch where id = $1', [id]))[0]!.staging).toBeNull();
    expect(await audit()).toEqual(before);
    const v = await view(c, id);
    expect(v.state).toBe('committed');
    expect(v.deferred.map((d: any) => [d.xref, d.name])).toEqual([['@I6@', 'نورة']]);
    expect(String(v.deferred[0].reason).length).toBeGreaterThan(0);
    expect((await http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(http, c, id)).fingerprint })).body.state).toBe('rolled_back'); // still undoable
  });
});

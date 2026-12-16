/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { addRelation, createPerson } from '../src/persons/persons';
import { tx } from '../src/db/db';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Lead, owner ruling 2026-12-15 (D-273): a year leak is checked as a whole number in the payload with record ids
// removed first; a bare substring check failed by chance when a random UUID contained the year's digits.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const noYear = (payload: unknown, year: number) => expect(JSON.stringify(payload).replace(UUID, '<id>')).not.toMatch(new RegExp('(?<!\\d)' + year + '(?!\\d)'));

// WP1 import UI, server additions (GEDCOM-IMPORT.md §8): the plan's rows carry names and years, a «هو نفسه» question
// carries both sides (the tree side only as the tree would show it, D-046, D-101, D-154), and «أجّل» takes a bounded
// reason. The contract of services/api/test/import-decisions.test.ts is unchanged. Synthetic names only (D-057).

// فهد (anchor, son of عبدالله) > سعود (b. 2015) > تركي (1990–2040, synthetic years); فهد > نورة (b. 2010).
const file = ged([
  { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I5@', name: 'عبدالله', sex: 'M', birt: '1960' },
  { x: '@I3@', name: 'سعود', sur: 'الاصطناعي', sex: 'M', birt: '2015' }, { x: '@I4@', name: 'تركي', sur: 'الاصطناعي', sex: 'M', birt: '1990', deat: '2040' },
  { x: '@I6@', name: 'نورة', sex: 'F', birt: '2010' },
], [{ x: '@F1@', h: '@I5@', c: ['@I1@'] }, { x: '@F2@', h: '@I1@', c: ['@I3@', '@I6@'] }, { x: '@F3@', h: '@I3@', c: ['@I4@'] }]);

describe.skipIf(!testUrl)('WP1 import UI (server additions)', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q1 = async (sql: string, args: unknown[] = []) => (await ctx.pool.query(sql, args)).rows;
  const anchor = () => ({ anchorXref: '@I1@', anchorPersonId: P().fahd });
  async function start() {
    const c = await verified(ctx, 'fahd');
    const up = await http().post('/api/imports?name=family.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(file)));
    expect(up.status).toBe(200);
    return { c, id: up.body.id as string };
  }
  const plan = async (c: string, id: string) => (await http().post(`/api/imports/${id}/plan`).set('cookie', c).send(anchor())).body as any;
  const view = async (c: string, id: string) => (await http().get(`/api/imports/${id}`).set('cookie', c)).body as any;
  const decide = (c: string, id: string, body: object) => http().post(`/api/imports/${id}/decisions`).set('cookie', c).send({ ...anchor(), ...body });

  it('plan.newPeople rows carry name, father, grandfather, family and years, the same as the rows endpoint', async () => {
    const { c, id } = await start();
    const p = await plan(c, id);
    const turki = p.newPeople.find((x: any) => x.xref === '@I4@');
    expect(turki).toMatchObject({ name: 'تركي', father: 'سعود', grandfather: 'فهد', birthYear: 1990, deathYear: 2040 });
    expect(typeof turki.nasab).toBe('string');
    const saud = p.newPeople.find((x: any) => x.xref === '@I3@');
    expect(saud).toMatchObject({ name: 'سعود', father: 'فهد', grandfather: 'عبدالله', birthYear: 2015, deathYear: null });
    const rows = (await http().get(`/api/imports/${id}/rows`).set('cookie', c).query({ list: 'newPeople', ...anchor() })).body.rows as any[];
    for (const r of rows) {
      const inPlan = p.newPeople.find((x: any) => x.xref === r.xref);
      expect(inPlan).toMatchObject({ name: r.name, father: r.father, grandfather: r.grandfather, birthYear: r.birthYear, deathYear: r.deathYear, nasab: r.nasab });
    }
  });

  it('plan.ask carries the file side and the tree side; a woman hidden from him (D-101/D-154) gives no tree details', async () => {
    const { c, id } = await start();
    // نورة in the tree (his sister: a mahram, so seen), and a نورة he may not see: a daughter of his cousin خالد.
    await ctx.pool.query(`update person set birth_year = 1994, birth_calendar = 'greg' where id = $1`, [P().noura]);
    const hidden = await createPerson(ctx.pool, { name: { given: 'نورة' }, gender: 'f', life: 'alive', createdBy: null });
    await ctx.pool.query(`update person set birth_year = 1977, birth_calendar = 'greg', death_year = null where id = $1`, [hidden.personId]);
    const khalidRec = (await q1('select id from person_record where person_id = $1 limit 1', [P().khalid]))[0]!.id as string;
    await tx(ctx.pool, async t => { await addRelation(t, 'PARENT_OF', khalidRec, hidden.recordId, 'confirmed', ctx.demo.inviterAccountId, null); });
    await ctx.pool.query(`insert into import_candidate (batch_id, xref, person_id, agree) values ($1, '@I6@', $2, 1), ($1, '@I6@', $3, 1) on conflict do nothing`, [id, P().noura, hidden.personId]);
    const p = await plan(c, id);
    const seen = p.ask.find((x: any) => x.personId === P().noura);
    const veiled = p.ask.find((x: any) => x.personId === hidden.personId);
    expect(seen, 'his sister is offered').toBeTruthy();
    expect(veiled, 'the hidden candidate is still a question (existing behaviour)').toBeTruthy();
    expect(seen.file).toMatchObject({ name: 'نورة', father: 'فهد', grandfather: 'عبدالله', birthYear: 2010, deathYear: null });
    // Her name is visible to him (a mahram), but an unregistered person's profile (her years) is not (D-050; her
    // profile audience is the mahrams-and-women default, D-160): name and father, no years.
    expect(seen.tree).toEqual({ name: 'نورة', father: 'عبدالله', birthYear: null, deathYear: null });
    noYear(p, 1994);
    expect(veiled.file).toMatchObject({ name: 'نورة', birthYear: 2010 });
    expect(veiled.tree).toBeNull();
    // D-101/D-154: the hidden woman is «كريمة» in the candidate itself (name and lineage), as in the tree.
    expect(veiled.name).toBe('كريمة');
    expect(veiled.nasab.startsWith('كريمة بنت')).toBe(true);
    noYear(p, 1977);
    // The view's candidates and the rows endpoint follow the same rule.
    const v = await view(c, id);
    const vc = v.candidates.find((x: any) => x.personId === hidden.personId);
    expect(vc.tree).toBeNull();
    expect(vc.name).toBe('كريمة');
    expect(vc.nasab.startsWith('كريمة بنت')).toBe(true);
    noYear(v, 1977);
    const rows = (await http().get(`/api/imports/${id}/rows`).set('cookie', c).query({ list: 'ask', ...anchor() })).body.rows as any[];
    const rc = rows.find(r => r.xref === '@I6@').candidates.find((x: any) => x.personId === hidden.personId);
    expect(rc).toMatchObject({ name: 'كريمة' });
    expect(rc.nasab.startsWith('كريمة بنت')).toBe(true);
  });

  it('a registered member’s years follow his profile audience; a block looks exactly like a private profile (D-046)', async () => {
    const { c, id } = await start();
    // خالد is registered (the inviter); offered as a candidate for the file's عبدالله only to test the rule.
    await ctx.pool.query(`update person set birth_year = 1955, birth_calendar = 'greg' where id = $1`, [P().khalid]);
    await ctx.pool.query(`insert into import_candidate (batch_id, xref, person_id, agree) values ($1, '@I3@', $2, 1) on conflict do nothing`, [id, P().khalid]);
    const audience = (a: string) => ctx.pool.query(`insert into privacy_setting (person_id, profile_audience) values ($1, $2) on conflict (person_id) do update set profile_audience = $2`, [P().khalid, a]);
    const khalid = async () => (await plan(c, id)).ask.find((x: any) => x.personId === P().khalid);
    expect((await khalid()).tree).toEqual({ name: 'خالد', father: 'سعد', birthYear: 1955, deathYear: null }); // default: verified relatives
    await audience('self');
    const priv = await khalid();
    expect(priv.tree).toEqual({ name: 'خالد', father: 'سعد', birthYear: null, deathYear: null });
    await audience('verified');
    const fahdAcc = (await q1('select account_id from person where id = $1', [P().fahd]))[0]!.account_id as string;
    await ctx.pool.query('insert into block (blocker_account_id, blocked_account_id) values ($1, $2)', [ctx.demo.inviterAccountId, fahdAcc]);
    const blocked = await khalid();
    expect(blocked.tree).toEqual({ name: 'خالد', father: 'سعد', birthYear: null, deathYear: null });
    // Same shape and values as a private profile: the block is not revealed.
    expect(JSON.stringify(blocked)).toBe(JSON.stringify(priv));
    expect(JSON.stringify(await plan(c, id))).not.toContain('1955');
  });

  it('«أجّل» takes an optional reason, bounded to 200 characters, kept with the deferred item before and after the commit', async () => {
    const { c, id } = await start();
    const long = 'س'.repeat(201);
    const tooLong = await decide(c, id, { action: 'defer', xrefs: ['@I4@'], reason: long });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error).toBe('reason_too_long');
    const notText = await decide(c, id, { action: 'defer', xrefs: ['@I4@'], reason: 42 });
    expect(notText.status).toBe(400);
    expect(notText.body.error).toBe('reason_invalid');
    expect((await view(c, id)).decisions).toEqual([]);
    const max = await decide(c, id, { action: 'defer', xrefs: ['@I3@'], reason: 'ع'.repeat(200) });
    expect(max.status).toBe(200);
    expect((await http().post(`/api/imports/${id}/decisions/${max.body.id}/undo`).set('cookie', c).send({})).status).toBe(200);
    const d = await decide(c, id, { action: 'defer', xrefs: ['@I4@'], reason: '  أحتاج أسأل عمي  ' });
    expect(d.status).toBe(200);
    const v = await view(c, id);
    expect(v.decisions.map((x: any) => [x.action, x.reason])).toEqual([['defer', 'أحتاج أسأل عمي']]);
    expect(v.deferred).toEqual([expect.objectContaining({ xref: '@I4@', reason: 'أحتاج أسأل عمي' })]);
    // append-only: the reason cannot be changed afterwards (063's rule, extended by 064)
    await expect(ctx.pool.query('update import_decision set reason = $2 where id = $1', [d.body.id, 'غيره'])).rejects.toThrow(/append-only/);
    const hash = (await plan(c, id)).planHash;
    const done = await http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ ...anchor(), planHash: hash });
    expect(done.status).toBe(200);
    expect(done.body.result.deferred).toBe(1);
    expect(done.body.deferred).toEqual([expect.objectContaining({ xref: '@I4@', name: 'تركي', reason: 'أحتاج أسأل عمي', reasonCode: 'deferred_by_choice' })]);
    // the member's reason is what the import keeps with the item
    expect((await q1('select reason from import_deferred where batch_id = $1', [id]))[0]!.reason).toBe('أحتاج أسأل عمي');
  });

  it('control characters and bidi overrides are removed from the reason', async () => {
    const { c, id } = await start();
    const d = await decide(c, id, { action: 'defer', xrefs: ['@I4@'], reason: '\u202Eأحتاج\u0007 أسأل\n\u2066عمي\u2069\u202C' });
    expect(d.status).toBe(200);
    const reason = (await view(c, id)).decisions[0].reason as string;
    expect(reason).toBe('أحتاج أسأل عمي');
    expect(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(reason)).toBe(false);
    const only = await decide(c, id, { action: 'defer', xrefs: ['@I3@'], reason: '\u202E\u0000\u2069' });
    expect(only.status).toBe(200);
    expect((await view(c, id)).decisions.find((x: any) => x.id === only.body.id).reason).toBeNull();
  });

  it('a reason is ignored for other actions and a defer without one keeps the default text', async () => {
    const { c, id } = await start();
    const r = await decide(c, id, { action: 'leave_out', xrefs: ['@I3@'], reason: 'لا يلزم' });
    expect(r.status).toBe(200);
    expect((await view(c, id)).decisions[0].reason).toBeNull();
    const d = await decide(c, id, { action: 'defer', xrefs: ['@I6@'] });
    expect(d.status).toBe(200);
    const v = await view(c, id);
    expect(v.deferred.find((x: any) => x.xref === '@I6@').reason.length).toBeGreaterThan(0);
    expect(v.decisions.find((x: any) => x.id === d.body.id).reason).toBeNull();
  });
});

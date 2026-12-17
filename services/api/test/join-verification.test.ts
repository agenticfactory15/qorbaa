import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JoinService } from '../src/join/join.service';
import { TEMPLATES } from '../src/governance/policy';
import { SessionsService } from '../src/identity/sessions.service';
import { InvitesService } from '../src/invites/invites.service';
import { tx } from '../src/db/db';
import { refreshAll } from '../src/kinship/graph';
import { addRelation, changeSet, createPerson } from '../src/persons/persons';
import { addRelative, resetDb, startApp, testUrl, type Ctx } from './helpers';

/*
 * WP3 acceptance tests, written BEFORE the implementation (Acceptance-Test-First, D-273; independent author).
 * Sources: docs/product/FAMILY-BUILDING-234.md §3.1/§3.2 (GAP-R1, GAP-R2, GAP-R3), D-263, D-272 (= FB-AC08, F4-01),
 * FAMILY-APPS-R1-TECH-PLAN.md WP3 (F4-01..F4-07), FAMILY-APPS-CONTRACTS.md C4. Synthetic names only (D-057).
 *
 * ASSUME (the implementer must match these, or change this file and tell the author why):
 *
 *  Scope. «New lineage claim» = a person NOT in the tree who claims to be the son/daughter of a recorded man:
 *  POST /api/join/claim-child + POST /api/join/answer (the `asChild` path). Claims on an EXISTING record
 *  (/join/claim, /i/:token) keep verifying at once (§3.1 rows 1-4) and are not changed here.
 *
 *  State strings (verification_case.state and API `state`): 'pending_confirm' | 'verified' (= §3.2 «confirmed»,
 *  kept so nothing existing breaks) | 'disputed' | 'expired_unlinked'. Migration slot: 065 (063/064 belong to another
 *  branch). No migration is created here.
 *
 *  POST /api/join/answer, correct answer, claim-child → 200 { state: 'pending_confirm' } + Set-Cookie session. An
 *  account and a personal-scope person are created; NO lineage membership and NO PARENT_OF from the father yet.
 *  GET /api/join/status (existing, session) → { state, name, yes, required, asked, hasPerson, ... } plus new fields:
 *    wave: 1|2, waveExpiresAt: ISO (opened + 7 days per wave), label: 'علاقتك بالعائلة تحت التأكيد' while pending,
 *    inviteContext?: { via: 'family_link' | 'personal_invite', inviterRelation: string | null }.
 *    It never lists who was asked.
 *  GET /api/claims/pending (existing, askee session) → items { id, nasab, father, given, targetId, askedAt, asChild,
 *    gender } plus new optional { wave, expiresAt, inviteContext }. No other keys (see ALLOWED_ASK_KEYS).
 *  POST /api/claims/:id/vote { answer } (existing): 'yes' | 'dont_know' («لا أعرفه») | NEW 'info_incorrect»
 *    («المعلومات غير صحيحة»). Returns { state } = 'pending_confirm' | 'verified' | 'disputed' | 'expired_unlinked'.
 *    A non-asked account gets 403 { error: 'not_asked' } (existing code).
 *  Threshold = family policy at the time the case is opened (latest family_policy row of the target's lineage family;
 *    no row = flexible): flexible 1, balanced 2 (both «of up to 3 asked»); conservative = only a family moderator's
 *    'yes' counts and the asks go ONLY to the family's moderators (role_assignment family_moderator), `required` is 1;
 *    custom N = family_policy.rules.claim_lineage.required (integer 1..3, read from the stored rules JSON; the settings
 *    screen/PUT that writes it is the implementer's choice). REQUIRED_YES = 2 no longer governs new lineage claims
 *    (changes.service REQUIRED_YES for identity links is a different thing and stays).
 *  Eligible askees (≤3 per wave, closest kinship to the claimed father first, never asked twice across waves): active
 *    registered accounts of the claimed father's relatives; never the claimant; never anyone with a block either way
 *    with the claimant; and, when the claimant is a woman whose name audience (D-154 presence) is the default
 *    mahrams_women, only people allowed to see her name (women of the family and her mahrams; D-101).
 *  Time: no fake clock exists in the repo (tests age rows with SQL). Test hook ASSUMED on JoinService:
 *    sweepClaims(now: Date = new Date()): Promise<{ nextWave: number; expiredUnlinked: number }>
 *    Idempotent; the same code runs from MaintenanceService.run(). A wave lasts 7 days from its start; at its end
 *    unresolved cases move to wave 2 (next ≤3 eligible), and after wave 2 to 'expired_unlinked' (never a wave 3).
 *    'disputed' is never changed by the sweep. Nothing is revoked or deleted on expiry: account, session and personal
 *    scope stay.
 *  Atomic close: when the threshold is met in the vote transaction (row lock on the case), the case becomes 'verified',
 *    lineage membership + PARENT_OF are created once, and every other open ask for the case disappears from
 *    /claims/pending. A late vote returns { state: 'verified' } and changes nothing.
 *  Pending scope (D-272, F4-01): while 'pending_confirm' (also 'disputed' / 'expired_unlinked') POST /api/persons/:id/relatives
 *    and POST /api/persons/:id/invite are allowed only for the claimant's own spouse (husband/wife) and children
 *    (son/daughter); any other relation (father, mother, brother, sister, milk_mother) → 403 { error: 'pending_scope' }.
 *    No family page, share link or family service (403/404). On confirmation the personal-scope people and relations stay,
 *    same person ids, no duplicate, no automatic merge.
 *  GET /api/claims/disputes and GET /api/claims/unlinked (family moderator of the claimed father's family) → arrays of
 *    { id, nasab, state, ... }: the shown dispute / the «moderator assistance» queue. The app never resolves either.
 *  POST /api/join/match adds `tier`: 'exact' (given + father + grandfather, at least, match ONE record) | 'possible'
 *    (matches on given + father only, or several records) | 'none'. `match` keeps its current values. NOTE: this changes
 *    the body asserted with toEqual({ match: 'one' }) in test/join.test.ts and others; the implementer updates those.
 *  Invites (GAP-R3): GET /api/invites/:token gets checkWith: 'father' | 'husband' | 'child' (a confirmed stored relation;
 *    free text) and, when no safe question exists, fallback: 'relatives_confirm'. verify() then returns
 *    { verified: false, fallback: 'relatives_confirm' } without spending an attempt. POST /api/invites/:token/relatives-confirm
 *    → 200 { state: 'pending_confirm' } + session cookie; asks go to the inviter and eligible relatives (≤3), same
 *    state machine; the person gets account_id only on confirmation.
 *  D-276 (same-name family at join). POST /api/join/start for a family name whose family_key equals an existing family
 *    (any tribe) and WITHOUT body.differentFamily === true → 409 { error: 'same_name_family_exists', families: [...] },
 *    nothing created (no account, no group, no person). Each family entry has ONLY the keys ref (opaque id), name, tribe,
 *    trees, card; card = public lineage card, keys only about and stats (aggregate counts); no member names, ids or accounts.
 *    Joining one: POST /api/join/claim-child (and /join/match, /join/claim) accept familyRef (the entry's ref) instead of
 *    family and run that family's claim flow (state 'question'). With body.differentFamily === true the new family is
 *    created at once (200), no review queue. With no same-name family it is created directly, no flag needed. The older
 *    newFamily flag keeps its meaning (family_exists for the same name AND tribe). Existing tests that start a family
 *    named like an existing one without the flag (join-child 'her own small tree', and any other join/start of 'الاصطناعي'
 *    or another existing name) must add differentFamily: true.
 *  D-279 (the check never asks what the invite disclosed). The invite page discloses the inviter's given name. When the
 *    inviter is the person's father, GET /api/invites/:token has checkWith: 'grandfather' (else 'mother') and verify() is
 *    judged on that name; the father's name does NOT verify (and spends an attempt). When the inviter is not the father,
 *    checkWith: 'father' as before. Call sites the implementer must migrate (the helper is NOT changed here): helper
 *    verified() in test/helpers.ts (default father for salman 'خالد' → 'سعد', since demo.inviterAccountId is خالد, salman's
 *    father), and the explicit verified(ctx, 'salman', 'خالد') calls in about 23 files (photo, recovery, imports, far-cousin,
 *    feed, ihsan, print, changes-mine, games, changes-family, bio, gatherings, chat-booklet, governance, governance-state-175,
 *    family-history, fund-governance, tree-kin, messages, write-to, presence, facts, edit-restrictions) plus the 7
 *    fatherName: 'خالد' sends (grep it); also check verified(ctx, 'khalid', 'سعد') callers keep working.
 *  (D-276 replaces the earlier exclusion of the same-name family review: it is now covered by W3-22..W3-24.)
 */

const ALLOWED_ASK_KEYS = ['id', 'nasab', 'father', 'given', 'targetId', 'askedAt', 'asChild', 'gender', 'wave', 'expiresAt', 'inviteContext'];
interface Sweeper { sweepClaims(now?: Date): Promise<{ nextWave: number; expiredUnlinked: number }> } // ASSUMED hook (not implemented yet)
const DAY = 24 * 3600 * 1000;
const LABEL = 'علاقتك بالعائلة تحت التأكيد';

describe.skipIf(!testUrl)('WP3 join and lineage verification', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { process.env.APP_ORIGIN = 'https://qurba.test'; Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); delete process.env.APP_ORIGIN; });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const P = () => ctx.demo.persons;
  const q = (sql: string, p: unknown[] = []) => ctx.pool.query(sql, p);
  const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
  const sweep = (daysFromNow: number, extraMs = 0) => (ctx.app.get(JoinService) as unknown as Sweeper).sweepClaims(new Date(Date.now() + daysFromNow * DAY + extraMs));

  interface Member { key: string; accountId: string; cookie: string }
  const members: Record<string, Member> = {};
  const login = async (accountId: string) => `qurba_session=${await ctx.app.get(SessionsService).create(accountId, 'test')}`;
  const record = async (c: { query: typeof ctx.pool.query }, personId: string) => (await c.query('select id from person_record where person_id = $1 order by created_at limit 1', [personId])).rows[0].id as string;

  /** A registered person of the demo family «الاصطناعي» (إبراهيم → عبدالله → فهد). Siblings of فهد are the closest relatives. */
  async function register(key: string, personId: string): Promise<Member> {
    const accountId = (await q('select account_id from person where id = $1', [personId])).rows[0].account_id
      ?? (await q('insert into account default values returning id')).rows[0].id;
    await q('update person set account_id = $1 where id = $2', [accountId, personId]);
    return (members[key] = { key, accountId, cookie: await login(accountId) });
  }
  async function sibling(key: string, given: string): Promise<Member> {
    const group = (await q(`select group_id from membership where person_id = $1 and basis = 'lineage'`, [P().fahd])).rows[0].group_id as string;
    const personId = await tx(ctx.pool, async c => {
      const p = await createPerson(c, { name: { given, family: ctx.demo.family }, gender: 'm', life: 'alive', createdBy: null, groupId: group });
      const cs = await changeSet(c, null, 'test.sibling', {});
      await addRelation(c, 'PARENT_OF', await record(c, P().abdullah!), p.recordId, 'confirmed', null, cs);
      await refreshAll(c);
      return p.personId;
    });
    P()[key] = personId;
    return register(key, personId);
  }
  /** Five registered siblings of فهد (father of the claimant; he has no account), plus the registered cousin خالد. */
  async function family(): Promise<void> {
    await register('noura', P().noura!);
    for (const [k, g] of [['hamad', 'حمد'], ['nasser', 'ناصر'], ['sultan', 'سلطان'], ['bader', 'بدر']] as const) await sibling(k, g);
    await register('khalid', P().khalid!);
  }
  const SIBLINGS = ['noura', 'hamad', 'nasser', 'sultan', 'bader'];
  const all = () => Object.values(members);
  const pendingOf = async (m: Member) => (await http().get('/api/claims/pending').set('cookie', m.cookie).expect(200)).body as Record<string, unknown>[];
  const askedKeys = async () => { const out: string[] = []; for (const m of all()) if ((await pendingOf(m)).length) out.push(m.key); return out.sort(); };

  const nameOf = (given: string, gender: 'm' | 'f') => ({ family: 'الاصطناعي', name: { given, father: 'فهد', grandfather: 'عبدالله', ancestors: ['إبراهيم'] }, gender });
  const ANSWERS: Record<string, string> = { 'ما الاسم الأول لإحدى عمّاتك؟': 'نورة', 'ما الاسم الأول لأحد أعمامك؟': 'حمد' };
  /** Opens a new lineage claim as a son/daughter of فهد and answers the family question correctly. */
  async function claim(given = 'سالم', gender: 'm' | 'f' = 'm', cookie?: string, extra: Record<string, unknown> = {}) {
    const req = http().post('/api/join/claim-child'); if (cookie) req.set('cookie', cookie);
    const question = (await req.send({ ...nameOf(given, gender), ...extra })).body;
    expect(question).toMatchObject({ state: 'question' });
    const a = http().post('/api/join/answer'); if (cookie) a.set('cookie', cookie);
    const res = await a.send({ token: question.token, attempt: 0, answer: ANSWERS[question.prompt]! });
    return { res, cookie: cookie ?? (res.headers['set-cookie'] ? cookieOf(res) : '') };
  }
  const status = async (cookie: string) => (await http().get('/api/join/status').set('cookie', cookie).expect(200)).body;
  const caseId = async () => (await q(`select id from verification_case where method = 'child_of' order by opened_at desc limit 1`)).rows[0].id as string;
  const vote = (m: Member, id: string, answer: string) => http().post(`/api/claims/${id}/vote`).set('cookie', m.cookie).send({ answer });
  const setPolicy = (mode: 'flexible' | 'balanced' | 'conservative' | 'custom', claimRequired?: number) => q(
    `insert into family_policy (family_id, version, mode, rules)
     select m.group_id, coalesce((select max(version) from family_policy f where f.family_id = m.group_id), 0) + 1, $2, $3
       from membership m where m.person_id = $1 and m.basis = 'lineage'`,
    [P().fahd, mode, JSON.stringify({ ...TEMPLATES[mode === 'custom' ? 'flexible' : mode], ...(claimRequired ? { claim_lineage: { required: claimRequired } } : {}) })]);
  const lineageMembers = async (personId: string) => (await q(`select count(*)::int as n from membership where person_id = $1 and basis = 'lineage' and status = 'active'`, [personId])).rows[0].n as number;
  const fatherLinks = async () => (await q(
    `select count(*)::int as n from relation r join person_record f on f.id = r.from_record where f.person_id = $1 and r.type = 'PARENT_OF'`, [P().fahd])).rows[0].n as number;
  const me = async (cookie: string) => (await http().get('/api/tree/focus/me').set('cookie', cookie).expect(200)).body;

  // ---------------------------------------------------------------- pending state (D-272)
  it('W3-01 a new lineage claim answered correctly is pending, not verified: no membership, no link to the father, 7-day wave', async () => {
    await family();
    const before = await fatherLinks();
    const { res, cookie } = await claim();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: 'pending_confirm' });
    expect(cookie).toMatch(/^qurba_session=/);
    const s = await status(cookie);
    expect(s).toMatchObject({ state: 'pending_confirm', hasPerson: true, asked: true, yes: 0, required: 1, wave: 1, label: LABEL });
    expect(Math.abs(new Date(s.waveExpiresAt).getTime() - (Date.now() + 7 * DAY))).toBeLessThan(5 * 60 * 1000);
    const mine = (await me(cookie)).me as string;
    expect(await lineageMembers(mine)).toBe(0);
    expect(await fatherLinks()).toBe(before);
    expect((await q('select state from verification_case where id = $1', [await caseId()])).rows[0].state).toBe('pending_confirm');
  });

  it('W3-02 while pending: only the spouse and children may be added or invited; no family service is opened (D-272, F4-01)', async () => {
    await family();
    const { cookie } = await claim();
    const mine = (await me(cookie)).me as string;
    const add = (relation: string, given: string, to = mine) => addRelative(http(), cookie, `/api/persons/${to}/relatives`, { relation, name: { given }, alive: true });
    const wife = await add('wife', 'هيفاء');
    expect(wife.status).toBe(200);
    const son = await add('son', 'ماجد');
    expect(son.status).toBe(200);
    expect((await add('daughter', 'جود')).status).toBe(200);
    for (const [relation, given] of [['father', 'محمد'], ['mother', 'أمينة'], ['brother', 'وليد'], ['sister', 'سلمى']]) {
      const r = await add(relation!, given!);
      expect([r.status, r.body]).toEqual([403, { error: 'pending_scope' }]);
    }
    expect((await http().post(`/api/persons/${wife.body.personId}/invite`).set('cookie', cookie)).status).toBe(200);
    expect((await http().post(`/api/persons/${son.body.personId}/invite`).set('cookie', cookie)).status).toBe(200);
    const outside = await http().post(`/api/persons/${P().salman}/invite`).set('cookie', cookie);
    expect(outside.status).not.toBe(200);
    const group = (await q(`select group_id from membership where person_id = $1 and basis = 'lineage'`, [P().fahd])).rows[0].group_id;
    for (const path of [`/api/groups/${group}`, `/api/groups/${group}/stats`, '/api/family/share']) {
      expect([403, 404], path).toContain((await http().get(path).set('cookie', cookie)).status);
    }
    // The father's tree is not hers yet: nothing of فهد's family appears in her own tree view.
    const tree = await me(cookie);
    expect(JSON.stringify(tree)).not.toMatch(/عبدالله|إبراهيم|نورة/);
  });

  it('W3-03 on confirmation the personal-scope records and relations survive: same ids, no duplicates, no merge', async () => {
    await family();
    const { cookie } = await claim();
    const mine = (await me(cookie)).me as string;
    const wife = (await addRelative(http(), cookie, `/api/persons/${mine}/relatives`, { relation: 'wife', name: { given: 'هيفاء' }, alive: true }).expect(200)).body.personId as string;
    const son = (await addRelative(http(), cookie, `/api/persons/${mine}/relatives`, { relation: 'son', name: { given: 'ماجد' }, alive: true }).expect(200)).body.personId as string;
    const id = await caseId();
    expect((await vote(members.hamad!, id, 'yes')).body).toEqual({ state: 'verified' });
    expect((await status(cookie)).state).toBe('verified');
    const after = await me(cookie);
    expect(after.me).toBe(mine);
    expect(after.fatherId).toBe(P().fahd);
    expect(await lineageMembers(mine)).toBe(1);
    for (const [given, n] of [['هيفاء', 1], ['ماجد', 1], ['سالم', 1]] as const) {
      expect((await q('select count(*)::int as n from person_name where given = $1', [given])).rows[0].n, given).toBe(n);
    }
    const links = (await q(`select r.type, a.person_id as a, b.person_id as b from relation r join person_record a on a.id = r.from_record join person_record b on b.id = r.to_record
                             where a.person_id = any($1) and b.person_id = any($1)`, [[mine, wife, son]])).rows;
    expect(links.length).toBe(2);
    expect((await q('select count(*)::int as n from person where removed_at is not null')).rows[0].n).toBe(0);
  });

  // ---------------------------------------------------------------- waves (GAP-R2)
  it('W3-04 the first wave goes to exactly three eligible relatives, closest first, never the claimant', async () => {
    await family();
    const { cookie } = await claim();
    const asked = await askedKeys();
    expect(asked).toHaveLength(3);
    expect(asked.every(k => SIBLINGS.includes(k)), `asked ${asked}`).toBe(true); // siblings of the father before the cousin
    expect((await status(cookie)).hasPerson).toBe(true);
    expect((await http().get('/api/claims/pending').set('cookie', cookie).expect(200)).body).toEqual([]);
    expect((await q(`select count(*)::int as n from verification_ask where case_id = $1`, [await caseId()])).rows[0].n).toBe(3);
  });

  it('W3-05 a wave lasts 7 days; then the next three (never the same people) are asked, for another 7 days', async () => {
    await family();
    const { cookie } = await claim();
    const first = await askedKeys();
    expect(await sweep(6, 23 * 3600 * 1000)).toEqual({ nextWave: 0, expiredUnlinked: 0 });
    expect(await askedKeys()).toEqual(first);
    expect(await sweep(7, 3600 * 1000)).toEqual({ nextWave: 1, expiredUnlinked: 0 });
    const second = await askedKeys();
    expect(second).toHaveLength(3);
    expect(second.filter(k => first.includes(k))).toEqual([]);
    expect(second).toContain('khalid'); // the two siblings left, then the next closest
    const s = await status(cookie);
    expect(s).toMatchObject({ state: 'pending_confirm', wave: 2 });
    expect(Math.abs(new Date(s.waveExpiresAt).getTime() - (Date.now() + 14 * DAY))).toBeLessThan(2 * 3600 * 1000);
    expect(await sweep(7, 3600 * 1000)).toEqual({ nextWave: 0, expiredUnlinked: 0 }); // idempotent
  });

  it('W3-06 two waves without a decision end as expired_unlinked: no third wave, account and personal scope kept, moderator can help', async () => {
    await family();
    await q(`insert into role_assignment (account_id, role, scope_type, scope_id)
             select $1, 'family_moderator', 'group', m.group_id from membership m where m.person_id = $2 and m.basis = 'lineage'`, [members.khalid!.accountId, P().fahd]);
    const { cookie } = await claim();
    await sweep(7, 3600 * 1000);
    expect(await sweep(14, 2 * 3600 * 1000)).toEqual({ nextWave: 0, expiredUnlinked: 1 });
    expect(await askedKeys()).toEqual([]);
    const s = await status(cookie);
    expect(s).toMatchObject({ state: 'expired_unlinked', hasPerson: true });
    expect(await sweep(30)).toEqual({ nextWave: 0, expiredUnlinked: 0 });
    expect(await askedKeys()).toEqual([]);
    const mine = (await me(cookie)).me as string;
    expect(await lineageMembers(mine)).toBe(0);
    expect((await addRelative(http(), cookie, `/api/persons/${mine}/relatives`, { relation: 'wife', name: { given: 'هيفاء' }, alive: true })).status).toBe(200);
    const queue = (await http().get('/api/claims/unlinked').set('cookie', members.khalid!.cookie).expect(200)).body;
    expect(queue).toEqual([expect.objectContaining({ id: await caseId(), state: 'expired_unlinked' })]);
    expect((await http().get('/api/claims/unlinked').set('cookie', members.hamad!.cookie)).status).toBe(403);
  });

  it('W3-07 meeting the threshold closes the case at once and atomically; the other asks disappear; a late answer changes nothing', async () => {
    await family();
    const { cookie } = await claim();
    const id = await caseId();
    const asked = (await askedKeys()).map(k => members[k]!);
    const [a, b, c] = asked as [Member, Member, Member];
    // Two «yes» at the same instant: one links, nothing is created twice.
    const results = await Promise.all([vote(a, id, 'yes'), vote(b, id, 'yes')]);
    expect(results.map(r => r.status)).toEqual([200, 200]);
    expect(results.every(r => r.body.state === 'verified')).toBe(true);
    const mineId = (await me(cookie)).me as string;
    expect((await q(`select count(*)::int as n from relation r join person_record f on f.id = r.from_record join person_record t on t.id = r.to_record
                      where f.person_id = $1 and t.person_id = $2 and r.type = 'PARENT_OF'`, [P().fahd, mineId])).rows[0].n).toBe(1);
    expect((await q(`select count(*)::int as n from person_name where given = 'سالم'`)).rows[0].n).toBe(1);
    expect(await pendingOf(c)).toEqual([]);
    const late = await vote(c, id, 'info_incorrect');
    expect(late.body).toEqual({ state: 'verified' });
    expect(await lineageMembers((await me(cookie)).me)).toBe(1);
    expect((await status(cookie)).yes).toBe(1);
  });

  // ---------------------------------------------------------------- thresholds (GAP-R1)
  it('W3-08 flexible (also the default with no saved policy): one «نعم» of the three asked is enough', async () => {
    await family();
    const { cookie } = await claim();
    expect(await status(cookie)).toMatchObject({ required: 1 });
    const id = await caseId();
    expect((await vote(members[(await askedKeys())[0]!]!, id, 'yes')).body).toEqual({ state: 'verified' });
    expect((await status(cookie)).state).toBe('verified');
  });

  it('W3-09 balanced: one «نعم» keeps it pending, the second verifies (2 of 3)', async () => {
    await family();
    await setPolicy('balanced');
    const { cookie } = await claim();
    expect(await status(cookie)).toMatchObject({ required: 2, state: 'pending_confirm' });
    const id = await caseId();
    const [a, b] = (await askedKeys()).map(k => members[k]!) as [Member, Member];
    expect((await vote(a, id, 'yes')).body).toEqual({ state: 'pending_confirm' });
    expect(await status(cookie)).toMatchObject({ yes: 1, state: 'pending_confirm' });
    expect((await vote(b, id, 'yes')).body).toEqual({ state: 'verified' });
  });

  it('W3-10 conservative: only the family moderator is asked and only his «نعم» links; relatives cannot', async () => {
    await family();
    await setPolicy('conservative');
    await q(`insert into role_assignment (account_id, role, scope_type, scope_id)
             select $1, 'family_moderator', 'group', m.group_id from membership m where m.person_id = $2 and m.basis = 'lineage'`, [members.khalid!.accountId, P().fahd]);
    const { cookie } = await claim();
    expect(await status(cookie)).toMatchObject({ required: 1, state: 'pending_confirm' });
    expect(await askedKeys()).toEqual(['khalid']);
    const id = await caseId();
    for (const k of ['hamad', 'noura']) expect([(await vote(members[k]!, id, 'yes')).status, (await vote(members[k]!, id, 'yes')).body]).toEqual([403, { error: 'not_asked' }]);
    expect((await status(cookie)).state).toBe('pending_confirm');
    expect((await vote(members.khalid!, id, 'yes')).body).toEqual({ state: 'verified' });
  });

  it('W3-11 custom: the family’s own number (here 3) replaces the fixed two', async () => {
    await family();
    await setPolicy('custom', 3);
    const { cookie } = await claim();
    expect(await status(cookie)).toMatchObject({ required: 3 });
    const id = await caseId();
    const [a, b, c] = (await askedKeys()).map(k => members[k]!) as [Member, Member, Member];
    expect((await vote(a, id, 'yes')).body.state).toBe('pending_confirm');
    expect((await vote(b, id, 'yes')).body.state).toBe('pending_confirm');
    expect((await status(cookie)).state).toBe('pending_confirm');
    expect((await vote(c, id, 'yes')).body.state).toBe('verified');
  });

  // ---------------------------------------------------------------- answers (GAP-R2)
  it('W3-12 «لا أعرفه» is neither a yes nor a no and never blocks: others can still verify, and the wave still advances', async () => {
    await family();
    await setPolicy('balanced');
    const { cookie } = await claim();
    const id = await caseId();
    const [a, b, c] = (await askedKeys()).map(k => members[k]!) as [Member, Member, Member];
    expect((await vote(a, id, 'dont_know')).body.state).toBe('pending_confirm');
    expect((await vote(b, id, 'dont_know')).body.state).toBe('pending_confirm');
    expect(await status(cookie)).toMatchObject({ state: 'pending_confirm', yes: 0 });
    expect((await vote(c, id, 'yes')).body.state).toBe('pending_confirm'); // 1 of 2: not enough, and not blocked
    await sweep(7, 3600 * 1000); // nobody said «no»: wave 2 opens
    expect(await status(cookie)).toMatchObject({ state: 'pending_confirm', wave: 2, yes: 1 });
    const next = members[(await askedKeys())[0]!]!;
    expect((await vote(next, id, 'yes')).body).toEqual({ state: 'verified' }); // the yes of wave 1 still counts
  });

  it('W3-13 «المعلومات غير صحيحة» before confirmation: disputed, linking halts, the app does not resolve it, the account stays', async () => {
    await family();
    const { cookie } = await claim();
    const id = await caseId();
    const [a, b] = (await askedKeys()).map(k => members[k]!) as [Member, Member];
    expect((await vote(a, id, 'info_incorrect')).body).toEqual({ state: 'disputed' });
    expect(await status(cookie)).toMatchObject({ state: 'disputed', hasPerson: true });
    expect((await vote(b, id, 'yes')).body).toEqual({ state: 'disputed' });
    await sweep(30);
    const s = await status(cookie);
    expect(s.state).toBe('disputed'); // not expired, not confirmed, not rejected by the app
    expect(await lineageMembers((await me(cookie)).me)).toBe(0);
    expect(await fatherLinks()).toBe(0);
    await q(`insert into role_assignment (account_id, role, scope_type, scope_id)
             select $1, 'family_moderator', 'group', m.group_id from membership m where m.person_id = $2 and m.basis = 'lineage'`, [members.khalid!.accountId, P().fahd]);
    const shown = (await http().get('/api/claims/disputes').set('cookie', members.khalid!.cookie).expect(200)).body;
    expect(shown).toEqual([expect.objectContaining({ id, state: 'disputed' })]);
    expect((await http().get('/api/join/status').set('cookie', cookie)).status).toBe(200); // session still works
  });

  // ---------------------------------------------------------------- match tiers and the name check
  it('W3-14 the search says exact or possible; a possible match is never attached without the family question', async () => {
    const match = (name: Record<string, unknown>) => http().post('/api/join/match').send({ family: 'الاصطناعي', name }).expect(200);
    expect((await match({ given: 'سلمان', father: 'خالد', grandfather: 'سعد' })).body).toEqual({ match: 'one', tier: 'exact' });
    expect((await match({ given: 'سلمان', father: 'خالد' })).body).toEqual({ match: 'one', tier: 'possible' });
    expect((await match({ given: 'غير', father: 'موجود', grandfather: 'أبدا' })).body).toMatchObject({ match: 'none', tier: 'none' });
    // A second سلمان بن خالد: the same names now fit two records.
    await tx(ctx.pool, async c => {
      const p = await createPerson(c, { name: { given: 'سلمان', family: 'الاصطناعي' }, gender: 'm', life: 'alive', createdBy: null, groupId: (await c.query(`select group_id from membership where person_id = $1`, [P().salman])).rows[0].group_id });
      await addRelation(c, 'PARENT_OF', await record(c, P().khalid!), p.recordId, 'confirmed', null, await changeSet(c, null, 'test.twin', {}));
      await refreshAll(c);
    });
    expect((await match({ given: 'سلمان', father: 'خالد', grandfather: 'سعد' })).body).toMatchObject({ match: 'many', tier: 'possible' });
    const claim = await http().post('/api/join/claim').send({ family: 'الاصطناعي', name: { given: 'سلمان', father: 'خالد' } });
    expect(claim.headers['set-cookie']).toBeUndefined(); // no account, no attachment, from a name alone
  });

  it('W3-15 the personal-invite check no longer dead-ends when no father or husband is recorded: a recorded child answers it (GAP-R3)', async () => {
    const hoda = await tx(ctx.pool, async c => {
      const group = (await c.query(`select group_id from membership where person_id = $1`, [P().salman])).rows[0].group_id;
      const p = await createPerson(c, { name: { given: 'هدى', family: 'الاصطناعي' }, gender: 'f', life: 'alive', createdBy: null, groupId: group });
      await addRelation(c, 'PARENT_OF', p.recordId, await record(c, P().salman!), 'confirmed', null, await changeSet(c, null, 'test.mother', {}));
      await refreshAll(c);
      return p.personId;
    });
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, hoda, 'هدى');
    expect((await http().get(`/api/invites/${token}`).expect(200)).body).toMatchObject({ checkWith: 'child', attemptsLeft: 10 });
    const wrong = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'رجل' });
    expect(wrong.body).toMatchObject({ verified: false, attemptsLeft: 9 });
    const ok = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'سلمان' });
    expect(ok.body).toMatchObject({ verified: true });
    expect((await q('select account_id from person where id = $1', [hoda])).rows[0].account_id).not.toBeNull();
  });

  // ---------------------------------------------------------------- fallback to relatives' confirmation (F4-04)
  it('W3-16 with no safe question the invite falls back to relatives’ confirmation: no attempt is spent, the person is linked only after it', async () => {
    const group = (await q(`select group_id from membership where person_id = $1`, [P().salman])).rows[0].group_id;
    const lone = await tx(ctx.pool, async c => (await createPerson(c, { name: { given: 'منال', family: 'الاصطناعي' }, gender: 'f', life: 'alive', createdBy: null, groupId: group })).personId);
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, lone, 'منال');
    expect((await http().get(`/api/invites/${token}`).expect(200)).body).toMatchObject({ fallback: 'relatives_confirm', attemptsLeft: 10 });
    const v = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'أي اسم' });
    expect(v.body).toMatchObject({ verified: false, fallback: 'relatives_confirm', attemptsLeft: 10 });
    const r = await http().post(`/api/invites/${token}/relatives-confirm`).expect(200);
    expect(r.body).toEqual({ state: 'pending_confirm' });
    const cookie = cookieOf(r);
    expect((await q('select account_id from person where id = $1', [lone])).rows[0].account_id).toBeNull();
    const inviter: Member = { key: 'inviter', accountId: ctx.demo.inviterAccountId, cookie: await login(ctx.demo.inviterAccountId) };
    const asks = await pendingOf(inviter);
    expect(asks).toHaveLength(1);
    expect((await vote(inviter, asks[0]!.id as string, 'yes')).body).toEqual({ state: 'verified' });
    expect((await q('select account_id from person where id = $1', [lone])).rows[0].account_id).not.toBeNull();
    expect((await status(cookie)).state).toBe('verified');
  });

  // U-7 (owner 2026-12-11): empty confirmation waves advance immediately to moderator queue without waiting 7/14 empty days.
  it('W3-17 no relative reachable at all: empty waves advance immediately and refer to expired_unlinked for the moderator while keeping the account', async () => {
    await q('update person set account_id = null where id = $1', [P().khalid]); // the only registered relative
    const { res, cookie } = await claim();
    expect(res.body).toEqual({ state: 'pending_confirm' });
    expect(await status(cookie)).toMatchObject({ state: 'expired_unlinked', asked: false, hasPerson: true });
    expect(await sweep(1, 0)).toEqual({ nextWave: 0, expiredUnlinked: 0 });
  });

  // ---------------------------------------------------------------- invite context (F4-05)
  it('W3-18 a claim opened through a family link keeps the link’s context: pre-filled claim, and the asks and status carry it without naming the inviter', async () => {
    await family();
    await http().post('/api/family/share').set('cookie', members.noura!.cookie).send({ slug: 'FamilyNoura' }).expect(200);
    const token = 'family:FamilyNoura';
    expect((await http().get(`/api/join/link/${token}`).expect(200)).body).toMatchObject({ family: 'الاصطناعي' });
    // Pre-filled: no family name is typed; the link supplies it.
    const { family: _f, ...bodyNoFamily } = nameOf('سالم', 'm');
    const question = (await http().post('/api/join/claim-child').send({ token, ...bodyNoFamily })).body;
    expect(question).toMatchObject({ state: 'question' });
    const res = await http().post('/api/join/answer').send({ token: question.token, attempt: 0, answer: ANSWERS[question.prompt]! });
    expect(res.body).toEqual({ state: 'pending_confirm' });
    const ctxOf = (x: { inviteContext?: unknown }) => x.inviteContext;
    expect(ctxOf(await status(cookieOf(res)))).toEqual({ via: 'family_link', inviterRelation: expect.any(String) });
    const asked = (await askedKeys()).map(k => members[k]!);
    expect(asked.length).toBeGreaterThan(0);
    for (const m of asked) for (const item of await pendingOf(m)) {
      expect(item.inviteContext).toEqual({ via: 'family_link', inviterRelation: expect.any(String) });
      expect(JSON.stringify(item)).not.toContain('نورة'); // the relation is carried, not the (possibly hidden) woman's name
    }
  });

  // ---------------------------------------------------------------- privacy (D-046, D-101, D-154, FR-076)
  it('W3-19 asks show only the claimed name and the claim: no other askee, no hidden woman’s name, no extra fields; the claimant never learns who was asked', async () => {
    await family(); // noura keeps the default: her name is for women and her mahrams only (D-154)
    const { cookie } = await claim();
    const names = ['نورة', 'حمد', 'ناصر', 'سلطان', 'بدر', 'خالد'];
    const claimantView = JSON.stringify([await status(cookie), (await http().get('/api/claims/pending').set('cookie', cookie).expect(200)).body]);
    for (const n of names) expect(claimantView, `claimant sees ${n}`).not.toContain(n);
    for (const m of all()) expect(claimantView).not.toContain(m.accountId);
    for (const m of all()) for (const item of await pendingOf(m)) {
      expect(Object.keys(item).every(k => ALLOWED_ASK_KEYS.includes(k)), `keys ${Object.keys(item)}`).toBe(true);
      for (const n of names) expect(JSON.stringify(item), `${m.key} sees ${n}`).not.toContain(n);
    }
    // The cousin (not a mahram of noura) is not told about her either, in the second wave.
    await sweep(7, 3600 * 1000);
    for (const item of await pendingOf(members.khalid!)) expect(JSON.stringify(item)).not.toContain('نورة');
  });

  it('W3-20 a woman claimant with the default name audience is asked only people who may see her name; the non-mahram cousin never is', async () => {
    await family();
    const { cookie } = await claim('ريم', 'f');
    expect((await askedKeys()).every(k => SIBLINGS.includes(k))).toBe(true);
    await sweep(7, 3600 * 1000);
    const second = await askedKeys();
    expect(second).toHaveLength(2); // the two siblings left; khalid (not her mahram) is not asked, nobody else is eligible
    expect(second).not.toContain('khalid');
    expect(await pendingOf(members.khalid!)).toEqual([]);
    expect((await status(cookie)).state).toBe('pending_confirm');
  });

  it('W3-21 an askee who blocked the claimant, or whom she blocked, is never asked', async () => {
    await family();
    const s = await http().post('/api/join/start').send({ family: 'الاصطناعي', noTribe: true, differentFamily: true, gender: 'f', name: { given: 'ريم', father: 'فهد', grandfather: 'عبدالله' } });
    const her = cookieOf(s);
    const herPerson = (await me(her)).me as string;
    // Written directly: before the claim she is not connected to them, so the blocks API cannot reach either side.
    const herAccount = (await q('select account_id from person where id = $1', [herPerson])).rows[0].account_id;
    await q('insert into block (blocker_account_id, blocked_account_id) values ($1, $2), ($3, $4)', [members.hamad!.accountId, herAccount, herAccount, members.nasser!.accountId]);
    const question = (await http().post('/api/join/claim-child').set('cookie', her).send(nameOf('ريم', 'f'))).body;
    const done = await http().post('/api/join/answer').set('cookie', her).send({ token: question.token, attempt: 0, answer: ANSWERS[question.prompt]! });
    expect(done.body).toEqual({ state: 'pending_confirm' });
    expect(await askedKeys()).toEqual(['bader', 'noura', 'sultan']);
    await sweep(7, 3600 * 1000);
    const later = await askedKeys();
    expect(later).not.toContain('hamad');
    expect(later).not.toContain('nasser');
    // U-7: when blocks leave 0 eligible relatives in wave 2, no empty 7-day wait occurs — case refers to expired_unlinked.
    expect(await status(her)).toMatchObject({ state: 'expired_unlinked' });
    // A blocker cannot answer a case he was never asked.
    expect((await vote(members.hamad!, await caseId(), 'yes')).body).toEqual({ error: 'not_asked' });
  });

  // ---------------------------------------------------------------- D-276: same-name family at join
  const newFamilyBody = (family: string, extra: Record<string, unknown> = {}) => ({ family, noTribe: true, gender: 'm', name: { given: 'زيد', father: 'بكر', grandfather: 'سعيد' }, ...extra });
  const familyCount = async (name: string) => (await q(`select count(*)::int as n from kin_group where kind = 'family' and name = $1`, [name])).rows[0].n as number;
  const PUBLIC_FAMILY_KEYS = ['ref', 'name', 'tribe', 'trees', 'card'];

  it('W3-22 starting a family named like an existing one shows the existing families first, public data only, and creates nothing', async () => {
    await family();
    const accounts = (await q('select count(*)::int as n from account')).rows[0].n;
    const r = await http().post('/api/join/start').send(newFamilyBody('الاصطناعي'));
    expect([r.status, r.body.error]).toEqual([409, 'same_name_family_exists']);
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(r.body.families).toHaveLength(1);
    const f = r.body.families[0];
    expect(Object.keys(f).every((k: string) => PUBLIC_FAMILY_KEYS.includes(k)), `keys ${Object.keys(f)}`).toBe(true);
    expect(f).toMatchObject({ name: 'الاصطناعي', ref: expect.any(String) });
    expect(Object.keys(f.card).every((k: string) => ['about', 'stats'].includes(k))).toBe(true);
    const text = JSON.stringify(r.body);
    for (const n of ['فهد', 'نورة', 'حمد', 'ناصر', 'سلطان', 'بدر', 'خالد', 'سلمان', 'سعد', 'عبدالله', 'إبراهيم']) expect(text, n).not.toContain(n);
    for (const m of all()) expect(text).not.toContain(m.accountId);
    expect((await q('select count(*)::int as n from account')).rows[0].n).toBe(accounts);
    expect(await familyCount('الاصطناعي')).toBe(1);
  });

  it('W3-23 joining one of the listed families runs that family’s claim flow', async () => {
    await family();
    const ref = (await http().post('/api/join/start').send(newFamilyBody('الاصطناعي'))).body.families?.[0]?.ref as string;
    expect(ref).toEqual(expect.any(String));
    const { family: _f, ...rest } = nameOf('سالم', 'm');
    const question = await http().post('/api/join/claim-child').send({ familyRef: ref, ...rest });
    expect(question.body).toMatchObject({ state: 'question' });
    const done = await http().post('/api/join/answer').send({ token: question.body.token, attempt: 0, answer: ANSWERS[question.body.prompt]! });
    expect(done.body).toEqual({ state: 'pending_confirm' }); // that family's verification applies
    expect(await familyCount('الاصطناعي')).toBe(1);
    expect((await http().post('/api/join/match').send({ familyRef: ref, name: { given: 'سلمان', father: 'خالد', grandfather: 'سعد' } })).body).toMatchObject({ match: 'one', tier: 'exact' });
  });

  it('W3-24 confirming «a different family» creates it at once; with no same-name family it is created directly', async () => {
    await family();
    const refused = await http().post('/api/join/start').send(newFamilyBody('الاصطناعي'));
    expect([refused.status, refused.body.error]).toEqual([409, 'same_name_family_exists']); // not created without the confirmation
    expect(await familyCount('الاصطناعي')).toBe(1);
    const different = await http().post('/api/join/start').send(newFamilyBody('الاصطناعي', { differentFamily: true }));
    expect(different.status).toBe(200);
    expect(different.headers['set-cookie']).toBeDefined();
    expect(await familyCount('الاصطناعي')).toBe(2);
    expect((await q(`select count(*)::int as n from verification_case where state in ('pending_confirm', 'open')`)).rows[0].n).toBe(0); // no review step
    const fresh = await http().post('/api/join/start').send(newFamilyBody('الفريدة'));
    expect(fresh.status).toBe(200);
    expect(await familyCount('الفريدة')).toBe(1);
  });

  // ---------------------------------------------------------------- D-279: the check never asks what the invite disclosed
  it('W3-25 an invite from the father does not ask for the father’s name: it asks about the grandfather, and the father’s name does not verify', async () => {
    const token = await ctx.app.get(InvitesService).createPersonal(ctx.demo.inviterAccountId, P().salman!, 'سلمان'); // inviter خالد is his father
    const view = (await http().get(`/api/invites/${token}`).expect(200)).body;
    expect(view).toMatchObject({ inviterName: 'خالد', checkWith: 'grandfather', attemptsLeft: 10 });
    const disclosed = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'خالد' });
    expect(disclosed.body).toMatchObject({ verified: false, attemptsLeft: 9 });
    expect(disclosed.headers['set-cookie']).toBeUndefined();
    const ok = await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'سعد' });
    expect(ok.body).toMatchObject({ verified: true });
    expect((await q('select account_id from person where id = $1', [P().salman])).rows[0].account_id).not.toBeNull();
  });

  it('W3-26 an invite from someone who is not the father still checks the father’s name', async () => {
    await family();
    const token = await ctx.app.get(InvitesService).createPersonal(members.hamad!.accountId, P().fahd!, 'فهد'); // hamad is his brother
    expect((await http().get(`/api/invites/${token}`).expect(200)).body).toMatchObject({ inviterName: 'حمد', checkWith: 'father' });
    expect((await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'حمد' })).body).toMatchObject({ verified: false });
    expect((await http().post(`/api/invites/${token}/verify`).send({ fatherName: 'عبدالله' })).body).toMatchObject({ verified: true });
  });
});

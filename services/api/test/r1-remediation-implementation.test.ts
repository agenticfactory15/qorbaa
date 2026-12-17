import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ged } from '@qurba/gedcom';
import { normalizeName } from '@qurba/arabic';
import { createPerson } from '../src/persons/persons';
import { matchRelative } from '../src/persons/relative-match';
import { originGuard } from '../src/config/security';
import { GOOGLE_HTTP, type HttpPost } from '../src/identity/google.service';
import { PUSH_SENDER, PushService, type PushSender } from '../src/push/push.service';
import { planned, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

const CENTRAL = 'http://localhost:5173';
const FAMILY = 'http://synthetic.localhost:5173';
const host = (origin: string) => new URL(origin).host;
const cookies = (headers: { [key: string]: unknown }) => {
  const raw = headers['set-cookie'];
  return Array.isArray(raw) ? raw.map(String) : [];
};
const cookie = (headers: { [key: string]: unknown }) => (cookies(headers)[0] ?? '').split(';')[0]!;
const tokenPayload = (payload: object) => `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.unused`;

describe.skipIf(!testUrl)('R1 implementation regression', () => {
  const ctx = {} as Ctx;
  let appId: string;
  let groupId: string;
  let nonce = '';
  const sender: PushSender = { enabled: true, publicKey: 'synthetic', send: vi.fn(async () => 'ok' as const) };
  const google: HttpPost = async () => ({
    status: 200,
    json: { id_token: tokenPayload({ sub: 'synthetic-subject', iss: 'https://accounts.google.com', aud: 'synthetic-client',
      exp: Math.floor(Date.now() / 1000) + 300, nonce }) },
  });

  beforeAll(async () => {
    vi.stubEnv('FAMILY_APPS_ENABLED', '1');
    vi.stubEnv('APP_ORIGIN', CENTRAL);
    vi.stubEnv('GOOGLE_CLIENT_ID', 'synthetic-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'synthetic-secret');
    vi.stubEnv('PUSH_EXTRA_HOSTS', 'push.example.test');
    Object.assign(ctx, await startApp([[PUSH_SENDER, sender], [GOOGLE_HTTP, google]]));
    const app = ctx.app.getHttpAdapter().getInstance();
    // Mount on a separate Express server alongside the existing real Nest routes.
    const { default: express } = await import('express');
    const guarded = express();
    guarded.use(originGuard([], ctx.pool));
    guarded.use(app);
    const { default: request } = await import('supertest');
    ctx.http = () => request(guarded);
  });

  afterAll(async () => { await ctx.app?.close(); vi.unstubAllEnvs(); });

  beforeEach(async () => {
    ctx.demo = await resetDb(ctx.pool);
    groupId = (await ctx.pool.query<{ id: string }>('select id from kin_group where name = $1', [ctx.demo.family])).rows[0]!.id;
    appId = (await ctx.pool.query<{ id: string }>(
      `insert into family_app (kin_group_id, subdomain_label, status, branding)
        values ($1, 'synthetic', 'published', '{"name":"Synthetic Family","notifName":"Synthetic Push"}') returning id`, [groupId])).rows[0]!.id;
    await ctx.pool.query("insert into family_app_alias (label, app_id) values ('synthetic', $1)", [appId]);
    vi.mocked(sender.send).mockClear();
  });

  it('locks member exposure and serves family identity only on its registered origin', async () => {
    const session = await verified(ctx, 'fahd');
    await ctx.http().get('/api/family-apps/by-host').set('Host', host(CENTRAL)).expect(200, { kind: 'general' });
    const branded = await ctx.http().get('/api/family-apps/by-host').set('Host', host(FAMILY)).set('Cookie', session).expect(200);
    expect(branded.body.id).toBe(appId);
    expect((await ctx.pool.query('select first_exposed_at from family_app where id = $1', [appId])).rows[0]?.first_exposed_at).toBeInstanceOf(Date);
    await ctx.http().get('/api/family-apps/by-host').set('Host', 'missing.localhost:5173').expect(404);
    await ctx.http().post('/api/auth/logout').set('Host', host(FAMILY)).set('Origin', CENTRAL).set('Cookie', session).expect(403);
    await ctx.pool.query("update family_app set status = 'suspended' where id = $1", [appId]);
    await ctx.http().get('/manifest.webmanifest').set('Host', host(FAMILY)).expect(404);
  });

  it('links and signs in through the central Google flow with host-only cookies and one-use redemption', async () => {
    const session = await verified(ctx, 'fahd');
    async function complete(mode: 'link' | 'signin', existing?: string, returnTo: string | null = '/f/synthetic') {
      const begin = await ctx.http().get(`/api/auth/google/start?mode=${mode}${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ''}`)
        .set('Host', host(FAMILY)).set('Cookie', existing ?? '').expect(302);
      expect(begin.headers.location).toMatch(/^http:\/\/localhost:5173\/api\/auth\/google\/family\/open\?/);
      expect(cookies(begin.headers)[0]).not.toMatch(/Domain=/i);
      const openPath = new URL(begin.headers.location!);
      const open = await ctx.http().get(openPath.pathname + openPath.search).set('Host', host(CENTRAL)).expect(302);
      expect(cookies(open.headers)[0]).toMatch(/^qurba_oauth=/);
      expect(cookies(open.headers)[0]).not.toMatch(/Domain=/i);
      const googleUrl = new URL(open.headers.location!);
      nonce = googleUrl.searchParams.get('nonce')!;
      const cb = await ctx.http().get(`/api/auth/google/callback?code=synthetic&state=${googleUrl.searchParams.get('state')}`)
        .set('Host', host(CENTRAL)).set('Cookie', cookie(open.headers)).expect(302);
      const callback = new URL(cb.headers.location!);
      expect(callback.origin).toBe(FAMILY);
      const redeem = () => ctx.http().post('/api/auth/google/family/redeem').set('Host', host(FAMILY)).set('Origin', FAMILY)
        .set('Cookie', [cookie(begin.headers), existing].filter(Boolean).join('; ')).send({ ticket: callback.hash.slice(1) });
      const first = await redeem().expect(200);
      const repeat = await redeem().expect(200);
      expect(repeat.body.returnPath).toBe('/sign-in?google=expired');
      expect(cookies(repeat.headers).join(';')).not.toContain('qurba_session=');
      return first;
    }
    expect((await complete('link', session)).body.returnPath).toBe('/f/synthetic?google=linked');
    const entry = await complete('signin');
    expect(entry.body.returnPath).toBe('/f/synthetic');
    const signedIn = cookies(entry.headers).find(value => value.startsWith('qurba_session='))!;
    expect(signedIn).not.toMatch(/Domain=/i);
    await ctx.http().get('/api/auth/me').set('Host', host(FAMILY)).set('Cookie', signedIn.split(';')[0]!).expect(200);
    // D-305: a sign-in that did not start from an invitation opens the family app's home, not «حسابي».
    expect((await complete('signin', undefined, null)).body.returnPath).toBe('/');
  });

  it('dispatches only to the eligible receiving app and suppresses queued announcements after membership loss', async () => {
    const session = await verified(ctx, 'fahd');
    const accountId = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0]!.account_id;
    await ctx.pool.query('update account set selected_app_id = $2 where id = $1', [accountId, appId]);
    for (const [origin, scope] of [[CENTRAL, 'general'], [FAMILY, 'family']] as const) {
      await ctx.http().post('/api/push/subscribe').set('Host', host(origin)).set('Origin', origin).set('Cookie', session)
        .send({ endpoint: `https://push.example.test/${scope}`, keys: { p256dh: 'synthetic', auth: 'synthetic' } }).expect(200);
    }
    await ctx.pool.query('delete from push_outbox');
    async function queue() {
      const { id } = (await ctx.pool.query<{ id: string }>(
        "insert into family_announcement (app_id, kin_group_id, author_account_id, body) values ($1,$2,$3,'private synthetic') returning id",
        [appId, groupId, ctx.demo.inviterAccountId])).rows[0]!;
      await ctx.pool.query("insert into inbox_item (account_id, kind, object_ref, dedupe_key) values ($1,'family_announcement',$2,$2)",
        [accountId, `announcement:${id}`]);
    }
    await queue();
    const worker = ctx.app.get(PushService);
    expect(await worker.drain()).toMatchObject({ sent: 1 });
    expect(sender.send).toHaveBeenCalledTimes(1);
    const [device, body] = vi.mocked(sender.send).mock.calls[0]!;
    expect(device.endpoint).toBe('https://push.example.test/family');
    // Lead, owner ruling 2026-12-16 (D-273): icon addresses carry ?v= from the stored icon, so a new logo is a new address.
    expect(JSON.parse(body)).toEqual({ title: 'Synthetic Push', url: '/inbox', body: 'لديك إشعار جديد', icon: expect.stringMatching(new RegExp(`^/api/family-apps/${appId}/icon/192\\.png\\?v=[0-9a-f]{10}$`)) });
    await queue();
    await ctx.pool.query('delete from membership where person_id = $1 and group_id = $2', [ctx.demo.persons.fahd, groupId]);
    expect(await worker.drain()).toEqual({ sent: 0, skipped: 1 });
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it('classifies matches using visible rows even beyond the first database page', async () => {
    const given = 'اسم تجريبي';
    await ctx.pool.query(`
      with people as (
        insert into person (gender)
        select 'f' from generate_series(1, 202) returning id
      ), names as (
        insert into person_name (person_id, given, search_key, ancestor_names)
        select id, $2, $3, array['أحمد'] from people
      )
      insert into membership (person_id, group_id, basis) select id, $1, 'lineage' from people`,
      [groupId, given, normalizeName(given)]);
    const { id: visible } = (await ctx.pool.query<{ id: string }>(
      'select person_id as id from person_name where search_key = $1 order by person_id desc limit 1',
      [normalizeName(given)])).rows[0]!;
    const args = [ctx.pool, ctx.demo.persons.fahd!, groupId, 'f', given, ['أحمد']] as const;
    expect(await matchRelative(...args, async ids => new Set(ids))).toEqual({ kind: 'none' });
    expect(await matchRelative(...args, async ids => new Set(ids.filter(id => id !== visible))))
      .toMatchObject({ kind: 'one', person: { id: visible } });
  });

  it('contains unavailable cross-family linking without exposing or copying a protected record', async () => {
    const fahd = await verified(ctx, 'fahd');
    const noura = await verified(ctx, 'noura');
    const family = 'عائلة المثال';
    const { id: familyId } = (await ctx.pool.query<{ id: string }>(
      "insert into kin_group(kind, name) values ('family', $1) returning id", [family])).rows[0]!;
    const person = (given: string, gender: 'm' | 'f') => createPerson(ctx.pool, {
      name: { given, father: 'زيد' }, gender, life: 'alive', createdBy: null, groupId: familyId,
    });
    const male = await person('راشد', 'm');
    const path = (viewer: 'fahd' | 'noura') => `/api/persons/${ctx.demo.persons[viewer]}/relatives`;
    const refusal = { error: 'relative_match_missing' };
    const count = async () => (await ctx.pool.query(
      'select (select count(*) from person) people, (select count(*) from relation) links, (select count(*) from gov_request) reviews')).rows[0];
    const input = { relation: 'wife', name: { given: 'ريم', family, father: 'زيد' }, alive: true };
    // Lead, owner ruling 2026-12-13 (D-293): a link into another family's tree needs that family's acceptance. The
    // preview offers a link request whether the record is absent (i = 0) or exists and is protected (i = 1): the same
    // answer, no record named, nothing written. Forcing a substitute record for that family is still refused.
    const previews: unknown[] = [];
    for (let i = 0; i < 2; i++) {
      const before = await count();
      for (const match of ['search', 'link']) {
        const body = { ...input, options: { match, familyId } };
        const pv = await ctx.http().post(path('fahd') + '/preview').set('Cookie', fahd).send(body).expect(200);
        expect(pv.body).toMatchObject({ outcome: 'will_request_link', effect: { creates: true, linksExisting: false } });
        previews.push({ ...pv.body, fingerprint: undefined });
        await ctx.http().post(path('fahd')).set('Cookie', fahd)
          .send({ ...body, confirm: true, fingerprint: 'invalid' }).expect(409, { error: 'stale_preview', outcome: 'stale_preview' });
      }
      // Without the matching flow (no match mode) or forcing a new record, another family's tree is still refused.
      for (const match of ['new', undefined]) await ctx.http().post(path('fahd') + '/preview').set('Cookie', fahd).send({ ...input, options: { match, familyId } }).expect(409, refusal);
      await ctx.http().post(path('fahd') + '/preview').set('Cookie', fahd)
        .send({ ...input, options: { match: 'new' } }).expect(409, refusal);
      expect(await count()).toEqual(before);
      if (i === 0) await person('ريم', 'f');
    }
    expect(previews.slice(2)).toEqual(previews.slice(0, 2));

    // A visible man in that family: the record is added in her tree and a request goes; the link waits for acceptance.
    const beforeLink = await count();
    const body = { relation: 'husband', name: { given: 'راشد', family, father: 'زيد' }, alive: true,
      options: { match: 'search', familyId } };
    const preview = await ctx.http().post(path('noura') + '/preview').set('Cookie', noura).send(body).expect(200);
    expect(preview.body).toMatchObject({ outcome: 'will_request_link', effect: { creates: true, linksExisting: false } });
    const saved = await ctx.http().post(path('noura')).set('Cookie', noura)
      .send({ ...body, confirm: true, fingerprint: preview.body.fingerprint }).expect(200);
    expect(saved.body).toMatchObject({ linkRequest: true, matched: false });
    const afterLink = await count();
    expect(Number(afterLink.people)).toBe(Number(beforeLink.people) + 1);
    expect(Number(afterLink.links)).toBe(Number(beforeLink.links) + 1);
    const request = (await ctx.pool.query('select id, candidate_id, state from family_link_request where person_id = $1', [saved.body.personId])).rows[0];
    expect(request).toMatchObject({ candidate_id: male.personId, state: 'pending' });
    await ctx.http().get(`/api/tree/family-focus/${male.personId}`).set('Cookie', noura).expect(404);
    // The other family's moderator accepts; the record is linked to his (a family reference, D-171).
    const fahdAccount = (await ctx.pool.query('select account_id from person where id = $1', [ctx.demo.persons.fahd])).rows[0].account_id;
    await ctx.pool.query("insert into role_assignment (account_id, role, scope_type, scope_id) values ($1, 'family_moderator', 'group', $2)", [fahdAccount, familyId]);
    const list = (await ctx.http().get('/api/persons/link-requests/to-verify').set('Cookie', fahd).expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ id: request.id, family, matched: true })]);
    await ctx.http().post(`/api/persons/link-requests/${request.id}/answer`).set('Cookie', fahd).send({ answer: 'yes' }).expect(200, { state: 'linked' });
    const focus = await ctx.http().get(`/api/tree/family-focus/${male.personId}`).set('Cookie', noura).expect(200);
    expect(focus.body.restricted).toBe(true);
  });

  it('requires and revalidates the preview, then retains a later confirmed parent relation', async () => {
    const session = await verified(ctx, 'fahd');
    const raw = ged([{ x: '@I1@', name: 'فهد', sex: 'M' }, { x: '@I2@', name: 'صالح', sex: 'M' }],
      [{ x: '@F1@', h: '@I1@', c: ['@I2@'] }]);
    const imported = await ctx.http().post('/api/imports?name=synthetic.ged').set('Cookie', session)
      .set('Content-Type', 'application/octet-stream').send(Buffer.from(raw)).expect(200);
    const id = imported.body.id as string;
    const anchor = { anchorXref: '@I1@', anchorPersonId: ctx.demo.persons.fahd };
    await ctx.http().post(`/api/imports/${id}/commit`).set('Cookie', session).send(await planned(ctx, session, id, anchor)).expect(200);
    const preview = () => ctx.http().post(`/api/imports/${id}/rollback/preview`).set('Cookie', session).expect(200);
    const rollback = (fingerprint?: string) => ctx.http().post(`/api/imports/${id}/rollback`).set('Cookie', session)
      .send({ confirm: true, fingerprint });
    const initial = await preview();
    await rollback().expect(400, { error: 'rollback_preview_required' });
    const child = (await ctx.pool.query<{ id: string; person_id: string }>(
      "select id, person_id from person_record where import_batch_id = $1 and legacy_id = '@I2@'", [id])).rows[0]!;
    const relation = (await ctx.pool.query<{ id: string }>(
      "insert into relation (type, status, from_record, to_record) select 'PARENT_OF','confirmed',$1,id from person_record where person_id = $2 returning id",
      [child.id, ctx.demo.persons.noura])).rows[0]!;
    await rollback(initial.body.fingerprint).expect(409, { error: 'stale_rollback_preview' });
    const fresh = await preview();
    expect(fresh.body.keptPeople).toContainEqual({ personId: child.person_id, reason: 'later_relation' });
    await rollback(fresh.body.fingerprint).expect(200);
    expect((await ctx.pool.query('select id from relation where id = $1', [relation.id])).rowCount).toBe(1);
    await rollback(fresh.body.fingerprint).expect(409);
  });
});

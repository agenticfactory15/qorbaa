import { request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { g1 } from '@qurba/gedcom';
import { SessionsService } from '../src/identity/sessions.service';
import { ImportsService } from '../src/imports/imports.service';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

describe.skipIf(!testUrl)('Android import QA (FR-093, D-079; synthetic)', () => {
  const ctx = {} as Ctx;
  const native = '/api/imports/android';
  const payload = Buffer.from(g1().text);
  const count = async () => (await ctx.pool.query<{ n: number }>(
    "select count(*)::int as n from import_batch where state = 'preview'",
  )).rows[0]!.n;
  const getProof = (cookie: string) => ctx.http().get(native + '/proof').set('cookie', cookie);
  const send = (cookie?: string, proof?: string) => {
    const req = ctx.http().post(native + '?name=synthetic.ged').set('content-type', 'application/octet-stream');
    if (cookie) req.set('cookie', cookie);
    if (proof) req.set('x-qorbaa-import-proof', proof);
    return req.send(payload);
  };

  beforeAll(async () => {
    Object.assign(ctx, await startApp());
    await ctx.app.listen(0, '127.0.0.1');
  });
  beforeEach(async () => {
    vi.stubEnv('ANDROID_IMPORT_QA', 'on');
    ctx.demo = await resetDb(ctx.pool);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  afterAll(async () => { await ctx.app?.close(); });

  it('is disabled by default and in production, without changing the browser endpoint', async () => {
    const cookie = await verified(ctx, 'fahd');
    vi.stubEnv('ANDROID_IMPORT_QA', '');
    expect((await getProof(cookie)).status).toBe(404);
    expect((await send(cookie)).status).toBe(404);
    vi.stubEnv('ANDROID_IMPORT_QA', 'on');
    vi.stubEnv('NODE_ENV', 'production');
    expect((await getProof(cookie)).status).toBe(404);
    expect((await send(cookie)).status).toBe(404);
    const browser = await ctx.http().post('/api/imports?name=synthetic.ged').set('cookie', cookie)
      .set('content-type', 'application/octet-stream').send(payload);
    expect(browser.status).toBe(200);
    expect(browser.body.state).toBe('preview');
  });

  it('requires a fresh proof and the exact authenticated cookie, not just the same account', async () => {
    const cookie = await verified(ctx, 'fahd');
    const { body, headers, status } = await getProof(cookie);
    expect(status).toBe(200);
    expect(headers['cache-control']).toBe('no-store');
    const proof: string = body.proof;
    expect(Object.keys(body)).toEqual(['proof']);
    expect((await send(undefined, proof)).status).toBe(401);
    expect((await send(cookie)).status).toBe(401);

    const account = (await ctx.pool.query<{ account_id: string }>('select account_id from person where id = $1',
      [ctx.demo.persons.fahd])).rows[0]!.account_id;
    const differentToken = await ctx.app.get(SessionsService).create(account, 'synthetic second login');
    expect((await send('qurba_session=' + differentToken, proof)).status).toBe(401);
    const other = await verified(ctx, 'noura');
    expect((await send(other, proof)).status).toBe(401);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 121_000);
    expect((await send(cookie, proof)).status).toBe(401);
    expect(await count()).toBe(0);
  });

  it('creates only one preview and never writes the tree', async () => {
    const cookie = await verified(ctx, 'fahd');
    const { proof } = (await getProof(cookie)).body;
    const before = (await ctx.pool.query('select count(*) from person')).rows[0];
    const accepted = await send(cookie, proof);
    expect(accepted.status).toBe(200);
    expect(accepted.headers['cache-control']).toBe('no-store');
    expect(accepted.body).toMatchObject({ state: 'preview', fileName: 'synthetic.ged' });
    expect(accepted.body).not.toHaveProperty('proof');
    expect(await count()).toBe(1);
    expect((await ctx.pool.query('select count(*) from person')).rows[0]).toEqual(before);
    expect((await send(cookie, proof)).body).toMatchObject({ error: 'import_running', id: accepted.body.id });
    const history = await ctx.http().get('/api/imports').set('cookie', cookie);
    expect(history.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: accepted.body.id })]));
    expect(await count()).toBe(1);
  });

  it('does not publish if the authenticated session is revoked before insert', async () => {
    const cookie = await verified(ctx, 'fahd');
    const { proof } = (await getProof(cookie)).body;
    const service = ctx.app.get(ImportsService);
    const preview = service.preview.bind(service);
    let reached = false;
    vi.spyOn(service, 'preview').mockImplementation(async (account, bytes, name, sid) => {
      reached = true;
      await ctx.app.get(SessionsService).revoke(sid!);
      return preview(account, bytes, name, sid);
    });
    const response = await send(cookie, proof);
    expect(reached).toBe(true);
    expect(response.status).toBe(401);
    expect(await count()).toBe(0);
  });

  it('a cancelled local fixed-length upload leaves no durable preview', async () => {
    const cookie = await verified(ctx, 'fahd');
    const { proof } = (await getProof(cookie)).body;
    const svc = ctx.app.get(ImportsService);
    const preview = vi.spyOn(svc, 'preview');
    const allow = svc.canUpload.bind(svc);
    let admitted!: () => void;
    const entered = new Promise<void>(resolve => { admitted = resolve; });
    vi.spyOn(svc, 'canUpload').mockImplementation(async account => {
      await allow(account);
      admitted();
    });
    const app = ctx.app.getHttpServer();
    const closed = new Promise<void>(resolve => app.once('request', (req: IncomingMessage) => req.once('close', resolve)));
    const req = request({
      host: '127.0.0.1',
      port: (app.address() as AddressInfo).port,
      method: 'POST', path: native + '?name=synthetic.ged',
      headers: {
        cookie, 'x-qorbaa-import-proof': proof, 'content-type': 'application/octet-stream',
        'content-length': payload.length,
      },
    });
    req.on('error', () => { /* the fixture intentionally cancels its own request */ });
    try {
      req.write(payload.subarray(0, 8));
      await entered;
      req.destroy();
      await closed;
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(preview).not.toHaveBeenCalled();
      expect(await count()).toBe(0);
    } finally {
      req.destroy();
    }
  });
});

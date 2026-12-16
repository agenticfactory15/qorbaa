import { Controller, Get, HttpException, Module, NotFoundException, Param, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { noteAccount, runOperation } from '../src/observability/context';
import { ERROR_FIELDS, log, REQUEST_FIELDS, REQUIRED_FIELDS, setLogSink, type LogRecord } from '../src/observability/log';
import { applyObservability } from '../src/observability/setup';

// D-300: every log and error record carries the fields needed to troubleshoot production and a customer's complaint.
// Runs without a database, so it never skips in CI. All data is synthetic (D-057).

const ACCOUNT = '11111111-2222-4333-8444-555555555555';

@Controller('t')
class ProbeController {
  @Get('ok/:groupId') ok(@Param('groupId') _g: string) { noteAccount(ACCOUNT); return { ok: true }; }
  @Get('missing') missing() { throw new NotFoundException({ error: 'not_found' }); }
  @Get('teapot') teapot() { throw new HttpException({ error: 'conflict' }, 409); }
  @Get('boom/:id') boom(@Req() _r: Request) { noteAccount(ACCOUNT); throw new TypeError('cannot link فهد at +966 50 123 4567'); }
  @Get('async-boom') async asyncBoom() { await Promise.resolve(); throw new Error('db down for fahd.test@example.com'); }
}
@Module({ controllers: [ProbeController] })
class ProbeModule {}

const missing = (r: LogRecord, fields: readonly string[]) => fields.filter(f => r[f] === undefined || r[f] === '');

describe('log and error records carry the required fields (D-300)', () => {
  let app: INestApplication;
  let records: LogRecord[] = [];
  beforeAll(async () => {
    process.env.QURBA_RELEASE = 'b263793';
    process.env.QURBA_ENV = 'test';
    app = (await Test.createTestingModule({ imports: [ProbeModule] }).compile()).createNestApplication({ logger: false });
    applyObservability(app);
    app.setGlobalPrefix('api');
    await app.init();
    setLogSink(r => records.push(r));
  });
  afterAll(async () => { setLogSink(null); await app.close(); delete process.env.QURBA_RELEASE; delete process.env.QURBA_ENV; });
  beforeEach(() => { records = []; });

  const settle = () => new Promise(r => setTimeout(r, 20));

  it('a request gets an id in the response header and one record with route template, status, duration, account and family', async () => {
    const res = await request(app.getHttpServer()).get('/api/t/ok/fam-synthetic-1?phone=0501234567');
    await settle();
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const done = records.filter(r => r.event === 'request_completed');
    expect(done).toHaveLength(1);
    const r = done[0]!;
    expect(missing(r, [...REQUIRED_FIELDS, ...REQUEST_FIELDS, 'account_ref', 'family_ref'])).toEqual([]);
    expect(r).toMatchObject({ level: 'info', method: 'GET', route: '/api/t/ok/:groupId', status: 200, release: 'b263793', environment: 'test', service: 'qorbaa-api', request_id: res.headers['x-request-id'] });
    expect(JSON.stringify(r)).not.toContain('0501234567'); // the query string is never read
    expect(JSON.stringify(r)).not.toContain(ACCOUNT);
  });

  it('a proxy-supplied request id is kept when it is a plain token, replaced otherwise', async () => {
    expect((await request(app.getHttpServer()).get('/api/t/ok/x').set('x-request-id', 'edge_abc12345')).headers['x-request-id']).toBe('edge_abc12345');
    expect((await request(app.getHttpServer()).get('/api/t/ok/x').set('x-request-id', 'fahd.test@example.com 0501234567')).headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a server error is recorded once with class, scrubbed message and stack; the client gets Nest’s usual 500', async () => {
    const res = await request(app.getHttpServer()).get('/api/t/boom/42');
    await settle();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' });
    const err = records.filter(r => r.event === 'unhandled_error');
    expect(err).toHaveLength(1);
    const e = err[0]!;
    expect(missing(e, [...REQUIRED_FIELDS, ...ERROR_FIELDS, 'method', 'route', 'status', 'account_ref'])).toEqual([]);
    expect(e).toMatchObject({ level: 'error', error_class: 'TypeError', route: '/api/t/boom/:id', status: 500, request_id: res.headers['x-request-id'] });
    expect(e.error_message).toBe('cannot link ‹ar› at ‹num›');
    expect((e.error_stack as unknown[]).length).toBeGreaterThan(0);
    const line = records.find(r => r.event === 'request_completed')!;
    expect(line).toMatchObject({ level: 'error', status: 500, request_id: e.request_id });
  });

  it('async errors are caught the same way', async () => {
    const res = await request(app.getHttpServer()).get('/api/t/async-boom');
    await settle();
    expect(res.status).toBe(500);
    const e = records.find(r => r.event === 'unhandled_error')!;
    expect(e.error_message).toBe('db down for ‹email›');
    expect(e.route).toBe('/api/t/async-boom');
  });

  it('client errors keep their response and are logged as a request line only, without an error event', async () => {
    const a = await request(app.getHttpServer()).get('/api/t/missing');
    const b = await request(app.getHttpServer()).get('/api/t/teapot');
    const c = await request(app.getHttpServer()).get('/api/nowhere/at/all');
    await settle();
    expect([a.status, a.body]).toEqual([404, { error: 'not_found' }]);
    expect([b.status, b.body]).toEqual([409, { error: 'conflict' }]);
    expect(c.status).toBe(404);
    expect(records.filter(r => r.event === 'unhandled_error')).toEqual([]);
    expect(records.map(r => [r.status, r.route])).toEqual([[404, '/api/t/missing'], [409, '/api/t/teapot'], [404, 'unmatched']]);
  });

  it('background work carries its operation name, its own id and its duration', async () => {
    await runOperation('push_drain', async () => { log.error('push_send_failed', { kind: 'family_link_request' }, new Error('provider 503')); });
    const r = records[0]!;
    expect(missing(r, [...REQUIRED_FIELDS, ...ERROR_FIELDS, 'operation', 'duration_ms'])).toEqual([]);
    expect(r).toMatchObject({ operation: 'push_drain', kind: 'family_link_request', error_message: 'provider 503' });
  });

  it('a record outside any request or operation still has every required field', () => {
    log.warn('config_warning', { msg: 'POSTHOG_KEY is not set' });
    const r = records[0]!;
    expect(missing(r, REQUIRED_FIELDS)).toEqual([]);
    expect(r.operation).toBe('process');
  });
});

import { ConflictException, Controller, Module, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setTrackSink } from '../src/analytics/analytics';
import { noteAccount } from '../src/observability/context';
import { ERROR_REF_PATTERN, errorRef } from '../src/observability/error-ref';
import { flowOf, outcomeOf } from '../src/observability/flows';
import { setLogSink, type LogRecord } from '../src/observability/log';
import { applyObservability } from '../src/observability/setup';

// D-311: the error number a member can read out, and the key services followed step by step. Runs without a
// database, so it never skips in CI. All data is synthetic (D-057).

const ACCOUNT = '11111111-2222-4333-8444-555555555555';

@Controller('join')
class JoinProbe {
  @Post('start') start() { noteAccount(ACCOUNT); throw new ConflictException({ error: 'family_exists' }); }
  @Post('match') match() { return { ok: true }; }
}
@Controller('threads')
class ThreadProbe {
  @Post(':id/messages') send() { noteAccount(ACCOUNT); return { id: 'm1' }; }
}
@Controller('elsewhere')
class OtherProbe {
  @Post('thing') thing() { noteAccount(ACCOUNT); return { ok: true }; }
  @Post('boom') boom() { throw new Error('database unavailable'); }
}
@Module({ controllers: [JoinProbe, ThreadProbe, OtherProbe] })
class ProbeModule {}

type Captured = { distinctId: string; event: string; properties: Record<string, unknown> };

describe('error number (D-311)', () => {
  it('is short, readable, the same for the same request id and different for another', () => {
    const a = errorRef('3f1c9a52-0000-4000-8000-000000000001');
    expect(a).toMatch(ERROR_REF_PATTERN);
    expect(errorRef('3f1c9a52-0000-4000-8000-000000000001')).toBe(a);
    expect(errorRef('3f1c9a52-0000-4000-8000-000000000002')).not.toBe(a);
    expect(a).not.toMatch(/[ILOU01]/);
  });
});

describe('flow steps (D-311)', () => {
  it('maps the key routes, with or without the /api prefix, and nothing else', () => {
    expect(flowOf('POST', '/api/join/start')).toEqual({ flow: 'create_family', step: 'start' });
    expect(flowOf('POST', '/persons/:id/relatives')).toEqual({ flow: 'add_relative', step: 'save' });
    expect(flowOf('POST', '/api/invites/:token/verify')).toEqual({ flow: 'invite', step: 'verify' });
    expect(flowOf('POST', '/api/family-apps/:groupId/publish')).toEqual({ flow: 'family_app', step: 'publish' });
    expect(flowOf('GET', '/api/join/start')).toBeNull();
    expect(flowOf('POST', '/api/unknown')).toBeNull();
  });
  it('names each outcome', () => {
    expect([200, 302, 400, 401, 403, 409, 429, 500, 503].map(outcomeOf))
      .toEqual(['ok', 'ok', 'refused', 'denied', 'denied', 'refused', 'limited', 'failed', 'failed']);
  });
});

describe('requests carry the number and send flow events (D-311)', () => {
  let app: INestApplication;
  let events: Captured[] = [];
  let records: LogRecord[] = [];
  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [ProbeModule] }).compile()).createNestApplication({ logger: false });
    applyObservability(app);
    app.setGlobalPrefix('api');
    await app.init();
    setTrackSink(e => events.push(e));
    setLogSink(r => records.push(r));
  });
  afterAll(async () => { setTrackSink(null); setLogSink(null); await app.close(); });
  beforeEach(() => { events = []; records = []; });
  const settle = () => new Promise(r => setTimeout(r, 20));

  it('every response has x-error-ref derived from its x-request-id, and the log record carries the same number', async () => {
    const res = await request(app.getHttpServer()).post('/api/elsewhere/boom');
    await settle();
    expect(res.status).toBe(500);
    expect(res.headers['x-error-ref']).toBe(errorRef(String(res.headers['x-request-id'])));
    const rec = records.find(r => r.event === 'request_completed')!;
    expect(rec.error_ref).toBe(res.headers['x-error-ref']);
    expect(records.find(r => r.event === 'unhandled_error')?.error_ref).toBe(res.headers['x-error-ref']);
  });

  it('a refused step records the flow, step, outcome and the server error word, under the member\'s opaque id', async () => {
    await request(app.getHttpServer()).post('/api/join/start').send({ family: 'آل سنتتك' });
    await settle();
    expect(events).toHaveLength(1);
    const e = events[0]!;
    expect(e.event).toBe('flow_step');
    expect(e.distinctId).toMatch(/^[0-9a-f]{32}$/);
    expect(e.distinctId).not.toContain(ACCOUNT);
    expect(e.properties).toMatchObject({ flow: 'create_family', step: 'start', outcome: 'refused', status: 409, error: 'family_exists' });
    expect(JSON.stringify(e)).not.toMatch(/سنتتك/);
  });

  it('a successful step has no error word; a step before signing in counts without a member', async () => {
    await request(app.getHttpServer()).post('/api/threads/t-1/messages').send({ body: 'نص تجريبي' });
    await request(app.getHttpServer()).post('/api/join/match').send({});
    await settle();
    const [send, match] = events;
    expect(send!.properties).toMatchObject({ flow: 'messages', step: 'send', outcome: 'ok' });
    expect(send!.properties.error).toBeUndefined();
    expect(JSON.stringify(send)).not.toMatch(/نص تجريبي|t-1/);
    expect(match!.distinctId).toMatch(/^anon:/);
    expect(match!.properties).toMatchObject({ flow: 'join', step: 'match', outcome: 'ok', signed_in: false });
  });

  it('routes outside the key services send no event', async () => {
    await request(app.getHttpServer()).post('/api/elsewhere/thing');
    await settle();
    expect(events).toEqual([]);
  });
});
